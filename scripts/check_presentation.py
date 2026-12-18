"""Exercise the real desktop, all bundled media and the JS studio, with audio muted.

From the app root: python -m scripts.check_presentation
No camera or microphone, personal database, web requests, or recording.
"""
from __future__ import annotations

import argparse
import faulthandler
import json
import os
from pathlib import Path
import sys
import time

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")
os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--disable-gpu --disable-gpu-compositing")
os.environ.setdefault("QT_MEDIA_BACKEND", "ffmpeg")

from PySide6.QtCore import Qt
from PySide6.QtMultimedia import QAudioBufferOutput
from PySide6.QtTest import QSignalSpy, QTest
from PySide6.QtWidgets import QApplication

from emotion_assistant import APP_TITLE
from emotion_assistant.controller import Controller
from emotion_assistant.demo_catalog import SAMPLES
from emotion_assistant.observation import TONE, EMOJI
from emotion_assistant.paths import configure_environment
from emotion_assistant.studio_store import StudioStore
from emotion_assistant.ui import MainWindow
from ._presentation_qt import wait


def wait_for(condition, seconds=10):
    start = time.monotonic()
    while not condition():
        if time.monotonic() - start > seconds:
            raise AssertionError(f"Timed out at line {sys._getframe(1).f_lineno}")
        wait(15)


