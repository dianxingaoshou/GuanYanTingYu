"""Voice-chat capture and per-utterance C2 inference, isolated from the session DB."""
from __future__ import annotations

from base64 import b64decode
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
import json
import re
import sys
from threading import Event
from time import monotonic

from PySide6.QtCore import QObject, QProcess, QProcessEnvironment, QTimer, Qt, Signal, Slot

from .desktop_teacher import analyze_light_mer_media, analyze_teacher_live, make_room_for_speech
from .live_teacher_capture import LiveTeacherClip
from .observation import c2_packet
from .paths import ROOT
from .voice_capture import PAUSES, remember_input

SAMPLE = ROOT / "regulation/src/media/voice-example.wav"
DEVICE_RE = re.compile("[a-f0-9]{20}")


@dataclass
class Turn:
    identity: int
    device: str
    revoked: Event = field(default_factory=Event)
    phase: str = "prepare"
    preview: bool = False
    warm_reply: bool = False
    mode: str = "natural"
    short: bool = False


def recognize(pcm, cancelled, *, trace=False, example=False):
    """Get transcription and frozen C2 output from the identical audio buffer."""
    import numpy as np
    samples = np.frombuffer(pcm, dtype="<f4")
    if not 0 < samples.size <= 26*16000 or not np.isfinite(samples).all():
        raise ValueError("Invalid voice turn")
    clip = LiveTeacherClip(0., len(samples)/16000, samples, (), cancelled)
    start = monotonic()
    result = analyze_teacher_live(clip, cancelled=cancelled.is_set)
    packet = c2_packet(result,source="session",end=clip.end)
    text = (result.get("transcript") or "").strip()
    if not text:
        raise ValueError("No reliable transcription")
    data = {"text": text[:1000], "packet": packet, "seconds": round(clip.end,2),
            "latency": round(monotonic()-start,2)}
    if trace and packet and result.get("decision_inputs"):
        from .decision_view import utterance_decisions
        try:
            data["_local"] = utterance_decisions(result, example=example)
        except (KeyError, ValueError, TypeError):
            pass
    return data


def child(parent):
    p=QProcess(parent)
    p.setWorkingDirectory(str(ROOT))
    env=QProcessEnvironment.systemEnvironment()
    for name in ("DEEPSEEK_API_KEY","MODEL_API_KEY","GATEWAY_TOKEN","TTS_API_KEY"):
        env.remove(name)
    env.insert("PYTHONUTF8","1")
    p.setProcessEnvironment(env)
    p.setStandardErrorFile(QProcess.nullDevice())
    return p


