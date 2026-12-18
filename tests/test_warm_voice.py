import base64
import io
import json
import wave

import pytest

from emotion_assistant import warm_voice as voice


def test_engine_fallbacks_and_missing_models(tmp_path, monkeypatch):
    monkeypatch.delenv("GUANYAN_SYSTEM_VOICE", raising=False)
    for engine in ("runtime", "vulkan", "cuda13"):
        path = tmp_path/engine/"crispasr.exe"
        path.parent.mkdir()
        path.touch()
    assert not voice.available_engines(tmp_path)
    for filename in voice.MODELS:
        file = tmp_path/filename
        file.parent.mkdir(exist_ok=True)
        file.touch()
    assert [p.parent.name for p in voice.available_engines(tmp_path)] == ["vulkan","cuda13","runtime"]
    monkeypatch.setenv("GUANYAN_SYSTEM_VOICE","1")
    assert not voice.available_engines(tmp_path)


def test_renderer_arguments_and_private_request_boundary():
    command = voice.arguments(45991, "local-test-only")
    assert command[command.index("--host")+1] == "127.0.0.1"
    assert command[command.index("--port")+1] == "45991"
    assert command[command.index("--api-keys")+1] == "local-test-only"
    assert "--mic" not in command
    body = json.loads(voice.request_body("  慢慢来，我在听。  "))
    assert body["input"] == "慢慢来，我在听。" and body["voice"] == "serena"
    assert set(body)=={"voice","input","instructions","response_format","model","language"}
    for invalid in (None, "", " "*10, "词"*501, {}):
        with pytest.raises(ValueError):
            voice.request_body(invalid)


def test_wav_transport_and_bad_responses():
    data=io.BytesIO()
    with wave.open(data, "wb") as out:
        out.setparams((1,2,24000,0,"NONE","not compressed"))
        out.writeframes(b"\0\0"*2400)
    good=voice.as_audio(data.getvalue())
    assert good["mime"]=="audio/wav"
    assert base64.b64decode(good["audio"],validate=True)==data.getvalue()
    for raw in (b"", b"RIFF"+b"? "*1000, b"RIFF1234WAVE"+b"x"*voice.MAX_AUDIO):
        with pytest.raises(ValueError):
            voice.as_audio(raw)


def test_local_probe_completes_before_get_returns(tmp_path, monkeypatch):
    """A fast connection refusal must schedule a new probe, not lose the job."""
    from PySide6.QtCore import QObject, Signal
    from PySide6.QtWidgets import QApplication

    class Probe(QObject):
        finished = Signal()

        def isFinished(self):
            return True

        def error(self):
            return voice.QNetworkReply.NetworkError.ConnectionRefusedError

    app = QApplication.instance() or QApplication([])
    worker = voice.WarmVoice(None, tmp_path)
    worker.key = "one"
    worker.process = voice.QProcess(worker)
    worker.origin = "http://127.0.0.1:1"
    probe = Probe(worker)
    monkeypatch.setattr(worker.network, "get", lambda request: probe)
    worker._send()
    app.processEvents()
    assert worker.reply is None and worker.retry.isActive() and worker.key == "one"
    worker.cancel()
    assert not worker.retry.isActive()
    worker._finished(probe)
    assert not worker.retry.isActive() and worker.key is None
    worker.deleteLater()
