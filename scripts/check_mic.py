"""Desktop integration test for C2 voice chat. Never opens a physical mic.

By default the real gateway calls a local model stub and a looped synthetic
stream tests conversational turns. --live sends one verified, fictional
utterance to the official DeepSeek API. All screenshots and audio in --out
are from this throwaway test window.
"""
from __future__ import annotations

import argparse
from base64 import b64decode
from contextlib import ExitStack
from getpass import getpass
from io import BytesIO
import json
import os
from pathlib import Path
import re
import sys
import wave
from tempfile import TemporaryDirectory
from time import monotonic
from unittest.mock import patch

from .check_chat import ChatProbe
from .check_presentation import QApplication, Controller, MainWindow, StudioStore, configure_environment, wait, wait_for
from emotion_assistant import deepseek_service
from emotion_assistant.microphone import VoiceInput

EXPECTED = "明天就要上台答辩了我准备了好久还是怕一开口就忘词"
LAST = "#talk-log li:last-child"
DUMMY = "c"*20


def check_pauses():
    """Exercise the production endpoint and ASR on one known sentence with inserted pauses."""
    from threading import Event
    import numpy as np
    from emotion_assistant.capture import SileroVAD
    from emotion_assistant.microphone import SAMPLE, recognize
    from emotion_assistant.paths import MODELS
    from emotion_assistant.voice_capture import Endpoint

    with wave.open(str(SAMPLE), "rb") as source:
        assert (source.getframerate(), source.getnchannels(), source.getsampwidth()) == (16000, 1, 2)
        pcm = np.frombuffer(source.readframes(source.getnframes()), dtype="<i2").astype(np.float32) / 32768
    # There is already a ~450 ms gap at 2.10 s, after the first clause.
    split = int(2.10 * 16000)
    for mode, extra in (("natural", .85), ("patient", 1.9), ("manual", 3.6)):
        extended = np.concatenate((pcm[:split], np.zeros(round(extra * 16000), np.float32),
                                   pcm[split:], np.zeros(3 * 16000, np.float32)))
        events = []
        cut = Endpoint(SileroVAD(MODELS / "vad/silero_vad.onnx"),
                       lambda kind, samples, **flags: events.append((kind, samples, flags)),
                       lambda *args, **kwargs: None, mode=mode)
        for i in range(0, len(extended) - 511, 512):
            cut.feed(extended[i:i+512])
            if cut.done:
                break
        if mode == "manual":
            assert not cut.done
            cut.finish()
        assert cut.done and sum(e[0] == "final" for e in events) == 1
        kind, samples, flags = events[-1]
        assert kind == "final" and not flags["limit"] and not flags["short"]
        result = recognize(samples.astype("<f4").tobytes(), Event())
        assert re.sub(r"[，、。,.！!?？\s]", "", result["text"]) == EXPECTED
        assert result["packet"]["recognition"]["modalities"] == ["audio", "text"]
        print("PASS", mode, "pause ~", round(extra + .45, 2), "s · complete ASR · C2",
              result["packet"]["combined"], flush=True)


def joined_audio(clips):
    """Reconstruct the local player's 140 ms sentence pauses."""
    result = BytesIO()
    with wave.open(result, "wb") as dest:
        for i, clip in enumerate(clips):
            with wave.open(BytesIO(clip)) as segment:
                assert segment.getsampwidth() == 2 and segment.getnchannels() == 1
                if not i:
                    dest.setparams(segment.getparams())
                else:
                    assert segment.getframerate() == dest.getframerate()
                    dest.writeframes(b"\0\0"*round(dest.getframerate()*.14))
                dest.writeframes(segment.readframes(segment.getnframes()))
    return result.getvalue()


def choose(c):
    c.click("#talk-mic")
    wait_for(lambda: not c.js("document.querySelector('#mic-refresh').disabled"))
    assert c.js("document.querySelector('#mic-start').disabled")
    assert not c.js("document.querySelector('#mic-permit').checked")


