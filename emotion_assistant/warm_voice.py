"""App-owned, optional Serena renderer. Communication stays on loopback."""
from __future__ import annotations

from base64 import b64encode
import json
import os
from pathlib import Path
import secrets
import socket

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment, QTimer, QUrl, Signal
from PySide6.QtNetwork import QNetworkAccessManager, QNetworkProxy, QNetworkReply, QNetworkRequest
from shiboken6 import isValid

from .paths import ROOT


KIT = ROOT / ".runtime" / "serena"
MODELS = ("models/qwen3-tts-customvoice.gguf", "models/qwen3-tts-tokenizer.gguf")
STYLE = ("Speak slowly and gently, in an intimate and soothing conversational voice. "
         "Give the listener time to breathe. Use warm Mandarin with a caring, empathetic tone.")
MAX_AUDIO = 4_000_000


def available_engines(root: Path):
    if os.environ.get("GUANYAN_SYSTEM_VOICE") == "1" or not all((root/p).is_file() for p in MODELS):
        return []
    # C2 already occupies a CUDA context. Prefer the lower-overhead Vulkan
    # build during mixed speech recognition and reply synthesis.
    return [path for name in ("vulkan", "cuda13", "runtime") if (path := root/name/"crispasr.exe").is_file()]


def request_body(text):
    if not isinstance(text, str) or not 0 < len(text.strip()) <= 500:
        raise ValueError("朗读内容为空或过长。")
    return json.dumps({"model": "qwen3-tts-customvoice", "voice": "serena", "language": "zh",
                       "response_format": "wav", "input": text.strip(), "instructions": STYLE},
                      ensure_ascii=False).encode("utf-8")


def arguments(port, password):
    return ["--server", "--host", "127.0.0.1", "--port", str(port),
            "--api-keys", password, "--backend", "qwen3-tts-customvoice",
            "-m", MODELS[0], "--codec-model", MODELS[1], "-l", "zh",
            "-t", "6", "--no-punctuation", "--tts-max-input-chars", "500"]


def as_audio(data):
    if len(data) < 1024 or len(data) > MAX_AUDIO or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise ValueError("合成音频无效。")
    return {"mime": "audio/wav", "audio": b64encode(data).decode("ascii")}


