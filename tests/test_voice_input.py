"""No sound hardware, personal recordings, or external services are used here."""
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import pytest

from emotion_assistant import microphone as mic
from emotion_assistant import observation
from emotion_assistant import voice_capture as capture


def endpoint(mode="natural"):
    events, audio = [], []
    cut = capture.Endpoint(
        lambda samples: float(np.max(np.abs(samples)) > .05),
        lambda kind, samples, **fields: audio.append((kind, samples, fields)),
        lambda kind, **fields: events.append((kind, fields)),
        mode=mode,
    )
    return cut, events, audio


def feed(cut, seconds, level):
    block = np.full(512, level, dtype=np.float32)
    for _ in range(round(seconds/.032)):
        cut.feed(block)


def test_vad_whole_utterance_and_no_second_message():
    cut, events, audio = endpoint()
    feed(cut, .6, 0.)
    feed(cut, 2.4, .1)
    feed(cut, .3, 0.)
    feed(cut, 2.4, .12)
    assert [row[0] for row in audio] == ["preview", "preview"]
    feed(cut, 1.8, 0.)
    feed(cut, 2., .11)
    cut.finish()
    assert cut.done and [row[0] for row in audio] == ["preview", "preview", "final"]
    assert 5 < audio[-1][1].size/16000 < 6
    assert not audio[-1][2]["limit"]
    assert all(tag == "meter" and 0 <= fields["level"] <= 1 for tag, fields in events)


@pytest.mark.parametrize("mode,gap", [("natural",1.3), ("patient",2.3), ("manual",4.5)])
def test_mid_sentence_breath_keeps_both_halves(mode, gap):
    cut, events, audio = endpoint(mode)
    feed(cut, 1.6, .1)
    feed(cut, gap, 0.)
    assert not cut.done and any(fields.get("waiting") for _, fields in events)
    feed(cut, 1.8, .2)
    feed(cut, 3., 0.)
    if mode == "manual":
        assert not cut.done
        cut.finish()
    finals = [(pcm, flags) for kind, pcm, flags in audio if kind == "final"]
    assert len(finals) == 1
    pcm, flags = finals[0]
    assert np.isclose(pcm, .1).sum() > 1.5 * 16000 and np.isclose(pcm, .2).sum() > 1.7 * 16000
    assert not flags["short"] and not flags["limit"]


def test_short_opener_waits_for_continuation_or_review():
    cut, _, audio = endpoint()
    feed(cut, .6, .15)
    feed(cut, 2., 0.)
    assert not cut.done and not audio
    feed(cut, .6, 0.)
    assert cut.done and audio[-1][2]["short"] and audio[-1][0]=="final"
    cut, _, audio = endpoint()
    feed(cut, .7, .1)
    feed(cut, 1.95, 0.)
    feed(cut, 1.75, .2)
    feed(cut, 1.9, 0.)
    assert cut.done and not audio[-1][2]["short"] and audio[-1][1].size > 4*16000


def test_manual_mode_deadlines_and_replay_clock():
    cut, events, audio = endpoint("manual")
    feed(cut, 19, 0.)
    assert cut.done and not audio and events[-1][0] == "error"
    cut, _, audio = endpoint("manual")
    feed(cut, 1, .2)
    feed(cut, 25, 0.)
    assert cut.done and audio[-1][2]["limit"]
    cut, _, audio = endpoint("example")
    feed(cut, 1, .2)
    feed(cut, 1., 0.)
    assert cut.done and not audio[-1][2]["short"]


def test_silence_too_short_and_manual_stop():
    cut, events, audio = endpoint()
    feed(cut, 19, 0.)
    assert cut.done and not audio and events[-1][0] == "error"
    cut, events, audio = endpoint()
    feed(cut, .16, .2)
    cut.finish()
    assert cut.done and not audio and events[-1][0] == "error"
    cut, _, audio = endpoint()
    feed(cut, 1, .2)
    cut.finish()
    cut.finish()
    assert [tag for tag, *_ in audio] == ["final"]


def test_limit_forces_review():
    cut, _, audio = endpoint()
    feed(cut, 26., .2)
    assert cut.done and audio[-1][2]["limit"]
    assert 25 <= audio[-1][1].size/16000 < 25.04


def audio_device():
    inputs = [
        {"name": name, "max_input_channels": channels, "hostapi": index % 2, "default_samplerate": 44100.}
        for index, (name, channels) in enumerate([
            ("Mic 1", 1), ("Stereo Mix", 1), ("Speaker", 0), ("耳机", 2), ("立体声混音", 2)
        ])
    ]
    return SimpleNamespace(
        query_hostapis=lambda: [{"name": "Windows WASAPI"}, {"name": "Windows WDM-KS"}],
        default=SimpleNamespace(device=(3, 0)),
        query_devices=lambda index=None, kind=None: inputs if index is None else inputs[index],
    )


