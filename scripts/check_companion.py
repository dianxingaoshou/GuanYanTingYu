"""Exercise the native full-screen companion with deterministic, synthetic events.

No physical device, personal state, network access or model download. For a
second pass with real ASR, C2 and Serena, use scripts.check_mic --immersive.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .check_chat import ChatProbe
from .check_presentation import (
    QApplication, Controller, MainWindow, StudioStore, configure_environment, wait, wait_for,
)
from emotion_assistant import deepseek_service

FAKE = "c" * 20
WORDS = "明天就要上台答辩了。我准备了好久，还是怕一开口就忘词。"
CUE = {
    "kind": "regulation-observation", "schemaVersion": 1, "source": "session",
    "start": 0, "end": 6, "combined": "negative", "visual": "missing", "conflict": True,
    "audio": "neutral", "recognition": {"model": "C2", "modalities": ["audio", "text"], "text": "negative"},
}


def check(c):
    w = c.w
    voice = c.studio.bridge.voice
    calls = []
    click = c.click

    def phase():
        return c.js("document.querySelector('#mic-room').dataset.phase")

    def devices(key):
        voice.listed.emit(key, {"example": True, "devices": [
            {"id": FAKE, "name": "测试输入", "host": "模拟", "default": True}]}, "")

    def control(data):
        calls.append(data)
        return True

    def emit(kind, **kw):
        raw = dict(turn=calls[-1]["turn"], type=kind)
        raw.update(kw)
        voice.emitted.emit(json.dumps(raw, ensure_ascii=False))

    def transcript():
        emit("listening")
        emit("preview", text=WORDS[:10], packet=CUE)
        wait_for(lambda: "暂判" in c.text("#mic-cue"))
        emit("processing")
        emit("final", text=WORDS, packet=CUE, seconds=6)
        wait_for(lambda: phase() == "review")

    def fits(name):
        wait(150)
        rect = json.loads(c.js("""JSON.stringify((()=>{
            const el=document.getElementById('voice-space');
            return [innerWidth,innerHeight,el.scrollWidth,el.scrollHeight,
                    document.getElementById('mic-end').getBoundingClientRect().bottom];
        })())"""))
        print(name, rect, flush=True)
        c.shot(name)
        assert rect[0]+1 >= rect[2] and rect[1]+1 >= rect[3] and rect[1]+1 >= rect[4], rect

    with patch.object(voice, "devices", devices), patch.object(voice, "control", control):
        assert not w.isFullScreen() and w.sidebar.isVisible()
        click("#talk-auto")
        c.shot("chat")
        click("#talk-immerse")
        assert not calls and c.js("document.querySelector('#mic-start').disabled")
        assert c.js("document.querySelector('#mic-immerse').getAttribute('aria-pressed')==='true'")
        assert "1.6" in c.text("#mic-device-note")
        click("#mic-endpoint input[value=patient]")
        assert "2.8" in c.text("#mic-device-note")
        click("#mic-review")
        click("#mic-ideas")
        c.shot("setup")
        click("#mic-example")
        wait_for(lambda: w.isFullScreen() and c.shown("#voice-space"))
        assert not w.sidebar.isVisible() and not w.heading_bar.isVisible()
        assert calls[-1] == {"action":"start", "device":"example", "allowMic":False, "turn":1}
        w.resize(1366, 768)
        emit("prepare")
        wait_for(lambda: phase() == "prepare")
        fits("prepare")
        emit("listening")
        for i, level in enumerate([1,2,1,0,3,4,5,6,3,1,2,0,2,1,2,5,3,5,4,2,3,1,0,1]):
            emit("meter", elapsed=1+i/10, level=level/6)
        emit("preview", text=WORDS[:15], packet=CUE)
        wait_for(lambda: "暂判" in c.text("#mic-cue"))
        assert not c.requests and "不开麦" in c.text("#space-device")
        fits("listening")
        click("#mic-pause")
        assert phase()=="paused" and calls[-1]=={"action":"stop", "turn":1}
        emit("final", text=WORDS, packet=CUE, seconds=6)
        wait(130)
        assert not c.requests and phase()=="paused"
        fits("paused")
        click("#mic-next")
        assert calls[-1]["turn"]==2 and not calls[-1]["allowMic"]
        transcript()
        assert "😔" in c.text("#mic-cue") and c.shown("#mic-use")
        fits("review")
        click("#mic-adopt")
        assert "只采用文字" in c.text("#mic-cue")
        click("#mic-next")
        wait_for(lambda: phase()=="done")
        assert c.last()["spoken"]=={"source":"example"} and c.last()["text"]==WORDS
        assert "未附情绪标签" in c.text("#space-route")
        assert c.text("#space-reply")==c.text("#talk-log li:last-child p")
        fits("reply")
        w.resize(1024, 640)
        fits("reply-small")
        click("#mic-next")
        transcript()
        click("#mic-next")
        wait_for(lambda: phase()=="done")
        assert c.last()["spoken"]=={"source":"example","tone":"偏负向","conflict":True}
        assert not c.last()["recent"] and "分歧" in c.text("#space-route")
        assert c.shown("#mic-repeat") and c.shown("#mic-next")
        assert len(c.requests)==2
        click("#mic-end")
        wait_for(lambda: not w.isFullScreen())
        assert w.sidebar.isVisible() and w.heading_bar.isVisible() and w._companion_state is None
        assert not c.text("#space-user") and not c.text("#space-reply") and c.shown("#talk-form")
        assert not voice.turn and not c.shown("#voice-space")

        # Demonstration fullscreen must survive the voice overlay.
        w._toggle_presentation()
        click("#talk-mic")
        assert not c.js("document.querySelector('#mic-permit').checked")
        click("#mic-permit")
        click("#mic-start")
        assert calls[-1]["device"]==FAKE and calls[-1]["allowMic"]
        assert calls[-1]["endpoint"]=="patient"
        emit("listening")
        click("#mic-expand")
        assert w._presenting and not w.exit_presentation.isEnabled()
        assert "正在收音" in c.text("#space-device")
        start_count=len(calls)
        click("#space-shrink")
        assert len(calls)==start_count and c.shown("#mic-room") and w.heading_bar.isVisible()
        assert w._presenting and w.isFullScreen() and not w.sidebar.isVisible()
        click("#mic-expand")
        c.js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
        wait_for(lambda: w._companion_state is None)
        assert calls[-1]["action"]=="stop" and w.exit_presentation.isEnabled() and w.isFullScreen()
        w._toggle_presentation()
        assert not w._presenting and not w.isFullScreen() and w.sidebar.isVisible()
        click("#talk-immerse")
        click("#mic-review")
        click("#mic-permit")
        click("#mic-start")
        emit("listening")
        emit("processing")
        emit("final", text="模拟超时", packet=CUE, seconds=6)
        wait_for(lambda:phase()=="review")
        assert "一小段" in c.text("#mic-status") and len(c.requests)==2
        click("#mic-next")
        wait_for(lambda:phase()=="wait" and len(c.requests)==3)
        click("#mic-next")
        click("#mic-pause")
        count=len(calls)
        wait(1950)
        assert len(calls)==count and phase()=="paused" and "迟到" not in c.text("#talk-log")
        click("#mic-end")
        click("#talk-immerse")
        click("#mic-endpoint input[value=manual]")
        assert "说完了" in c.text("#mic-device-note")
        click("#mic-permit")
        click("#mic-start")
        assert calls[-1]["endpoint"]=="manual"
        emit("listening")
        emit("meter", elapsed=3, level=0, waiting=True)
        wait_for(lambda:"等你继续" in c.text("#mic-status"))
        click("#mic-next")
        assert calls[-1]["action"]=="finish"
        emit("processing")
        emit("final", text="好啊", packet=CUE, seconds=1.2)
        wait_for(lambda:len(c.requests)==4)
        assert c.last()["text"]=="好啊"
        wait_for(lambda:calls[-1]["action"]=="start")
        assert calls[-1]["endpoint"]=="manual"
        emit("listening")
        wait_for(lambda:phase()=="listen")
        click("#mic-next")
        emit("processing")
        emit("final", text="我现在有点紧张。", packet=CUE, seconds=2.1)
        wait_for(lambda:len(c.requests)==5 and "本人感受优先" in c.text("#space-route"))
        assert c.last()["spoken"]=={"source":"microphone"} and "紧张" in c.last()["situation"]
        click("#mic-end")
        click("#talk-mic")
        assert "切回 C2" in c.text("#mic-info")
        click("#talk-dlg-close")
        click("#talk-mood")
        click("#mood-clear")
        click("#talk-immerse")
        click("#mic-permit")
        click("#mic-start")
        emit("listening")
        wait_for(lambda:phase()=="listen")
        click("#mic-next")
        emit("processing")
        emit("final", text=WORDS, packet=CUE, seconds=6)
        wait_for(lambda:len(c.requests)==6 and "参考本句 C2 · 偏负向" in c.text("#space-route"))
        assert c.last()["spoken"]=={"source":"microphone","tone":"偏负向","conflict":True}
        wait_for(lambda:calls[-1]["action"]=="start")
        emit("listening")
        wait_for(lambda:phase()=="listen")
        w._navigate(5)
        wait_for(lambda:w._companion_state is None and calls[-1]["action"]=="stop")
        assert not w.isFullScreen() and not w.studio.bridge.voice.turn and not c.errors
        print("PASS: full screen, review, cues, captions, cancellation, short utterances and manual end")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path)
    args=parser.parse_args()
    if args.out:
        args.out.mkdir(exist_ok=True,parents=True)
    configure_environment()
    app=QApplication([])
    stub=Path(__file__).with_name("_mock_provider.mjs").resolve()
    with TemporaryDirectory() as folder, patch.object(deepseek_service, "SERVICE", stub):
        log=Path(folder)/"requests.jsonl"
        with patch.dict(os.environ, {"STUDIO_TEST_FILE":str(log), "GUANYAN_SYSTEM_VOICE":"1"}):
            w=MainWindow(Controller(database=":memory:"))
            w.studio.store=StudioStore()
            w.resize(1440,900)
            w.show()
            wait(150)
            try:
                c=ChatProbe(w,log,args.out)
                w.quick_chat.click()
                w.studio.page.setAudioMuted(True)
                w.studio.page.failed.connect(c.errors.append)
                w.studio.bridge.gateway.direct.start(key="offline-test-value")
                wait_for(lambda:w.studio.online and c.shown("#talk-form"))
                check(c)
            finally:
                w.close()
                wait(250)
                app.processEvents()


if __name__=="__main__":
    main()
