"""Embed the bundled 缓一步 renderer with a private QWebChannel.

Only the local application document may navigate. No localhost web server,
temporary handoff file, model path or original capture is exposed to the page.
"""
from __future__ import annotations

import json
from pathlib import Path

from PySide6.QtCore import QFile, QIODevice, QObject, Qt, QTimer, QUrl, Signal, Slot
from PySide6.QtGui import QColor
from PySide6.QtWebChannel import QWebChannel
from PySide6.QtWebEngineCore import (QWebEnginePage, QWebEngineProfile, QWebEngineScript,
                                     QWebEngineSettings, QWebEngineUrlRequestInterceptor)
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QFileDialog, QInputDialog, QLineEdit, QLabel, QPushButton, QVBoxLayout, QWidget

from .paths import DATA, ROOT
from .microphone import VoiceInput
from .warm_voice import WarmVoice
from .studio_gateway import StudioGateway
from .studio_profile import StudioProfile
from .studio_store import StudioStore, write_json
from .ui_theme import COLORS

SOURCE = ROOT / "regulation/src"
ENTRY = SOURCE / "index.html"


class _AssetsOnly(QWebEngineUrlRequestInterceptor):
    def interceptRequest(self, info):
        url = info.requestUrl()
        if url.scheme() in ("blob", "data"):
            return
        if url.isLocalFile() and not url.host():
            try:
                if Path(url.toLocalFile()).resolve().is_relative_to(SOURCE):
                    return
            except (ValueError, OSError):
                pass
        info.block(True)


class _StudioPage(QWebEnginePage):
    failed = Signal(str)

    def acceptNavigationRequest(self, url, kind, is_main_frame):
        return (is_main_frame and url.isLocalFile() and not url.host()
                and Path(url.toLocalFile()).resolve() == ENTRY)

    def javaScriptConsoleMessage(self, level, message, line, source):
        if level == self.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            # Report code location, never user dialogue or raw recognition text.
            self.failed.emit(f"{QUrl(source).fileName()} · 第 {line} 行")


