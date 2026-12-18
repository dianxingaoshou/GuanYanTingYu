"""Start an authenticated copy of the bundled regulation gateway on loopback."""
import json
import os
from pathlib import Path
from secrets import token_urlsafe
from shutil import which

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment

from .paths import ROOT

REGULATION = ROOT / "regulation"
CONFIG = REGULATION / ".env"
SERVICE = REGULATION / "gateway" / "desktop-service.js"


class DeepSeekService(QObject):
    def __init__(self, parent=None):
        super().__init__(parent)
        self.process = None
        self.address = self.token = self.model = ""

    @property
    def active(self):
        return bool(self.process and self.process.state() == QProcess.ProcessState.Running and self.address)

    def status(self):
        return {"active": self.active, "model": self.model if self.active else "",
                "configured": bool(CONFIG.is_file() or os.environ.get("MODEL_API_KEY")
                                   or os.environ.get("DEEPSEEK_API_KEY")), "node": bool(which("node"))}

    def start(self, *, key="", config=None):
        node = which("node")
        if not node or not SERVICE.is_file():
            raise ValueError("未找到 Node.js 或本机网关，请使用已部署的调节网关。")
        if key and (len(key) > 4096 or any(not 32 < ord(c) < 127 for c in key)):
            raise ValueError("请检查 DeepSeek 密钥的格式。")
        if not key and not config and CONFIG.is_file():
            config = CONFIG
        if config and (not Path(config).is_file() or Path(config).stat().st_size > 65536):
            raise ValueError("请选择有效的网关环境配置文件。")
        child = QProcess(self)
        child.setWorkingDirectory(str(REGULATION))
        env = QProcessEnvironment.systemEnvironment()
        for item in ("NODE_OPTIONS", "NODE_DEBUG", "NODE_DEBUG_NATIVE", "NODE_USE_ENV_PROXY",
                     "NODE_TLS_REJECT_UNAUTHORIZED", "SSLKEYLOGFILE"):
            env.remove(item)
        child.setProcessEnvironment(env)
        child.setStandardErrorFile(QProcess.nullDevice())
        child.start(node, [str(SERVICE)])
        token = token_urlsafe(32)
        try:
            if not child.waitForStarted(1800):
                raise ValueError("本机调节网关未能启动。")
            body = {"token": token, "key": key, "config": str(config) if config else ""}
            child.write((json.dumps(body) + "\n").encode("utf8"))
            if not child.waitForReadyRead(3200):
                raise ValueError("没有收到本机网关响应，请检查 Node.js 环境。")
            state = json.loads(bytes(child.readLine()))
            if state.get("error") == "provider":
                raise ValueError("这份配置的地址或模型不属于 DeepSeek。请选择 DeepSeek 配置，或使用已部署的共享网关。")
            port = state.get("port")
            if type(port) is not int or not 0 < port < 65536 or not state.get("model"):
                raise ValueError("没有读到可用的 DeepSeek 密钥。可以选择另一份配置或本次手动输入。")
        except Exception:
            self._dispose(child)
            raise
        self.stop()
        self.address = f"http://127.0.0.1:{port}"
        self.token = token
        self.model = state["model"]
        self.process = child

    @staticmethod
    def _dispose(child):
        child.closeWriteChannel()
        if not child.waitForFinished(800):
            child.kill()
            child.waitForFinished(600)
        child.deleteLater()

    def stop(self):
        if self.process:
            self._dispose(self.process)
        self.process = None
        self.address = self.token = self.model = ""
