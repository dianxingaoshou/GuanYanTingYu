"""An optional local preference card, separate from chat, exports and activity history."""
from __future__ import annotations

import json
from pathlib import Path
from uuid import uuid4

from .studio_store import write_json


OPTIONS = {
    "scene": ("none", "study", "presentation", "work", "relationship", "rest"),
    "style": ("warm", "listen", "practical"),
    "activity": ("auto", "break", "grounding", "task_split"),
    "music": ("piano", "guitar", "dream", "carefree", "bossa", "quiet"),
    "duration": (60, 30, 120, 180, 300),
}
LIMITS = {"name": 16, "interests": 80}


def normalize_card(values):
    if not isinstance(values, dict) or set(values) - OPTIONS.keys() - LIMITS.keys():
        raise ValueError("请检查档案字段。")
    result = {}
    for key, allowed in OPTIONS.items():
        value = values.get(key, allowed[0])
        if type(value) is not type(allowed[0]) or value not in allowed:
            raise ValueError("请选择有效的档案选项。")
        result[key] = value
    for key, limit in LIMITS.items():
        value = values.get(key, "")
        if not isinstance(value, str) or len(value) > limit or any(ord(char) < 32 for char in value):
            raise ValueError("称呼或兴趣内容过长，或含有无效字符。")
        result[key] = value.strip()
    return result


class StudioProfile:
    def __init__(self, path: Path | None = None):
        self.path = path
        self.card = None
        self.saved = False
        self.notice = ""
        if path and path.is_file():
            try:
                if path.stat().st_size > 8192:
                    raise ValueError("档案超过大小限制")
                content = json.loads(path.read_text(encoding="utf-8-sig"))
                if not isinstance(content, dict) or content.get("version") != 1:
                    raise ValueError("档案版本不支持")
                self.card = normalize_card(content["card"])
                self.saved = True
            except (KeyError, TypeError, ValueError, UnicodeError):
                backup = path.with_name(path.name + ".broken-" + uuid4().hex[:10])
                path.rename(backup)
                self.notice = "原偏好档案未通过校验，已在本机单独备份。可重新填写。"

    def current(self):
        return {"card": dict(self.card) if self.card else None, "saved": self.saved,
                "notice": self.notice}

    def update(self, request):
        if (not isinstance(request, dict) or set(request) != {"card", "saved"}
                or type(request["saved"]) is not bool):
            raise ValueError("请确认档案和保存方式。")
        card = normalize_card(request["card"]) if request["card"] is not None else None
        saved = bool(card and request["saved"])
        if self.path:
            if saved:
                write_json(self.path, {"version": 1, "card": card})
            elif self.saved:
                self.path.unlink(missing_ok=True)
        self.card = card
        self.saved = saved and self.path is not None
        self.notice = ""
        return self.current()
