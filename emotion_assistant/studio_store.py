"""Local storage counterpart to the studio's Electron IPC layer.

The widget keeps its own opt-in activity archive. Observation sessions and
their transcription permission never grant permission to save studio records.
"""
import copy
from datetime import datetime, timezone
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.parse import urlsplit
from uuid import uuid4

DEFAULT_GATEWAY = "http://127.0.0.1:8787"
VOICE_MODES = ("local", "gateway", "system")
ROUTES = {"plan", "memory", "organize", "dialogue", "speech"}


def endpoint(gateway, route):
    if route not in ROUTES or not isinstance(gateway, str):
        raise ValueError("未知的网关接口。")
    try:
        url = urlsplit(gateway)
        port = url.port
    except ValueError as exc:
        raise ValueError("请检查网关地址。") from exc
    local = url.hostname in ("127.0.0.1", "localhost", "::1")
    if (not url.hostname or url.username is not None or url.password is not None
            or url.query or url.fragment or port == 0 or "\\" in gateway
            or any(char.isspace() or ord(char) < 32 for char in gateway)
            or not (url.scheme == "https" or (local and url.scheme == "http"))):
        raise ValueError("远程网关须使用 HTTPS。本机可用 http://127.0.0.1:8787。")
    return f"{gateway.rstrip('/')}/{route}"


def write_json(path, obj):
    path = Path(path)
    data = json.dumps(obj, ensure_ascii=False, allow_nan=False, indent=2)
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = NamedTemporaryFile(dir=path.parent, suffix=".tmp", delete=False)
    try:
        with temp:
            temp.write(data.encode("utf-8"))
            temp.flush()
            os.fsync(temp.fileno())
        os.replace(temp.name, path)
    finally:
        Path(temp.name).unlink(missing_ok=True)


def _rows(values):
    return (isinstance(values, list)
            and all(isinstance(row, dict) and isinstance(row.get("id"), str) and row["id"] for row in values)
            and len({row["id"] for row in values}) == len(values))


class StudioStore:
    def __init__(self, path=None):
        self.path = Path(path) if path else None
        self.records = []
        self.memories = []
        self.settings = dict(gateway=DEFAULT_GATEWAY, cloud=False, persist=False, voiceMode="system")
        self.token = ""  # Never written to a file or returned to the renderer.
        self.transient_records = set()
        self.transient_memories = set()
        self.notice = ""
        if not self.path or not self.path.exists():
            return
        try:
            saved = json.loads(self.path.read_text(encoding="utf-8-sig"))
            if (not isinstance(saved, dict) or not _rows(saved.get("records", []))
                    or not _rows(saved.get("memories", []))):
                raise ValueError("档案结构错误")
            config = saved.get("settings")
            if isinstance(config, dict):
                self.settings["persist"] = config.get("persist") is True
                if isinstance(config.get("gateway"), str):
                    self.settings["gateway"] = config["gateway"]
                if config.get("voiceMode") in VOICE_MODES:
                    self.settings["voiceMode"] = config["voiceMode"]
            if self.settings["persist"]:
                self.records, self.memories = saved.get("records", []), saved.get("memories", [])
                self._recover()
        except (ValueError, TypeError, UnicodeError):
            backup = self.path.with_name(self.path.name + ".broken-" + uuid4().hex[:10])
            self.path.rename(backup)
            self.notice = f"调节档案损坏，已在本地备份为 {backup.name}。"
            self.records, self.memories = [], []
            self.settings["persist"] = False

    def _recover(self):
        interrupted = False
        for record in self.records:
            if (not isinstance(record.get("context"), dict)
                    or not isinstance(record.get("plan"), dict)
                    or not isinstance(record["plan"].get("steps"), list)):
                raise ValueError("活动结构错误")
            if record.get("status") in ("ready", "running"):
                at = datetime.now(timezone.utc).isoformat()
                record.pop("suspendedAt", None)
                record.update(status="cancelled", endedAt=at, version=int(record.get("version", 0)) + 1)
                record.setdefault("events", []).append({"at": at, "type": "interrupted_by_exit"})
                interrupted = True
        if interrupted:
            self._persist()

    def visible_settings(self):
        return {**self.settings, "hasToken": bool(self.token), "token": "",
                "sessionOnlyRecordIds": sorted(self.transient_records),
                "sessionOnlyMemoryIds": sorted(self.transient_memories)}

    def export(self):
        return {"records": self.records, "memories": self.memories}

    def load(self):
        return {**self.export(), "settings": self.visible_settings(), "notice": self.notice}

    def save(self, payload):
        if (not isinstance(payload, dict) or not _rows(payload.get("records"))
                or not _rows(payload.get("memories"))
                or len(json.dumps(payload, ensure_ascii=False, allow_nan=False)) > 5_000_000):
            raise ValueError("调节记录格式或大小不合法。")
        self.records, self.memories = payload["records"], payload["memories"]
        self._persist()
        return True

    def configure(self, config):
        gateway = str(config.get("gateway") or "").strip()
        cloud = config.get("cloud") is True
        mode = config.get("voiceMode", "system")
        if cloud:
            endpoint(gateway, "plan")
        if mode not in VOICE_MODES:
            raise ValueError("请选择有效的语音来源。")
        token = config.get("token") or ""
        if not isinstance(token, str) or len(token) > 4096 or not all(32 < ord(c) < 127 for c in token):
            raise ValueError("请检查网关令牌。")
        before = self.settings, self.token, self.transient_records.copy(), self.transient_memories.copy()
        if gateway != self.settings["gateway"]:
            self.token = ""
        self.token = "" if config.get("clearToken") else token or self.token
        self.settings = dict(gateway=gateway, cloud=cloud, persist=config.get("persist") is True, voiceMode=mode)
        try:
            self._persist(save_settings=True)
        except Exception:
            self.settings, self.token, self.transient_records, self.transient_memories = before
            raise
        return self.visible_settings()

    def _persist(self, *, save_settings=False):
        if not self.settings["persist"]:
            self.transient_records.update(r["id"] for r in self.records)
            self.transient_memories.update(m["id"] for m in self.memories)
            if not save_settings:
                return
        if not self.path:
            return
        records = []
        for row in self.records:
            if row["id"] in self.transient_records:
                continue
            item = copy.copy(row)
            for key in ("previousId", "rootId"):
                if item.get(key) in self.transient_records:
                    item.pop(key)
            records.append(item)
        memories = [m for m in self.memories if m["id"] not in self.transient_memories
                    and m.get("recordId") not in self.transient_records]
        # Consent to contact a gateway is scoped to this launch.
        write_json(self.path, {"records": records, "memories": memories,
                               "settings": {**self.settings, "cloud": False}})
