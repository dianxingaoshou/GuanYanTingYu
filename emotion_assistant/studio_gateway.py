"""Cancelable, asynchronous requests for the optional studio gateway."""
from base64 import b64encode
from dataclasses import dataclass
import json
from time import monotonic

from PySide6.QtCore import QObject, QTimer, QUrl, Signal, Slot
from PySide6.QtNetwork import QNetworkAccessManager, QNetworkProxy, QNetworkReply, QNetworkRequest
from shiboken6 import isValid

from .deepseek_service import DeepSeekService
from .studio_store import endpoint


def contains_observation(value):
    if isinstance(value, dict):
        return (value.get("kind") == "regulation-observation"
                or bool({"observation", "recognition", "foundation_clip", "transcript", "fusion_intervals",
                         "profile", "interests", "nickname", "localProfile"} & value.keys())
                or any(contains_observation(v) for v in value.values()))
    return isinstance(value, list) and any(contains_observation(v) for v in value)


@dataclass(frozen=True)
class _Job:
    key: str
    method: str
    local: bool
    deadline: float

    @property
    def limit(self):
        return 8_000_000 if self.local else 12_000_000


class StudioGateway(QObject):
    done = Signal(str, object, str)

    def __init__(self, store, parent=None):
        super().__init__(parent)
        self.store = store
        self.network = QNetworkAccessManager(self)
        self.direct = DeepSeekService(self)
        self.sample = DeepSeekService(self)
        self.reuse_for_sample = False
        self.local_network = QNetworkAccessManager(self)
        self.local_network.setProxy(QNetworkProxy(QNetworkProxy.ProxyType.NoProxy))
        # Listen once on each manager. Connecting to each reply's readyRead can
        # invalidate its PySide 6.8 wrapper during rapid cancel/send sequences.
        self.pending: dict[QNetworkReply, _Job] = {}
        for manager in (self.network, self.local_network):
            manager.setAutoDeleteReplies(False)
            manager.finished.connect(self._complete)
        self.deadlines = QTimer(self)
        self.deadlines.setInterval(300)
        self.deadlines.timeout.connect(self._expire)

    def _take(self, reply):
        job = self.pending.pop(reply, None)
        if not self.pending:
            self.deadlines.stop()
        return job

    def _abort(self, reply):
        if reply not in self.pending:
            return
        if isValid(reply):
            reply.abort()
        else:
            job = self._take(reply)
            self.done.emit(job.key, None, "连接已中断，请重新发送。")

    def cancel(self, scope=""):
        for reply, job in list(self.pending.items()):
            if not scope or scope == job.method:
                self._abort(reply)

    @Slot()
    def _expire(self):
        now = monotonic()
        for reply, job in list(self.pending.items()):
            if not isValid(reply) or now >= job.deadline or reply.bytesAvailable() > job.limit:
                self._abort(reply)

    def end_sample(self):
        self.cancel("demoDialogue")
        self.reuse_for_sample = False
        self.sample.stop()

    def submit(self, key, method, payload):
        if not isinstance(payload, dict) or contains_observation(payload):
            raise ValueError("检测线索仅供本机核对。")
        settings = self.store.settings
        local = False
        route = method
        if method in ("speech", "dialogueSpeech"):
            text = payload.get("text")
            if not isinstance(text, str) or not 0 < len(text.strip()) <= 500:
                raise ValueError("语音文本无效。")
            route = "speech"
            local = settings["voiceMode"] == "local"
            if settings["voiceMode"] == "system":
                raise ValueError("当前使用系统语音。")
            payload = {"text": text}
        service = self.direct
        if method == "demoDialogue":
            # An unrelated personal connection is never authorization for a sample.
            service = self.direct if self.reuse_for_sample else self.sample
            if not service.active:
                raise ValueError("本条样例尚未授权使用 DeepSeek。")
            route = "dialogue"
        direct = route == "dialogue" and service.process is not None
        if local:
            url = "http://127.0.0.1:8801/v1/audio/speech"
            payload = dict(model="qwen3-tts-customvoice", voice="serena", language="zh",
                           input=text, response_format="mp3",
                           instructions="Use a warm Mandarin speaking voice with a gentle tone.")
        else:
            if not direct and not settings["cloud"]:
                raise ValueError("请先在连接与隐私中允许云端处理。")
            if direct and not service.active:
                raise ValueError("本机 DeepSeek 网关已关闭，请重新连接。")
            url = endpoint(service.address if direct else settings["gateway"], route)
        req = QNetworkRequest(QUrl(url))
        req.setAttribute(QNetworkRequest.Attribute.RedirectPolicyAttribute,
                         QNetworkRequest.RedirectPolicy.ManualRedirectPolicy)
        req.setRawHeader(b"Content-Type", b"application/json")
        token = service.token if direct else self.store.token
        if not local and token:
            req.setRawHeader(b"Authorization", b"Bearer " + token.encode("ascii"))
        body = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode()
        if len(body) > 96 * 1024:
            raise ValueError("请求内容过长，请缩短后再试。")
        network = self.local_network if req.url().host() in ("127.0.0.1", "localhost", "::1") else self.network
        seconds = 25 if local else 45
        req.setTransferTimeout(seconds * 1000)
        reply = network.post(req, body)
        if not isValid(reply):
            raise ValueError("连接已中断，请重新发送。")
        job = _Job(key, method, local, monotonic() + seconds)
        # Apply backpressure as soon as the limit is crossed. The watchdog
        # handles an unfinished oversized response, _complete checks the rest.
        reply.setReadBufferSize(job.limit + 1)
        self.pending[reply] = job
        if not self.deadlines.isActive():
            self.deadlines.start()

    @Slot(QNetworkReply)
    def _complete(self, reply):
        job = self._take(reply)
        if job is None:
            return
        try:
            status = reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute)
            if status == 502 and job.method in ("demoDialogue", "dialogue") and reply.bytesAvailable() < 2048:
                try:
                    code = json.loads(bytes(reply.readAll())).get("providerStatus")
                except (ValueError, AttributeError, TypeError):
                    code = None
                explanations = {401: "请核对模型密钥", 402: "请检查模型账户的可用余额", 403: "请检查模型访问权限",
                                404: "请检查模型名称", 429: "请求过于频繁，请稍后重试", 503: "服务繁忙，请稍后重试"}
                if type(code) is int and code in explanations:
                    raise ValueError(f"模型服务返回 {code}，{explanations[code]}。")
            if not status or not 200 <= status < 300 or reply.error() != reply.NetworkError.NoError:
                raise ValueError("网关未连接、请求已取消或已超时。" if not status else f"网关请求失败（{status}）。")
            if not 0 < reply.bytesAvailable() <= job.limit:
                raise ValueError("网关响应为空或过大。")
            raw = bytes(reply.readAll())
            if job.local:
                if not bytes(reply.rawHeader("Content-Type")).lower().startswith(b"audio/"):
                    raise ValueError("本机语音响应无效。")
                result = {"audio": b64encode(raw).decode("ascii"), "mime": "audio/mpeg"}
            else:
                result = json.loads(raw)
                if not isinstance(result, dict):
                    raise ValueError("网关返回的格式无效。")
            self.done.emit(job.key, result, "")
        except (ValueError, TypeError, UnicodeError) as exc:
            self.done.emit(job.key, None, str(exc))
        except RuntimeError:
            self.done.emit(job.key, None, "本次连接已中断，请重新发送。")
        finally:
            if isValid(reply):
                reply.deleteLater()