def verify(w, out=None):
    demo = w.demo
    p = demo.transport
    studio = w.studio
    studio.store = StudioStore()
    p.mute.setChecked(True)
    assert w.windowTitle() == APP_TITLE and w.tabs.currentIndex() == 5
    assert not w._device_check_started and not w.controller.session_id

    def shot(name, widget=w):
        if out:
            wait(200)
            assert widget.grab().save(str(out / f"{name}.png"))

    def js(code):
        replies = []
        studio.page.runJavaScript(code, 0, replies.append)
        wait_for(lambda: replies)
        return replies[0]

    def click(css):
        assert js(f"!!document.querySelector('{css}')?.getClientRects().length"), css
        js(f"document.querySelector('{css}').click()")

    def content(css):
        return js(f"document.querySelector('{css}').textContent")

    def fits():
        wait(100)
        size = js("JSON.stringify([innerWidth,innerHeight,document.documentElement.scrollWidth,document.documentElement.scrollHeight])")
        width, height, scroll, bottom = json.loads(size)
        assert scroll <= width, size
        assert js("document.querySelector('#walk-stage>div:not([hidden]) .primary').getBoundingClientRect().bottom <= innerHeight+1"), size

    shot("home")
    assert not w.voice_replay.isVisible()
    w.local_media_page.recognition.demo_button.click()
    assert len(demo.clips) == len(SAMPLES) and not demo.errors
    assert w.voice_replay.isVisible()
    checks = []
    for index, clip in enumerate(demo.clips):
        faulthandler.dump_traceback_later(24, exit=True)
        print("Testing", clip.path.stem, flush=True)
        if index == 3:
            demo.more.click()
        demo.selectors[index].click()
        assert demo.clip is clip
        assert not demo.current_step and not p.playing
        wait_for(lambda: p._ready)
        if index == 0:
            shot("sample")
            QTest.keyClick(w.focusWidget(), Qt.Key.Key_Right)
            assert demo.current_step is clip.steps[0]
            QTest.keyClick(w.focusWidget(), Qt.Key.Key_Left)
            assert p.position == 0
        frames, states = set(), set()
        audio = QAudioBufferOutput(p.player)
        p.player.setAudioBufferOutput(audio)
        # Use a native observer for audio. Python callbacks in the decoder
        # thread race the GUI when seeking and stopping on Windows.
        buffers = QSignalSpy(audio.audioBufferReceived)

        def check_step(ms):
            frame = p.sink.videoFrame()
            if frame.isValid():
                frames.add(frame.startTime())
            if demo.current_step:
                states.add(demo.current_step["at_ms"])

        p.moved.connect(check_step)
        QTest.mouseClick(p.canvas, Qt.MouseButton.LeftButton)
        wait_for(lambda: p.position > 1450)
        p.play.click()
        pos = p.position
        wait(180)
        assert not p.playing and abs(p.position - pos) < 100
        assert demo.current_step is clip.at(p.position)
        assert p.words.text() == demo.current_step["transcript"]
        p.play.click()
        wait_for(lambda: p.finished, 14)
        p.moved.disconnect(check_step)
        assert set(clip.times) == states, (states, clip.times)
        samples = sum(buffers.at(i)[0].frameCount() for i in range(buffers.count()))
        assert len(frames) >= 20 and samples > 10000
        assert demo.current_step is clip.final and p.position == clip.duration
        tone = clip.final["label"]
        assert demo.outcome.text() == TONE[tone] and demo.face.text() == EMOJI[tone]
        assert demo.fusion_box.height() >= demo.face.height()
        assert demo.cta.isVisible() and not demo.cta.visibleRegion().isEmpty()
        assert p.words.text() == clip.final["transcript"]
        for key, row in demo.rows.items():
            direction = clip.packet["recognition"]["text"] if key == "text" else clip.packet[key]
            assert row.face.text() == EMOJI[direction] and row.tone.text() == TONE[direction]
        if index == 0:
            shot("fusion")
            demo.compare.click()
            shot("comparison", demo.dialog)
            demo.dialog.close()
        p.play.click()
        wait_for(lambda: p.playing and 50 < p.position < 1000)
        assert not demo.current_step and clip.final["transcript"] not in p.words.text()
        p.pause()
        demo.markers[1].click()
        wait_for(lambda: abs(p.sink.videoFrame().startTime()/1000 - clip.times[1]) <= 120)
        assert demo.current_step is clip.steps[1]
        demo.markers[1].click()
        assert demo.markers[1].isChecked()
        demo.go(0)
        assert not demo.current_step and not demo.face.text()
        demo.cta.click()
        assert demo.current_step is clip.final
        demo.cta.click()
        assert not p.playing and w.tabs.currentWidget() is studio
        studio.page.setAudioMuted(True)
        wait_for(lambda: studio.online, 15)
        wait_for(lambda: js("document.documentElement.classList.contains('walking')"))
        assert content("#walk-label") == TONE[tone]
        assert content("#walk-face") == EMOJI[tone]
        expected = {"neutral":"grounding", "negative":"break", "positive":"task_split"}[tone]
        assert js("document.querySelector('#walk-options [aria-pressed=true]').value") == expected
        assert not js("!!document.querySelector('#walk-pre [aria-pressed=true]')")
        fits()
        if index == 0:
            shot("regulation")
        click("#walk-pre button:nth-child(7)")
        click("#walk-start")
        fits()
        if expected != "task_split":
            wait_for(lambda: "正在播放" in content("#walk-audio"))
            click("#walk-silence")
            assert "关闭声音" in content("#walk-audio")
            click("#walk-silence")
            wait_for(lambda: "正在播放" in content("#walk-audio"))
        if expected != "break":
            click("#walk-next")
            assert content("#walk-step-name").startswith("2 /")
        if index == 0:
            shot("activity")
        click("#walk-finish")
        fits()
        assert js("document.getElementById('walk-submit').disabled")
        click("#walk-post button:nth-child(4)")
        click("#walk-help button:first-child")
        if index == 0:
            shot("retest")
        click("#walk-submit")
        fits()
        assert content("#walk-before-score") == "6" and content("#walk-after-score") == "3"
        assert content("#walk-delta") == "困扰自评下降 3 分"
        if index == 0:
            shot("outcome")
        assert not studio.store.records and not studio.store.memories and not studio.bridge.gateway.pending
        click("#walk-return")
        wait_for(lambda: w.tabs.currentWidget() is demo)
        checks.append({"id":clip.path.stem,"sampled_frames":len(frames),"audio_frames":samples,
                       "steps":len(states), "label":tone, "activity":expected})
        print(json.dumps(checks[-1]), flush=True)
        faulthandler.cancel_dump_traceback_later()
        w.resize(*((1040,700),(1366,768),(976,580),(1280,800),(1000,610))[index % 5])
    print("Testing offline voice replay", flush=True)
    p.seek(0)
    p.toggle()
    wait_for(lambda: p.playing and p.position > 100)
    w.voice_replay.click()
    popup = demo.voice_dialog
    assert popup and popup.isVisible() and not p.playing
    stopped = p.position
    player = popup.transport
    wait_for(lambda: player.playing and player.position > 250)
    assert player.audio.isMuted() and not player.canvas.image.isNull()
    assert max(player.clip.waveform) >= 99 and not player.clip.times
    QTest.keyClick(popup, Qt.Key.Key_Space)
    wait_for(lambda: not player.playing)
    player.seek(13_500)
    assert player.position == 13_500 and p.position == stopped
    wait_for(lambda: player.sink.videoFrame().startTime() > 13_000_000)
    shot("voice-replay", popup)
    player.seek(player.clip.duration - 350)
    player.toggle()
    wait_for(lambda: player.finished)
    player.play.click()
    wait_for(lambda: player.playing and 0 < player.position < 1000)
    QTest.keyClick(popup, Qt.Key.Key_Escape)
    assert not demo.voice_dialog and not player.player and not p.playing
    assert not w._device_check_started and not studio.bridge.gateway.pending
    w._open_studio({**demo.clip.packet, "source":"file"})
    assert not w.voice_replay.isVisible()
    wait_for(lambda: content("#walk-source") == "C2 融合结果")
    assert content("#walk-label") == TONE[demo.clip.packet["combined"]]
    assert content("#walk-state") == "待确认" and not js("document.getElementById('walk-check').hidden")
    assert "C2" in content("#talk-log") and not js("document.getElementById('walkthrough').hidden")
    fits()
    w.return_to_source.click()
    w._open_studio(None)
    wait_for(lambda: content("#walk-state") == "自由对话")
    assert not content("#walk-channels") and "C2" not in content("#talk-log")
    assert js("document.getElementById('walk-check').hidden")
    assert not w._device_check_started and not w.controller.session_id
    return checks


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screens", type=Path)
    options = parser.parse_args()
    if options.screens:
        options.screens.mkdir(exist_ok=True, parents=True)
    configure_environment()
    app = QApplication([])
    w = MainWindow(Controller(database=":memory:"))
    w.show()
    wait(250)
    try:
        checks = verify(w, options.screens)
        print(f"PASS: {len(checks)} source clips, {sum(c['steps'] for c in checks)} time points.")
    finally:
        w.close()
        app.processEvents()


if __name__ == "__main__":
    main()