def test_input_choice_filter_and_changed_identity():
    sd = audio_device()
    devices = capture.devices(sd)
    assert [d["name"] for d in devices] == ["耳机", "Mic 1"]
    assert devices[0]["default"] and not devices[1]["default"]
    sd.query_devices()[3]["name"] = "Replacement Mic"
    with patch.object(capture, "emit") as emit:
        capture.stream_mic(sd, devices[0]["id"], endpoint()[0], Event())
    assert emit.call_args.args[0] == "error"


def test_working_input_preference_is_only_an_exact_device_hint(tmp_path, monkeypatch):
    sd = audio_device()
    path = tmp_path / "input"
    monkeypatch.setattr(capture, "LAST_INPUT", path)
    first, second = capture.devices(sd)
    capture.remember_input(second["id"])
    assert path.read_text() == second["id"] and second["name"] not in path.read_text()
    assert capture.devices(sd)[0] == dict(second, recent=True)
    sd.query_devices()[second["index"]]["name"] = "Different mic"
    assert capture.devices(sd)[0] == first


@pytest.mark.parametrize("overflow", [False, True])
def test_stereo_wdm_int16_resampling_and_overflow(overflow):
    sd = audio_device()

    class Input:
        def __init__(self, *, channels, dtype, samplerate, blocksize, callback, **kwargs):
            assert channels == 2 and dtype == "int16" and samplerate == 44100
            self.active = True
            for i in range(63):
                samples = np.zeros((blocksize, 2), dtype=np.int16)
                if i < 28:
                    samples[:, 1] = 8192
                callback(samples, blocksize, None, SimpleNamespace(input_overflow=overflow))

        def __enter__(self):
            return self

        def __exit__(self, *args):
            self.active = False

    sd.InputStream = Input
    cut, _, audio = endpoint()
    # Simulate pressing Done after the supplied audio (including a short pause).
    finish = SimpleNamespace(is_set=lambda:cut.at >= 16000*1.55)
    with patch.object(capture, "emit") as emit:
        capture.stream_mic(sd, capture.devices(sd)[0]["id"], cut, finish)
    if overflow:
        assert not audio and emit.call_args.args[0] == "error"
    else:
        assert [row[0] for row in audio] == ["final"]
        assert np.mean(audio[-1][1][:8000]) == pytest.approx(.25, abs=.002)


def test_consent_and_cancellation_are_bound_to_exact_turn():
    # No Qt event loop or driver is needed to validate the capture gate.
    host = SimpleNamespace(closed=False, turn=None)
    key = "b"*20
    for body in [
        {}, {"device": key}, {"device": key, "allowMic": 1}, {"device": "unknown", "allowMic": True},
        {"turn": True, "device": key, "allowMic": True},
        {"device": key, "allowMic": True, "endpoint": "invalid"},
        {"device": key, "allowMic": True, "endpoint": []},
    ]:
        with pytest.raises(ValueError):
            mic.VoiceInput.control(host, {"action": "start", "turn": 1, **body})
    turn = mic.Turn(7, key)
    host.turn = turn
    host.stop = turn.revoked.set
    mic.VoiceInput.control(host, {"action": "stop", "turn": 6})
    assert not turn.revoked.is_set()
    mic.VoiceInput.control(host, {"action": "stop", "turn": 7})
    assert turn.revoked.is_set()
    mic.VoiceInput._deliver(host, turn, "final", {"text": "stale"})
    host.turn = mic.Turn(8, key)
    mic.VoiceInput._deliver(host, turn, "preview", {"text": "stale"})


def test_same_buffer_recognition_without_visual_or_audio_leak():
    audio = np.full(24000, .2, np.float32)
    stop = Event()
    result = {"status": "ok", "route": observation.ROUTE, "label": "neutral",
              "fusion": {"profile": observation.NAME},
              "used_modalities": ["audio", "text"], "transcript": " 今天想聊聊。 "}
    with patch.object(mic, "analyze_teacher_live", return_value=result) as infer:
        data = mic.recognize(audio.tobytes(), stop)
    clip = infer.call_args.args[0]
    assert clip.end == 1.5 and not clip.frames
    assert set(data) == {"text", "packet", "seconds", "latency"}
    assert data["packet"]["visual"] == "missing" and data["text"] == "今天想聊聊。"
    assert data["packet"]["recognition"]["modalities"] == ["audio", "text"]
    with pytest.raises(ValueError):
        mic.recognize(np.array([float("nan")], dtype=np.float32).tobytes(), stop)