class StudioBridge(QObject):
    reply = Signal(str, str)
    opened = Signal(str)
    ready = Signal()
    changed = Signal(dict)
    voiceEvent = Signal(str)
    companionRequested = Signal(bool)
    returnRequested = Signal()

    def __init__(self, store, parent):
        super().__init__(parent)
        self.store = store
        self.card = StudioProfile(store.path.with_name("studio-profile.json") if store.path else None)
        self.gateway = StudioGateway(store, self)
        self.gateway.done.connect(self._respond)
        self.voice = VoiceInput(self)
        self.voice.emitted.connect(self.voiceEvent)
        self.voice.listed.connect(self._respond)
        self.speaker = WarmVoice(self)
        self.speaker.done.connect(self._respond)

    @Slot(str, object, str)
    def _respond(self, key, result, error=""):
        try:
            data = json.dumps({"value": result, "error": error}, ensure_ascii=False, allow_nan=False)
        except (TypeError, ValueError):
            data = '{"error":"响应数据无效。"}'
        self.reply.emit(key, data)

    @Slot(str)
    def cancel(self, scope):
        if scope in ("", "dialogueSpeech"):
            self.speaker.cancel()
        self.gateway.cancel(scope)

    def _connection(self, payload):
        method = payload.get("mode") if isinstance(payload, dict) else None
        sample = isinstance(payload, dict) and payload.get("scope") == "demo"
        if sample and method != "offline" and not self.parent().demonstrating:
            raise ValueError("请从演示中心开始本轮演示。")
        service = self.gateway.sample if sample else self.gateway.direct
        if method == "reuse" and sample:
            if payload.get("consent") is not True or not self.gateway.direct.active:
                raise ValueError("请先确认允许本条样例使用已有的 DeepSeek 连接。")
            self.gateway.end_sample()
            self.gateway.reuse_for_sample = True
        elif method in ("environment", "key", "file"):
            if payload.get("consent") is not True:
                raise ValueError("请确认允许本次使用 DeepSeek 对话。")
            key = config = ""
            if method == "key":
                key, ok = QInputDialog.getText(
                    self.parent(), "连接 DeepSeek", "输入 DeepSeek API Key，仅本次运行使用，不保存到档案。",
                    QLineEdit.EchoMode.Password)
                if not ok or not key.strip():
                    return None
            elif method == "file":
                config, _ = QFileDialog.getOpenFileName(self.parent(), "选择包含 MODEL_API_KEY 的配置", "",
                                                       "网关配置 (.env *.env);;所有文件 (*)")
                if not config:
                    return None
            self.gateway.cancel()
            service.start(key=key.strip(), config=config)
            if sample:
                self.gateway.reuse_for_sample = False
            else:
                # Chat permission must not enable remote planning, memory or speech.
                self.store.settings["cloud"] = False
        elif method == "offline":
            if sample:
                self.gateway.end_sample()
            else:
                self.gateway.cancel()
                service.stop()
                self.store.token = ""
                self.store.settings["cloud"] = False
        elif method != "status":
            raise ValueError("请选择有效的连接方式。")
        if sample:
            current = self.gateway.direct if self.gateway.reuse_for_sample else service
            return {**current.status(), "reuse": self.gateway.direct.active}
        return {**service.status(), "settings": self.store.visible_settings()}

    @Slot(str, str, str)
    def request(self, key, method, raw):
        try:
            if len(raw) > 5_000_000:
                raise ValueError("请求内容过长。")
            payload = json.loads(raw)
            if method == "load":
                result = {**self.store.load(), "profile": self.card.current(), "warmVoice": self.speaker.available,
                          "connection": self.gateway.direct.status()}
            elif method == "profile":
                result = self.card.update(payload)
            elif method == "microphones":
                self.voice.devices(key)
                return
            elif method == "voiceSpace":
                if type(payload) is not bool or (payload and not self.parent().isVisible()):
                    raise ValueError("请在语音对话中切换陪伴模式。")
                self.companionRequested.emit(payload)
                result = True
            elif method == "prepareVoice":
                if self.parent().isVisible() and self.voice.turn and self.speaker.available:
                    self.voice.turn.warm_reply = True
                    self.speaker.prepare()
                result = True
            elif method == "warmSpeech":
                if not self.parent().isVisible():
                    raise ValueError("请先回到小观对话页。")
                if not self.voice.turn and not self.voice.closed:
                    from .desktop_teacher import make_room_for_speech
                    self.voice.worker.submit(make_room_for_speech)
                self.speaker.render(key, payload)
                return
            elif method == "voiceInput":
                if payload.get("action") == "start" and not self.parent().isVisible():
                    raise ValueError("请先回到小观对话页。")
                if payload.get("action") == "inspect":
                    result = self.parent().show_voice_decision(payload.get("turn"))
                else:
                    result = self.voice.control(payload)
            elif method == "connection":
                result = self._connection(payload)
            elif method == "ready":
                self.ready.emit()
                result = True
            elif method == "save":
                result = self.store.save(payload)
                self.changed.emit(self.store.load())
            elif method == "configure":
                self.gateway.cancel()
                result = self.store.configure(payload)
                if result["cloud"]:
                    self.gateway.direct.stop()
                self.changed.emit(self.store.load())
            elif method == "export":
                path, _ = QFileDialog.getSaveFileName(
                    self.parent(), "导出调节与复测记录", "调节与复测.json", "JSON 文件 (*.json)")
                result = bool(path)
                if path:
                    if Path(path).suffix.lower() != ".json" or any(
                            p and Path(path).resolve() == p.resolve() for p in (self.store.path, self.card.path)):
                        raise ValueError("请选择新的 JSON 文件名，避免覆盖应用档案。")
                    write_json(path, self.store.export())
            elif method == "returnToRecognition":
                self.returnRequested.emit()
                result = True
            elif method in ("plan", "dialogue", "demoDialogue", "memory", "organize", "speech", "dialogueSpeech"):
                if method == "demoDialogue" and not self.parent().demonstrating:
                    raise ValueError("本轮演示已结束。")
                self.gateway.submit(key, method, payload)
                return
            else:
                raise ValueError("不支持的桌面操作。")
            self._respond(key, result)
        except (KeyError, ValueError, TypeError, OSError, AttributeError) as exc:
            self._respond(key, None, str(exc))
        except RuntimeError:
            self._respond(key, None, "本次桌面连接已中断，可以重试或继续使用本地引导。")


