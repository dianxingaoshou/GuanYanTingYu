"""Verify the actual single-file handout in an isolated Chromium view."""
from __future__ import annotations

import os
import time
import json

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
os.environ.setdefault("QT_QUICK_BACKEND", "software")
os.environ.setdefault("QTWEBENGINE_CHROMIUM_FLAGS", "--disable-gpu --disable-gpu-compositing")

from PySide6.QtCore import QUrl
from PySide6.QtWebEngineCore import QWebEnginePage, QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView
from PySide6.QtWidgets import QApplication

from emotion_assistant import APP_TITLE
from emotion_assistant.demo_catalog import load_catalog
from emotion_assistant.observation import EMOJI, TONE
from emotion_assistant.paths import ROOT
from ._presentation_qt import wait


class CheckPage(QWebEnginePage):
    def __init__(self, parent):
        super().__init__(parent)
        self.errors = []

    def javaScriptConsoleMessage(self, level, message, line, source):
        if level == QWebEnginePage.JavaScriptConsoleMessageLevel.ErrorMessageLevel:
            self.errors.append((line, message[:180]))


def until(condition, timeout=8):
    end = time.monotonic() + timeout
    while not condition():
        if time.monotonic() >= end:
            raise TimeoutError("离线演示未按时响应")
        wait(25)


def verify(view):
    page = CheckPage(view)
    view.setPage(page)
    page.setAudioMuted(True)
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.LocalContentCanAccessRemoteUrls,False)
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.PlaybackRequiresUserGesture,False)
    page.settings().setAttribute(QWebEngineSettings.WebAttribute.LocalStorageEnabled,False)

    def js(expr):
        replies = []
        page.runJavaScript(expr, 0, replies.append)
        until(lambda: replies)
        return replies[0]

    def click(selector):
        element = f"document.querySelector({json.dumps(selector)})"
        assert js(f"!!{element}?.getClientRects().length"), selector
        js(f"{element}.click()")
        wait(50)

    def read(selector):
        return js(f"document.querySelector({json.dumps(selector)}).textContent")

    def fits():
        assert js("document.documentElement.scrollWidth <= innerWidth")
        assert js("innerWidth < 901 || document.querySelector('#continue').getBoundingClientRect().bottom <= innerHeight")

    loaded = []
    view.loadFinished.connect(loaded.append)
    view.resize(1366,768)
    view.show()
    path = ROOT / "答辩材料/观颜听语-离线互动演示.html"
    view.setUrl(QUrl.fromLocalFile(str(path)))
    until(lambda: loaded)
    assert loaded[0] and js("document.title") == APP_TITLE
    until(lambda: js("document.getElementById('boot').hidden"))
    clips, errors = load_catalog()
    assert not errors and len(clips)==6
    player = "document.querySelector('#video')"
    for i,clip in enumerate(clips):
        view.resize(*[(1366,768),(1024,640),(1200,610),(1366,720),(375,812),(1440,900)][i])
        if i==3:
            click("#group")
        click(f"#clips button:nth-child({i%3+1})")
        until(lambda: js(f"{player}.readyState >= 3"))
        assert abs(js(f"{player}.duration") - clip.duration/1000) < .16
        assert clip.path.stem in read("#source") and read("#phase") == "等待播放"
        click("#play")
        start = time.monotonic()
        stamps = set()
        while not js(f"{player}.ended"):
            assert time.monotonic()-start < 14, clip.title
            stamp = js("document.querySelector('#stamps [aria-pressed=true]')?.textContent")
            if stamp:
                stamps.add(stamp)
            wait(50)
        until(lambda: read("#phase")=="整段实测")
        assert all(f"{ms / 1000:g}s" in stamps for ms in clip.times[:-1]), stamps
        assert read("#words")==clip.final["transcript"]
        tone = clip.final["label"]
        assert read("#outcome")==TONE[tone] and read("#face")==EMOJI[tone]
        fits()
        click("#open-compare")
        assert js("document.querySelectorAll('#views tr').length")==4
        assert clip.sha256 in read("#hash")
        click("#close-compare")
        click("#stamps button:nth-child(2)")
        assert "2.5" in read("#fusion-head")
        click("#continue")
        click("#continue")
        expected = {"negative":"break","neutral":"grounding","positive":"task_split"}[tone]
        assert js("document.querySelector('#walk-options [aria-pressed=true]').value")==expected
        assert read("#walk-label")==TONE[tone]
        assert "本地引导" in read("#talk-status")
        assert js("document.getElementById('talk-auto').getAttribute('aria-pressed') === 'false'")
        assert js("document.querySelectorAll('#talk-log .talk-read').length >= 1")
        assert js("document.getElementById('talk-connect').disabled")
        assert js("document.querySelector('#talk-privacy button') === null")
        assert js("document.documentElement.scrollWidth <= innerWidth")
        assert js("innerWidth <= 800 || document.querySelector('#walk-start').getBoundingClientRect().bottom <= innerHeight+2")
        assert js("document.querySelector('#walk-stage').clientHeight >= 200")
        assert js("document.querySelector('.talk-header').scrollWidth <= document.querySelector('.talk-header').clientWidth+1")
        if i == 0:
            click("#talk-voice-settings")
            assert "本机" in read("#reply-provider")
            assert not js("document.querySelector('#reply-enabled').checked")
            click("#reply-apply")
            js("(()=>{let box=document.getElementById('talk-input');box.value='识别错了，我其实很紧张';box.dispatchEvent(new Event('input'));})()")
            click("#talk-send")
            assert read("#walk-label")=="紧张" and read("#walk-face")=="😟"
            assert js("document.querySelector('#walk-options [aria-pressed=true]').value")== 'grounding'
            click("#talk-profile")
            assert js("document.getElementById('profile-remember').hidden")
            click("#talk-dlg-close")
            click("#walk-why")
            assert "偏负向" in read("#talk-extra") and "紧张" in read("#talk-extra")
            click("#talk-extra button:first-child")
            assert read("#walk-label")==TONE[tone]
        assert not js("!!document.querySelector('#walk-pre [aria-pressed=true]')")
        click("#walk-pre button:first-child")
        click("#walk-start")
        if expected != "task_split":
            until(lambda: "正在播放" in read("#walk-audio"))
        if i == 0:
            js("(()=>{const t=document.getElementById('walk-track');t.value='carefree';t.dispatchEvent(new Event('change'));})()")
            until(lambda: "正在播放" in read("#walk-audio"))
        click("#walk-finish")
        click("#walk-post button:first-child")
        click("#walk-help button:nth-child(2)")
        click("#walk-submit")
        assert read("#walk-delta")=="两次困扰自评相同"
        click("#walk-return")
        assert not page.errors, page.errors
        print(clip.title, len(clip.times), TONE[tone], expected, "OK", flush=True)
    print("PASS: offline demo with external access and local storage disabled.")


if __name__ == "__main__":
    app = QApplication([])
    view = QWebEngineView()
    try:
        verify(view)
    finally:
        view.close()
        app.processEvents()