class WarmVoice(QObject):
    """A single cancellable job. Kill the native worker on interrupted synthesis.

    The renderer never gets the local server's ephemeral port or credential.
    No chat audio is written to disk. Shutdown is bounded even if the server
    or a GPU driver gets stuck.
    """
    done = Signal(str, object, str)

    def __init__(self, parent, root=KIT):
        super().__init__(parent)
        self.root = root
        self.engines = available_engines(root)
        self.index = 0
        self.process = self.reply = self.key = None
        self.body = None
        self.password = self.origin = ""
        self.ready = False
        self.priming = False
        self.network = QNetworkAccessManager(self)
        self.network.setProxy(QNetworkProxy(QNetworkProxy.ProxyType.NoProxy))
        self.retry = QTimer(self, singleShot=True, interval=100)
        self.retry.timeout.connect(self._send)
        self.watch = QTimer(self, singleShot=True)
        self.watch.timeout.connect(self._failed)
        self.idle = QTimer(self, singleShot=True, interval=180000)
        self.idle.timeout.connect(self.shutdown)

    @property
    def available(self):
        return bool(self.engines)

    def prepare(self):
        """Warm up during listening, after C2 has loaded. No user text here."""
        if self.available and not self.process:
            self.key, self.body = "", request_body("嗯，我在听。")
            self._start()

    def render(self, key, payload):
        if not self.available or not isinstance(payload, dict) or set(payload) != {"text"}:
            raise ValueError("本机温柔音色尚未就绪。")
        body = request_body(payload["text"])
        if self.key == "":
            # Either replace the unsent warm-up or keep this turn queued until
            # the native server has compiled its shaders.
            self.key, self.body = key, body
            return
        self.cancel()
        self.idle.stop()
        self.key, self.body = key, body
        if self.process:
            self._send()
        else:
            self._start()

    def _start(self):
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        self.origin = f"http://127.0.0.1:{port}"
        self.password = secrets.token_urlsafe(32)
        self.ready = False
        proc = self.process = QProcess(self)
        proc.setWorkingDirectory(str(self.root))
        env = QProcessEnvironment()
        # This process never needs gateway credentials, cookies or proxy settings.
        for name in ("SystemRoot", "WINDIR", "PATH", "TEMP", "TMP", "LOCALAPPDATA", "USERPROFILE"):
            if value := os.environ.get(name):
                env.insert(name, value)
        env.insert("OPENBLAS_NUM_THREADS", "1")
        proc.setProcessEnvironment(env)
        proc.setStandardOutputFile(QProcess.nullDevice())
        proc.setStandardErrorFile(QProcess.nullDevice())
        proc.started.connect(lambda: self._send() if proc is self.process else None)
        proc.finished.connect(lambda *_: self._failed() if proc is self.process else None)
        proc.errorOccurred.connect(lambda *_: self._failed() if proc is self.process else None)
        self.watch.start(14000)
        proc.start(str(self.engines[self.index]), arguments(port, self.password))

    def _send(self):
        if self.key is None or self.reply or not self.process:
            return
        path = "/v1/audio/speech" if self.ready else "/v1/models"
        req = QNetworkRequest(QUrl(self.origin + path))
        req.setAttribute(QNetworkRequest.Attribute.RedirectPolicyAttribute,
                         QNetworkRequest.RedirectPolicy.ManualRedirectPolicy)
        req.setAttribute(QNetworkRequest.Attribute.CacheSaveControlAttribute, False)
        req.setRawHeader(b"Authorization", b"Bearer " + self.password.encode("ascii"))
        if self.ready:
            self.priming = self.key == ""
            req.setRawHeader(b"Content-Type", b"application/json")
            self.watch.start(65000)
            reply = self.network.post(req, self.body)
        else:
            reply = self.network.get(req)
        # Localhost may refuse a probe synchronously while the native worker
        # boots. Track this exact request before accepting its completion.
        # A manager-wide finished signal can arrive before get() returns.
        self.reply = reply
        if reply.isFinished():
            QTimer.singleShot(0, self, lambda: self._finished(reply))
        else:
            reply.finished.connect(lambda: self._finished(reply))

    def _finished(self, reply):
        if reply is not self.reply:
            return
        self.reply = None
        if not isValid(reply):
            self._failed()
            return
        reply.deleteLater()
        ok = (reply.error() == QNetworkReply.NetworkError.NoError and
              reply.attribute(QNetworkRequest.Attribute.HttpStatusCodeAttribute) == 200)
        if not self.ready:
            if not ok:
                self.retry.start()
                return
            self.ready = True
            self._send()
            return
        try:
            if not ok or reply.bytesAvailable() > MAX_AUDIO:
                raise ValueError
            audio = as_audio(bytes(reply.readAll()))
        except ValueError:
            self._failed()
            return
        if self.priming and self.key:
            self._send()
            return
        self.watch.stop()
        self.idle.start()
        self._complete(audio, "")

    def _complete(self, result, message):
        key, self.key, self.body = self.key, None, None
        if key:
            self.done.emit(key, result, message)

    def _failed(self):
        self._release()
        if self.key is not None and self.index + 1 < len(self.engines):
            self.index += 1
            self._start()
            return
        self._complete(None, "本机温柔音色暂不可用，请尝试系统音色。")

    def _release(self):
        self.retry.stop()
        self.idle.stop()
        self.watch.stop()
        self.ready = False
        self.priming = False
        self.origin = self.password = ""
        reply, self.reply = self.reply, None
        if reply is not None and isValid(reply):
            if not reply.isFinished():
                reply.abort()
            reply.deleteLater()
        proc, self.process = self.process, None
        if proc:
            if proc.state() != QProcess.ProcessState.NotRunning:
                proc.kill()
                proc.waitForFinished(400)
            proc.deleteLater()

    def cancel(self):
        if self.key is not None:
            self._release()
            self._complete(None, "已停止朗读。")

    def shutdown(self):
        self._release()
        self._complete(None, "已结束朗读。")