def check_sample(c, live, immersive=False):
    bridge = c.studio.bridge
    frames = []
    events, audio = [], []
    listening = None

    def record(raw):
        nonlocal listening
        event = json.loads(raw)
        if event["type"] == "listening":
            listening = monotonic()
        if event["type"] != "meter":
            events.append(event)
            print(event["type"], event.get("message", ""), event.get("latency", ""), flush=True)

    def speech(key, value, error):
        if value:
            audio.append(b64decode(value["audio"], validate=True))

    bridge.voice.emitted.connect(record)
    bridge.speaker.done.connect(speech)
    assert bridge.speaker.available, "Install Serena with python -m scripts.prepare_serena"
    assert c.text("#talk-auto-label") == "自动朗读"
    c.shot("home")
    choose(c)
    if immersive:
        c.click("#mic-immerse")
    c.click("#mic-review")
    c.click("#mic-ideas")
    assert c.js("document.querySelector('#mic-share').checked")
    wait(300)
    c.shot("panel")
    c.click("#mic-example")
    if immersive:
        wait_for(lambda: c.w.isFullScreen() and c.shown("#voice-space"))
        if QApplication.platformName() == "offscreen":
            c.w.resize(1440, 900)
        assert "全程不开麦" in c.text("#space-device")
        c.shot("space-prepare")
    wait_for(lambda: listening or any(e["type"] == "error" for e in events), seconds=125)
    assert listening and bridge.voice.turn.device == "example", "C2 not ready"
    while monotonic()-listening < 30:
        if not c.shown("#mic-room") or c.shown("#mic-edit"):
            break
        if c.pictures:
            filename = "listening-%03d.png" % len(frames)
            frames.append([round(monotonic()-listening, 3), filename])
            assert c.w.grab().save(str(c.pictures/filename))
        wait(165)
    assert c.shown("#mic-edit"), "No final transcription"
    assert sum(e["type"] == "preview" for e in events) >= 1
    assert [e["type"] for e in events][-2:] == ["processing", "final"]
    last = events[-1]
    assert re.sub(r"[，、。,.！!?？\s]", "", last["text"]) == EXPECTED
    assert last["packet"]["recognition"]["modalities"] == ["audio","text"]
    assert last["packet"]["visual"] == "missing" and not bridge.voice.turn
    assert c.js("document.querySelector('#mic-edit').value") == last["text"]
    if immersive:
        assert c.shown("#mic-use") and "C2" in c.text("#mic-cue")
        assert last.get("trace") and not set(last) & {"_local","decision_inputs","scores"}
        assert bridge.voice.decision and c.shown("#mic-trace")
        # For screenshots we explicitly resized the offscreen surface, which
        # can clear Qt's fullscreen flag. Compare to the actual pre-modal state.
        window_state = c.w.windowState()
        c.click("#mic-trace")
        wait_for(lambda:c.studio.decision_dialog is not None)
        sheet=c.studio.decision_dialog
        def current_label():
            response=[]
            sheet.view.page().runJavaScript("window.routeView?.get()?.label || ''",0,response.append)
            wait_for(lambda:response)
            return response[0]
        wait_for(lambda:current_label()==last["packet"]["combined"])
        assert not bridge.voice.turn and not c.requests
        if c.pictures:
            wait(200)
            assert sheet.grab().save(str(c.pictures/"voice-trace.png"))
        sheet.close()
        wait_for(lambda:c.studio.decision_dialog is None)
        assert c.shown("#mic-edit") and c.shown("#voice-space") and not c.w.heading_bar.isVisible()
        assert c.w.windowState() == window_state
        assert c.js("document.querySelector('#mic-edit').value") == last["text"]
    assert "整句结果" in c.text("#walk-state")
    assert not c.requests and not bridge.gateway.pending
    c.shot("confirmed")
    print("C2", last["packet"]["combined"], "conflict", last["packet"]["conflict"], flush=True)
    c.click("#mic-next")
    start = monotonic()
    wait_for(lambda: not c.shown("#talk-typing"), seconds=55)
    response_time = monotonic()-start
    source, reply = c.text(LAST+" small"), c.text(LAST+" p")
    if "DeepSeek" not in source or "参考本句 C2" not in source or not reply:
        raise RuntimeError("Did not receive a model reply. " + c.text('#talk-log li[data-kind=note]:last-of-type')[:110])
    print("Reply", round(response_time,2), reply, flush=True)
    if not live:
        assert len(c.requests) == 1
        req = c.last()
        assert req["text"] == last["text"] and req["situation"] == "本轮为虚构练习。"
        assert not req["recent"] and req["preference"] == "ideas" and req["spoken"]["source"] == "example"
        assert not set(req) & {"profile","observation","recognition","pcm","transcript","scores"}
    c.shot("reply")
    wait_for(lambda: bool(audio) or not c.shown("#mic-room"), seconds=85)
    assert audio and audio[0][:4] == b"RIFF", "No warm speaker audio"
    render_time = monotonic()-start-response_time
    wait_for(lambda: "正在朗读" in c.text(LAST+" .talk-speech-note"))
    if immersive:
        wait_for(lambda: c.js("document.querySelector('#voice-space').dataset.speaking==='true'"))
        assert c.text("#space-reply")==reply and "参考本句 C2" in c.text("#space-route")
        assert last["text"] in c.text("#space-user")
        assert not bridge.voice.turn
    c.shot("speaking")
    print("Serena", bridge.speaker.engines[bridge.speaker.index].parent.name,
          round(render_time,2), "s · local WAV", len(audio[0]), flush=True)
    if immersive:
        wait_for(lambda:c.shown("#mic-repeat"),seconds=78)
        c.shot("space-finished")
        assert not bridge.voice.turn
        count_before=len(audio)
        c.click("#mic-repeat")
        wait_for(lambda: c.js("document.querySelector('#voice-space').dataset.speaking==='true'"))
        assert not bridge.speaker.key and len(audio)==count_before
        c.click("#mic-pause")
        assert not c.shown(LAST+" .talk-read[data-playing=true]") and not bridge.voice.turn
        c.click("#mic-end")
        wait_for(lambda: c.w.sidebar.isVisible() and not c.w.isFullScreen())
    wait_for(lambda: not c.shown("#mic-room"), seconds=78)
    c.shot("finished")
    # An explicit end in full screen appends a status row after the reply.
    if immersive:
        assert "已结束" in c.text(LAST)
    read_button = ("#talk-log li:nth-last-child(2)" if immersive else LAST)+" .talk-read"
    assert "重听" in c.text(read_button) and not bridge.voice.turn and not bridge.voice.decision
    count = len(audio)
    if not live:
        assert count == 2, "The long fixture should have two spoken sentences"
    clip = joined_audio(audio)
    if c.pictures:
        (c.pictures/"serena.wav").write_bytes(clip)
        (c.pictures/"reply.txt").write_text(reply, encoding="utf8")
        (c.pictures/"example.json").write_text(json.dumps({
            "live":live, "frames":frames, "model":bridge.gateway.direct.model, "text":last["text"],
            "packet":last["packet"], "replySeconds":response_time, "voiceSeconds":render_time,
        },ensure_ascii=False,indent=2), encoding="utf8")
    c.click(read_button)
    assert c.shown(read_button+"[data-playing=true]") and not bridge.speaker.key
    c.click(read_button)
    assert len(audio)==count, "Replay should use the in-memory clips"
    bridge.voice.emitted.disconnect(record)
    bridge.speaker.done.disconnect(speech)
    print("PASS · C2, provisional recognition, final turn, playback and replay", flush=True)