class StudioWidget(QWidget):
    """Show the original JS application lazily, preserving in-progress activities."""
    changed = Signal(dict)
    returnRequested = Signal()
    loaded = Signal()
    companionRequested = Signal(bool)

    def __init__(self, parent=None, *, store=None):
        super().__init__(parent)
        self.store = store
        self.view = self.bridge = None
        self.decision_dialog = None
        self.online = False
        self.pending = None
        self.demonstrating = False
        self.layout_box = QVBoxLayout(self)
        self.layout_box.setContentsMargins(0, 0, 0, 0)
        self.message = QLabel("正在打开调节与复测…")
        self.message.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.message.setObjectName("bodyNote")
        self.message.setWordWrap(True)
        self.layout_box.addWidget(self.message)
        self.retry = QPushButton("重新加载调节页")
        self.retry.clicked.connect(self._start)
        self.retry.hide()
        self.layout_box.addWidget(self.retry, 0, Qt.AlignmentFlag.AlignHCenter)
        self.startup_deadline = QTimer(self)
        self.startup_deadline.setSingleShot(True)
        self.startup_deadline.timeout.connect(lambda: self._failed("页面载入超时"))

    def open(self, observation=None, *, view="home", feeling=None, demo=False):
        if self.bridge:
            self.bridge.voice.stop()
        if view not in ("home", "history", "settings", "memory", "profile", "mood", "chat"):
            raise ValueError("无此调节页面")
        if self.bridge and self.demonstrating:
            self.bridge.gateway.end_sample()
        self.demonstrating = bool(demo and observation and observation.get("source") == "demo")
        self.pending = {"view": view, "observation": observation, "feeling": feeling,
                        "demo": self.demonstrating}
        if not self.view:
            self._start()
        elif self.online:
            self._deliver()

    def show_voice_decision(self, serial):
        from .decision_view import DecisionDialog
        decision = self.bridge.voice.decision
        if (not self.isVisible() or self.bridge.voice.turn or type(serial) is not int
                or not decision or decision[0] != serial):
            raise ValueError("本句决策已清除。")
        if self.decision_dialog is None:
            self.decision_dialog = DecisionDialog(decision[1], self)
            self.decision_dialog.finished.connect(self._decision_closed)
            self.decision_dialog.open()
        return True

    def _decision_closed(self):
        self.decision_dialog = None

    def _start(self):
        self.online = False
        self.retry.hide()
        self.message.setText("正在打开调节与复测…")
        self.message.show()
        if not ENTRY.is_file():
            return self._failed("未找到 regulation/src/index.html")
        if self.view is None:
            try:
                self.store = self.store or StudioStore(DATA / "studio.json")
            except OSError:
                return self._failed("请检查调节档案的读写权限")
            self.view = QWebEngineView(self)
            self.view.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
            self.view.setAcceptDrops(False)
            self.layout_box.addWidget(self.view, 1)
            self.profile = QWebEngineProfile(self)
            self.interceptor = _AssetsOnly(self.profile)
            self.profile.setUrlRequestInterceptor(self.interceptor)
            self.page = _StudioPage(self.profile, self.view)
            self.page.setBackgroundColor(QColor(COLORS["background"]))
            self.view.setPage(self.page)
            self.page.settings().setAttribute(QWebEngineSettings.WebAttribute.JavascriptCanOpenWindows, False)
            self.page.settings().setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls, False)
            self.page.settings().setAttribute(QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture, False)
            self.channel = QWebChannel(self.page)
            self.bridge = StudioBridge(self.store, self)
            self.channel.registerObject("studio", self.bridge)
            self.bridge.ready.connect(self._ready)
            self.bridge.returnRequested.connect(self.returnRequested)
            self.bridge.companionRequested.connect(self.companionRequested)
            self.bridge.changed.connect(self.changed)
            self.page.setWebChannel(self.channel)
            qt_script = QFile(":/qtwebchannel/qwebchannel.js")
            if not qt_script.open(QIODevice.OpenModeFlag.ReadOnly):
                return self._failed("Qt WebChannel 组件不可用")
            script = QWebEngineScript()
            script.setName("qt-web-channel")
            script.setInjectionPoint(QWebEngineScript.InjectionPoint.DocumentCreation)
            script.setWorldId(QWebEngineScript.ScriptWorldId.MainWorld)
            script.setSourceCode(bytes(qt_script.readAll()).decode("utf-8"))
            self.page.scripts().insert(script)
            self.page.failed.connect(self._js_error)
            self.page.renderProcessTerminated.connect(lambda *_: self._failed("调节页面进程已停止"))
            self.page.loadFinished.connect(lambda ok: None if ok else self._failed("页面无法载入"))
        self.view.hide()
        self.startup_deadline.start(15000)
        self.view.setUrl(QUrl.fromLocalFile(str(ENTRY)))

    def _js_error(self, where):
        if not self.online:
            self._failed(f"调节组件初始化失败，位置为 {where}")

    def _failed(self, reason):
        if self.decision_dialog:
            self.decision_dialog.reject()
        self.companionRequested.emit(False)
        if self.bridge:
            self.bridge.voice.stop()
            self.bridge.speaker.shutdown()
        self.online = False
        self.startup_deadline.stop()
        if self.view:
            self.view.hide()
        self.message.setText(reason)
        self.message.show()
        self.retry.show()

    def _ready(self):
        self.online = True
        self.startup_deadline.stop()
        self.message.hide()
        self.retry.hide()
        self.view.show()
        self._deliver()
        self.loaded.emit()

    def _deliver(self):
        if self.pending:
            self.bridge.opened.emit(json.dumps(self.pending, ensure_ascii=False, allow_nan=False))
            self.pending = None

    def hideEvent(self, event):
        if self.decision_dialog:
            self.decision_dialog.reject()
        self.companionRequested.emit(False)
        if self.bridge:
            self.bridge.voice.stop()
            self.bridge.speaker.shutdown()
        if self.bridge and self.demonstrating:
            self.bridge.gateway.end_sample()
        super().hideEvent(event)

    def shutdown(self):
        self.startup_deadline.stop()
        if self.bridge:
            self.bridge.voice.shutdown()
            self.bridge.speaker.shutdown()
            self.bridge.gateway.cancel()
            self.bridge.gateway.end_sample()
            self.bridge.gateway.direct.stop()
            self.page.setAudioMuted(True)
            self.page.setWebChannel(None)
            self.view.stop()