class VoiceInput(QObject):
    emitted = Signal(str)
    _result = Signal(object,str,object)
    listed = Signal(str,object,str)

    def __init__(self,parent=None):
        super().__init__(parent)
        self.turn = self.stream = self.scan = None
        self.decision = None
        self.warmed = False
        self.closed = False
        self.worker=ThreadPoolExecutor(1,thread_name_prefix="voice-c2")
        self._result.connect(self._deliver, Qt.ConnectionType.QueuedConnection)
        self.deadline=QTimer(self)
        self.deadline.setSingleShot(True)
        self.deadline.timeout.connect(self._timeout)

    def devices(self,key):
        if self.closed or self.scan is not None:
            raise ValueError("正在刷新麦克风，请稍后。")
        p=child(self)
        self.scan=p
        def completed(*_):
            if self.scan is not p:
                return
            self.scan=None
            try:
                raw=json.loads(bytes(p.readAllStandardOutput()))
                devices=raw["items"] if raw.get("type")=="devices" else []
            except (ValueError, KeyError, AttributeError):
                devices=[]
            self.listed.emit(key, {"devices":devices,"example":SAMPLE.is_file()}, "")
            p.deleteLater()
        p.finished.connect(completed)
        p.errorOccurred.connect(lambda e: completed() if e==QProcess.ProcessError.FailedToStart else None)
        watchdog=QTimer(p)
        watchdog.setSingleShot(True)
        watchdog.timeout.connect(p.kill)
        watchdog.start(8000)
        p.start(sys.executable,["-u","-m","emotion_assistant.voice_capture","--list"])

    def control(self, data):
        if self.closed or not isinstance(data,dict):
            raise ValueError("请重新打开语音对话。")
        action=data.get("action")
        serial=data.get("turn")
        if type(serial) is not int or not 0 < serial < 2**31:
            raise ValueError("语音编号无效。")
        if action=="stop":
            if self.turn and self.turn.identity==serial:
                self.stop()
            elif not self.turn and self.decision and self.decision[0]==serial:
                self.decision=None
            return True
        if action=="finish":
            if self.turn and self.turn.identity==serial and self.stream and self.turn.phase=="listen":
                self.stream.write(b".")
            return True
        device=data.get("device")
        mode=data.get("endpoint","natural")
        if not isinstance(mode,str) or mode not in PAUSES:
            raise ValueError("请重新选择收句方式。")
        if (action!="start" or not isinstance(device,str)
                or (device!="example" and (data.get("allowMic") is not True or not DEVICE_RE.fullmatch(device)))):
            raise ValueError("请先选择麦克风并允许本轮语音采集。")
        if device=="example" and not SAMPLE.is_file():
            raise ValueError("没有找到内置语音样例。")
        self.stop()
        self.turn=turn=Turn(serial,device,mode=mode)
        if self.warmed:
            self._listen(turn)
        else:
            self._event("prepare")
            self.deadline.start(120000)
            self.worker.submit(self._infer,turn,"warm",None,False)
        return True

    def _event(self, kind, **kwargs):
        if self.turn and not self.turn.revoked.is_set():
            self.emitted.emit(json.dumps({"turn":self.turn.identity,"type":kind,**kwargs},
                                         ensure_ascii=False,allow_nan=False))

    def _error(self,message):
        self._event("error",message=message)
        self.stop()

    def _timeout(self):
        if self.turn:
            self._error("等待时间过长，已关麦。请检查输入设备和本机 C2 模型后重试。")

    def _listen(self,turn):
        if self.turn is not turn or turn.revoked.is_set():
            return
        self.deadline.start(12000)
        turn.phase="opening"
        self._event("opening")
        self.stream=p=child(self)
        p.readyReadStandardOutput.connect(self._read)
        p.finished.connect(self._ended)
        p.errorOccurred.connect(self._driver_error)
        args=["--sample"] if turn.device=="example" else ["--listen",turn.device,turn.mode]
        p.start(sys.executable,["-u","-m","emotion_assistant.voice_capture",*args])

    @Slot()
    def _read(self):
        p=self.sender()
        if p is self.stream and p is not None:
            self._drain(p)

    def _drain(self,p):
        while self.stream is p and p.canReadLine() and self.turn:
            try:
                message=json.loads(bytes(p.readLine()))
                kind=message.pop("type")
                if kind=="listening":
                    self.turn.phase="listen"
                    self.deadline.start(47000)
                    self._event(kind)
                elif kind=="error":
                    self._error(message["message"])
                elif kind=="meter" and self.turn.phase=="listen":
                    self._event(kind,**message)
                elif kind in ("preview","final") and self.turn.phase=="listen":
                    if kind=="preview":
                        if self.turn.preview:
                            continue
                        self.turn.preview=True
                    else:
                        self.turn.phase="infer"
                        self.turn.short=message.get("short") is True
                        self.deadline.start(90000)
                        self._event("processing")
                    pcm=b64decode(message["pcm"],validate=True)
                    self.worker.submit(self._infer,self.turn,kind,pcm,message.get("limit") is True)
            except (KeyError,ValueError,TypeError,RuntimeError):
                self._error("没有读到有效语音，请重试。")

    @Slot()
    def _ended(self):
        p=self.sender()
        if p and p is self.stream:
            self._drain(p)
            if self.stream is p:
                self.stream=None
                p.deleteLater()
                if self.turn and self.turn.phase!="infer":
                    self._error("麦克风连接断开，请重新选择设备。")

    @Slot()
    def _driver_error(self):
        if self.stream and self.sender() is self.stream:
            self._error("录音进程未能运行，请检查设备后重试。")

    def _infer(self,turn,kind,pcm,limit):
        if turn.revoked.is_set():
            return
        data=None
        try:
            if kind=="warm":
                # Only an app-owned phrase enters the cold pass. No mic yet.
                result=analyze_light_mer_media(SAMPLE,combined=True,condition="no_visual",
                                              cancelled=turn.revoked.is_set)
                data=result["status"] in ("ok","insufficient_evidence")
            else:
                data=recognize(pcm,turn.revoked,trace=kind=="final",example=turn.device=="example")
                if kind=="final":
                    data["limit"]=limit
        except Exception:
            # Never include a transcript, file path or raw bytes in errors.
            pass
        if not turn.revoked.is_set():
            try:
                self._result.emit(turn,kind,data)
            except RuntimeError:
                pass

    @Slot(object,str,object)
    def _deliver(self,turn,kind,data):
        if self.turn is not turn or turn.revoked.is_set():
            return
        if kind=="warm":
            if not data:
                self._error("本机语音模型未能启动，请检查 C2 运行环境和可用显存。仍可输入文字。")
                return
            self.warmed=True
            self._listen(turn)
        elif kind=="preview":
            turn.preview=False
            if data and turn.phase=="listen":
                self._event("preview",**data)
        elif kind=="final":
            if not data:
                self._error("这句没能转成文字，未发送。请靠近麦克风重新说一次。")
                return
            turn.phase="complete"
            turn.preview=False
            if turn.device!="example":
                remember_input(turn.device)
                data["short"]=turn.short
            if turn.warm_reply:
                self.worker.submit(make_room_for_speech)
            # Keep the decision in native memory for this turn only. The
            # chat renderer receives a capability flag, never branch scores.
            trace=data.pop("_local",None)
            self._event("final",trace=bool(trace),**data)
            self.stop()
            if trace and not self.closed:
                self.decision=(turn.identity,trace)

    def stop(self):
        self.decision=None
        self.deadline.stop()
        if self.turn:
            if self.turn.phase=="infer" or self.turn.preview:
                self.warmed=False
            self.turn.revoked.set()
            self.turn=None
        p,self.stream=self.stream,None
        if p:
            if p.state()!=QProcess.ProcessState.NotRunning:
                p.kill()
                p.waitForFinished(350)
            p.deleteLater()

    def shutdown(self):
        self.closed=True
        self.stop()
        if self.scan:
            self.scan.kill()
            self.scan.waitForFinished(500)
        self.worker.shutdown(wait=False,cancel_futures=True)