def loop_checks(c):
    # The UI's mic path receives a mock device. Redirect at the very last step
    # to the same real-time synthetic stream without touching physical inputs.
    bridge = c.studio.bridge
    real_listen = VoiceInput._listen
    heard, overlaps = [], []

    def listen(turn):
        assert turn.device == DUMMY, "Unexpected microphone"
        # This callback runs in the QWebChannel slot. Wait outside that stack.
        c.studio.page.runJavaScript("!!document.querySelector('#talk-log .talk-read[data-playing=true]')",
                                    0, overlaps.append)
        heard.append(turn.identity)
        turn.device = "example"
        real_listen(bridge.voice, turn)

    def devices(key):
        bridge.voice.listed.emit(key,{"devices":[{"id":DUMMY,"name":"测试输入","host":"模拟","default":True}],
                                     "example":True},"")

    def begin():
        choose(c)
        assert c.js("document.querySelector('#mic-device').value") == DUMMY
        c.click("#mic-permit")
        c.click("#mic-start")

    with patch.object(bridge.voice, "devices", devices), patch.object(bridge.voice, "_listen", listen):
        # No forwarded sample or prior messages from the isolated rehearsal.
        choose(c)
        c.click("#mic-review")
        c.click("#mic-permit")
        c.click("#mic-start")
        wait_for(lambda: len(heard)>=2, seconds=55)
        assert len(c.requests)==2
        first = c.last()
        assert not first["recent"] and not first["situation"]
        assert first["spoken"]["source"]=="microphone" and first["spoken"].get("tone")
        assert "本句语音" in c.text("#walk-source")
        c.shot("continuous")
        wait_for(lambda: c.js("document.querySelector('#mic-room').dataset.phase==='listen'"))
        c.click("#mic-end")
        wait_for(lambda: bridge.voice.turn is None)
        assert len(c.requests)==2 and not c.shown("#mic-room")

        choose(c)
        c.click("#mic-review")
        c.click("#mic-loop")
        c.click("#mic-permit")
        c.click("#mic-start")
        wait_for(lambda: c.shown("#mic-edit"),seconds=35)
        c.fill("#mic-edit","我现在有点紧张，想聊聊明天的答辩。")
        assert "已修改" in c.text("#mic-cue")
        c.click("#mic-next")
        wait_for(lambda: len(c.requests)==3,seconds=10)
        changed = c.last()
        assert changed["spoken"]=={"source":"microphone"} and "紧张" in changed["situation"]
        wait_for(lambda: not c.shown("#mic-room"),seconds=35)
        assert c.text("#walk-label")=="紧张"
        c.say("明天的安排有点满",expect_reply=True)
        assert "spoken" not in c.last()
        c.click("#talk-auto")

        choose(c)
        c.click("#mic-share")
        c.click("#mic-permit")
        c.click("#mic-start")
        wait_for(lambda: c.shown("#mic-edit"),seconds=35)
        c.click("#mic-next")
        wait_for(lambda: not c.shown("#mic-room"),seconds=15)
        assert c.last()["spoken"]=={"source":"microphone"} and c.text("#walk-label")=="紧张"
        assert len(c.requests)==5
        begin()
        wait_for(lambda: c.js("document.querySelector('#mic-room').dataset.phase==='listen'"))
        c.click("#talk-more")
        wait_for(lambda: bridge.voice.turn is None)
        c.click("#talk-dlg-close")
        assert not c.shown("#mic-room") and len(c.requests)==5
        assert len(heard)==len(set(heard))
        wait_for(lambda: len(overlaps)==len(heard))
        assert not any(overlaps)
    print("PASS · loop, no echo, opt-out, corrections, typed turns, interruption", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--pauses-only", action="store_true",
                        help="Check three pause lengths locally with real Silero, ASR and C2. No mic, UI or API.")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--sample-only", action="store_true", help="Skip simulated mic tests")
    parser.add_argument("--immersive", action="store_true", help="Exercise native fullscreen and cached spoken replay")
    args = parser.parse_args()
    if args.pauses_only:
        if args.live:
            parser.error("--pauses-only is local and cannot be used with --live")
        configure_environment()
        check_pauses()
        return
    if args.live and not sys.stdin.isatty():
        raise SystemExit("Use a private interactive terminal for the live test.")
    if args.out:
        args.out.mkdir(exist_ok=True,parents=True)
    configure_environment()
    app=QApplication([])
    with TemporaryDirectory() as folder, ExitStack() as ctx:
        log=Path(folder)/"requests.jsonl"
        if not args.live:
            ctx.enter_context(patch.object(deepseek_service, "SERVICE", Path(__file__).with_name("_mock_provider.mjs").resolve()))
            ctx.enter_context(patch.dict(os.environ, {"STUDIO_TEST_FILE":str(log)}))
        w=MainWindow(Controller(database=":memory:"))
        w.studio.store=StudioStore()
        w.resize(1440,900)
        w.show()
        wait(160)
        try:
            c=ChatProbe(w,log,args.out)
            secret = getpass("DeepSeek API Key (one synthetic turn, memory only): ").strip() if args.live else "offline-test-value"
            if not secret:
                raise SystemExit("Missing key")
            w.quick_chat.click()
            w.studio.page.setAudioMuted(True)
            w.studio.page.failed.connect(c.errors.append)
            direct=w.studio.bridge.gateway.direct
            try:
                direct.start(key=secret)
            finally:
                del secret
            wait_for(lambda:w.studio.online)
            wait_for(lambda:c.shown("#talk-form"))
            assert "DeepSeek · 已启用" in c.text("#talk-status")
            check_sample(c, args.live, args.immersive)
            if not args.live and not args.sample_only:
                loop_checks(c)
            c.click("#talk-connect")
            c.click("#chat-off")
            wait_for(lambda:not direct.active)
            assert not direct.token and not w.studio.store.records and not c.errors
            assert not w.studio.bridge.card.card and not w.studio.bridge.voice.turn
        finally:
            w.close()
            wait(250)
            app.processEvents()


if __name__ == "__main__":
    main()
