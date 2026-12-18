"""Test the desktop voice controls with real Mandarin TTS and a local model stub.

Uses a test-only extremely low utterance volume. Never changes Windows sound
settings or records the microphone or system audio.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .check_chat import ChatProbe
from .check_presentation import QApplication, Controller, MainWindow, StudioStore, configure_environment, wait, wait_for
from emotion_assistant import deepseek_service

# Qt WebEngine intentionally skips speech on a muted page. Retain the OS
# engine and its real timing events, clamp only these test utterances.
MONITOR = """
(() => {
  const engine=window.speechSynthesis, original=engine.speak.bind(engine);
  window.voiceProbe=[];
  engine.speak=u=>{
    const record={text:u.text,volume:u.volume,rate:u.rate,name:u.voice.name,local:u.voice.localService,
      began:0,ended:0,boundaries:0,error:''};
    voiceProbe.push(record);
    u.volume=0.001;
    u.addEventListener('start',()=>record.began=performance.now());
    u.addEventListener('boundary',()=>record.boundaries++);
    u.addEventListener('end',()=>record.ended=performance.now());
    u.addEventListener('error',event=>record.error=event.error);
    original(u);
  };
  return true;
})()
"""


def monitor(c):
    wait_for(lambda: c.js("!!window.speechSynthesis?.getVoices().some(v=>v.localService && /^zh/i.test(v.lang))"))
    assert c.js(MONITOR)
    c.studio.page.setAudioMuted(False)


def events(c):
    return json.loads(c.js("JSON.stringify(window.voiceProbe)"))


READING = "#talk-log .talk-read[data-playing=true]"
LATEST = "#talk-log li:last-child .talk-read"


def started(c, offset):
    wait_for(lambda: c.js(f"!!voiceProbe[{offset}]?.began"), seconds=7)
    assert c.shown(READING)


def completed(c, offset, reply):
    wait_for(lambda: not c.shown(READING), seconds=max(30, len(reply) + 15))
    spoken = events(c)[offset:]
    assert spoken and all(v["local"] and not v["error"] and v["began"] and v["ended"] > v["began"] for v in spoken), spoken
    duration = spoken[-1]["ended"] - spoken[0]["began"]
    assert duration > 350 and sum(v["boundaries"] for v in spoken) > 0
    # Pronounce the content, never Markdown delimiters or emoji names.
    def words(line):
        return "".join(ch for ch in line if ch.isalnum())
    assert words("".join(v["text"] for v in spoken)) == words(reply)
    print(f"PASS · {spoken[0]['name']}, {len(spoken)} phrases, {duration/1000:.2f}s, "
          f"{sum(v['boundaries'] for v in spoken)} speech boundaries", flush=True)
    return duration


def check(c):
    w = c.w
    w.resize(1440, 900)
    w.quick_chat.click()
    c.studio.page.setAudioMuted(True)
    c.studio.page.failed.connect(c.errors.append)
    wait_for(lambda: c.studio.online)
    wait_for(lambda: c.shown("#talk-auto"))
    monitor(c)
    assert c.js("document.querySelector('#talk-auto').getAttribute('aria-pressed')==='true'")
    assert not events(c)
    c.click("#talk-voice-settings")
    assert c.shown("#reply-speaker")
    c.shot("voice-settings")
    choices = json.loads(c.js("JSON.stringify(Array.from(document.querySelector('#reply-speaker').options,o=>o.value).filter(Boolean))"))
    assert choices
    c.fill("#reply-speaker", choices[-1])
    c.fill("#reply-volume", "40")
    c.fill("#reply-rate", "1.16")
    c.click("#reply-preview")
    wait_for(lambda: c.js("!!voiceProbe[0]?.began"))
    assert events(c)[0]["name"] == choices[-1]
    assert abs(events(c)[0]["volume"]-.40) < .001 and events(c)[0]["rate"] > 1
    c.click("#reply-apply")
    wait_for(lambda: not c.js("speechSynthesis.speaking"))
    c.connect()
    offset = len(events(c))
    c.say("我想聊聊明天的课程答辩", expect_reply=True)
    started(c, offset)
    c.shot("voice-playing-stub")
    reply = c.text("#talk-log li:last-child p")
    assert reply == "你最想先聊哪一部分？"
    completed(c, offset, reply)
    assert c.text(LATEST) == "重听" and len(c.requests) == 1
    offset = len(events(c))
    c.click(LATEST)
    started(c, offset)
    c.click(LATEST)
    wait_for(lambda: not c.js("speechSynthesis.speaking"))
    assert len(c.requests) == 1 and not c.shown(READING)
    c.click("#talk-auto")
    offset = len(events(c))
    c.say("只聊文字的时候", expect_reply=True)
    wait(160)
    assert len(events(c)) == offset and not c.shown(READING)
    c.say("再说一遍")
    started(c, offset)
    c.say("停止朗读")
    wait_for(lambda: not c.js("speechSynthesis.speaking"))
    assert len(c.requests) == 2
    c.say("开启自动朗读")
    c.click("#talk-connect")
    c.click("#chat-off")
    wait_for(lambda: not c.studio.bridge.gateway.direct.active)
    offset = len(events(c))
    c.say("我今天有点累")
    started(c, offset)
    c.shot("voice-playing-local")
    assert not c.js("!!document.querySelector('#talk-log .mine .talk-read')")
    c.click("#talk-reset")
    c.click("#talk-extra .primary")
    wait(450)
    assert not c.js("speechSynthesis.speaking") and not c.shown(READING)
    offset = len(events(c))
    c.say("我很紧张")
    started(c, offset)
    # A bundled guide should take over, without a second TTS utterance.
    c.studio.page.setAudioMuted(True)
    c.click("#walk-start")
    wait_for(lambda: "中文引导" in c.text("#walk-audio"))
    assert not c.shown(READING)
    wait(800)
    assert len(events(c)) == offset+1
    c.click(LATEST)
    assert "暂停引导" in c.text("#walk-audio")
    c.click("#walk-finish")
    c.click("#walk-skip")
    c.click("#talk-reset")
    c.click("#talk-extra .primary")
    c.studio.page.setAudioMuted(False)
    offset = len(events(c))
    c.say("我很开心")
    started(c, offset)
    w.return_to_source.click()
    wait_for(lambda: not c.js("speechSynthesis.speaking") and not c.shown(READING))
    assert not c.errors and not w._device_check_started
    print("PASS · local voices, speed and volume, cancellation, text only, replay, guide priority, reset and page exit")


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screens", type=Path)
    args=parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True,exist_ok=True)
    configure_environment()
    app=QApplication([])
    with TemporaryDirectory(prefix="reply-test-") as folder:
        root=Path(folder)
        config,log=root/".env",root/"synthetic.jsonl"
        config.write_text("MODEL_API_KEY=offline-test-value\nMODEL_NAME=deepseek-flash\n",encoding="utf8")
        stub=Path(__file__).with_name("_mock_provider.mjs").resolve()
        with (patch.object(deepseek_service,"SERVICE",stub),
              patch.object(deepseek_service,"CONFIG",config),
              patch.dict(os.environ, {"STUDIO_TEST_FILE":str(log)})):
            w=MainWindow(Controller(database=":memory:"))
            w.studio.store=StudioStore(root/"records.json")
            w.show()
            wait(150)
            try:
                check(ChatProbe(w,log,args.screens))
            finally:
                w.close()
                wait(250)
                app.processEvents()


if __name__ == "__main__":
    main()
