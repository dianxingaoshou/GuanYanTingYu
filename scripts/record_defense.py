"""Record only the app and its own audio assets, never the desktop or devices.

Run python -m scripts.record_defense. The lower third is a presentation aid.
Both ratings are example clicks. No permanent settings or personal sessions.
"""
import argparse
from fractions import Fraction
import json
import os
from pathlib import Path
import time

os.environ["QT_QPA_PLATFORM"] = "offscreen"
os.environ["QT_QUICK_BACKEND"] = "software"
os.environ["QTWEBENGINE_CHROMIUM_FLAGS"] = "--disable-gpu --disable-gpu-compositing"
os.environ["QT_MEDIA_BACKEND"] = "ffmpeg"

import av
import numpy as np
from PySide6.QtCore import Qt
from PySide6.QtGui import QImage
from PySide6.QtWidgets import QApplication, QFrame, QHBoxLayout, QLabel, QVBoxLayout, QWidget
from ._presentation_qt import wait

from emotion_assistant.controller import Controller
from emotion_assistant.demo_center import comparison_dialog
from emotion_assistant.paths import ROOT, configure_environment
from emotion_assistant.studio_store import StudioStore
from emotion_assistant.ui import MainWindow

FPS, RATE = 25, 48000
SIZE = (1600, 900)


def until(condition, timeout=15):
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            raise TimeoutError("等待演示界面超时")
        wait(10)


def pcm(path, seconds):
    """Decode exactly the original playback interval into the soundtrack."""
    samples = np.zeros((2, round(seconds * RATE)), dtype=np.float32)
    with av.open(str(path)) as src:
        resampler = av.AudioResampler(format="fltp", layout="stereo", rate=RATE)
        start = (src.start_time or 0) / av.time_base
        for frame in src.decode(audio=0):
            for sound in resampler.resample(frame):
                data = sound.to_ndarray()
                offset = round((sound.time - start) * RATE)
                if offset >= samples.shape[1]:
                    return samples
                left, right = max(0, offset), min(samples.shape[1], offset + data.shape[1])
                if right > left:
                    samples[:, left:right] = data[:, left-offset:right-offset]
    return samples


class Capture:
    def __init__(self, target):
        self.root = QWidget()
        self.root.setFixedSize(*SIZE)
        box = QVBoxLayout(self.root)
        box.setSpacing(0)
        box.setContentsMargins(0, 0, 0, 0)
        self.w = MainWindow(Controller(database=":memory:"))
        self.w.studio.store = StudioStore()
        self.w.setParent(self.root, Qt.WindowType.Widget)
        self.w.statusBar().hide()
        box.addWidget(self.w, 1)
        self.ribbon = QFrame()
        self.ribbon.setFixedHeight(74)
        self.ribbon.setStyleSheet("background:#102e2a;color:white;font:600 22px 'Microsoft YaHei UI';")
        line = QHBoxLayout(self.ribbon)
        line.setContentsMargins(42, 0, 42, 0)
        line.setSpacing(32)
        self.step = QLabel()
        self.step.setStyleSheet("color:#f2cf92")
        self.caption = QLabel()
        self.brand = QLabel("观颜听语    /    答辩演示")
        self.brand.setStyleSheet("color:#afd6c9;font-size:17px;")
        line.addWidget(self.step)
        line.addWidget(self.caption, 1)
        line.addWidget(self.brand)
        box.addWidget(self.ribbon)
        self.root.show()
        wait(320)
        self.frame = 0
        self.out = av.open(str(target), "w", format="mp4", options={"movflags":"+faststart"})
        self.video = self.out.add_stream("libx264", rate=FPS)
        self.video.width, self.video.height = SIZE
        self.video.pix_fmt = "yuv420p"
        self.video.thread_count = 5
        self.video.options = {"preset":"veryfast", "crf":"17", "tune":"stillimage"}
        self.audio = self.out.add_stream("aac", rate=RATE)
        self.audio.layout = "stereo"
        self.audio.bit_rate = 160000
        self.packets, self.sounds = [], []

    def say(self, step, text):
        self.step.setText(step)
        self.caption.setText(text)
        QApplication.processEvents()
        assert self.caption.fontMetrics().horizontalAdvance(text) <= self.caption.width()
        print(f"{self.frame/FPS:05.2f}", step, text, flush=True)

    def take(self, seconds, *, live=False):
        start = time.monotonic()
        source = None
        for i in range(round(FPS*seconds)):
            if live or source is None:
                delay = (start+i/FPS) - time.monotonic()
                if delay > .001:
                    wait(int(delay*1000))
                QApplication.processEvents()
                image = self.root.grab().toImage().convertToFormat(QImage.Format.Format_RGBA8888)
                if image.size().toTuple() != SIZE:
                    raise ValueError("Please record at QT_SCALE_FACTOR=1")
                pixels = np.frombuffer(image.constBits(), np.uint8).reshape(SIZE[1], SIZE[0], 4)
                source = av.VideoFrame.from_ndarray(pixels, format="rgba").reformat(format="yuv420p")
            source.pts = self.frame
            self.packets.extend(self.video.encode(source))
            self.frame += 1

    def js(self, expr):
        r = []
        self.w.studio.page.runJavaScript(expr, 0, r.append)
        until(lambda: r)
        return r[0]

    def click(self, css):
        if not self.js(f"!!document.querySelector('{css}')?.getClientRects().length"):
            raise RuntimeError("不可用的演示按钮 " + css)
        self.js(f"document.querySelector('{css}').click()")
        wait(110)

    def message(self, text):
        for value in range(1, len(text)+1):
            part = json.dumps(text[:value], ensure_ascii=False)
            self.js("(()=>{const el=document.querySelector('#talk-input');el.focus();el.value="+part+
                    ";el.dispatchEvent(new Event('input'));})()")
            wait(38)
            self.take(.08)
        self.take(.6)
        self.click("#talk-send")
        until(lambda: self.js("document.querySelector('#talk-log')?.textContent.includes("+
                              json.dumps(text, ensure_ascii=False)+")"))

    def highlight(self, control):
        control.setDown(True)
        self.take(.32)
        control.setDown(False)
        control.click()
        wait(100)

    def compare(self):
        # Render the application's native modal within the recording bounds.
        modal = QFrame(self.w)
        modal.setGeometry(self.w.rect())
        modal.setObjectName("presentationModal")
        modal.setStyleSheet("QFrame#presentationModal{background:rgba(13, 38, 33, 0.44);}")
        layout = QVBoxLayout(modal)
        dialog = comparison_dialog(self.w.demo.clip, modal)
        dialog.setParent(modal, Qt.WindowType.Widget)
        dialog.setAutoFillBackground(True)
        dialog.setStyleSheet("QDialog{background:white;border-radius:14px;}")
        dialog.setFixedWidth(800)
        layout.addWidget(dialog, 0, Qt.AlignmentFlag.AlignCenter)
        modal.show()
        dialog.show()
        wait(180)
        self.say("03   实测对照", "同一条原片去掉文字后，C2 的整段判断从偏负向变为偏正向。")
        self.take(5.0)
        modal.hide()
        modal.deleteLater()
        wait(50)

    def record(self):
        demo = self.w.demo
        p = demo.transport
        self.say("01   进入演示", "从首页进入演示中心，选择一段已核验的 C2 实测音视频。")
        self.take(2.7)
        self.highlight(self.w.local_media_page.recognition.demo_button)
        until(lambda:p._ready)
        # Encode the clip's own track directly. Keep the recording run quiet
        # without drawing a muted icon over the audible recording.
        p.audio.setVolume(0)
        self.say("02   同步回放", "波形来自原片音轨。播放到标记点时，声音、画面和文字的判断会一起更新。")
        self.take(2.5)
        start = self.frame
        p.play.click()
        self.take(8.2, live=True)
        assert p.finished and demo.current_step is demo.clip.final
        self.sounds.append((start, pcm(demo.clip.path, demo.clip.duration/1000)))
        self.say("02   整段融合", "声音和画面偏正向，文字偏负向。C2 复核后的整段结果是偏负向。")
        self.take(4.2)
        self.compare()
        self.say("04   自适应调节", "一键带入整段识别摘要，系统会推荐活动。原片和转写留在识别页。")
        self.take(1.7)
        self.highlight(demo.cta)
        self.w.studio.page.setAudioMuted(True)
        until(lambda:self.w.studio.online)
        until(lambda:self.js("document.documentElement.classList.contains('walking')"))
        # The full walkthrough has a music soundtrack. The separate DeepSeek
        # clip demonstrates spoken replies, so show the actual text-only mode here.
        if self.js("document.getElementById('talk-auto').getAttribute('aria-pressed')==='true'"):
            self.click("#talk-auto")
        wait(380)
        self.take(2.0)
        self.say("04   对话调节", "识别有偏差时，可以打字纠正，也可以点「语音对话」，把真实感受告诉小观。")
        self.message("识别错了，我其实很紧张")
        assert self.js("document.querySelector('#walk-label').textContent") == "紧张"
        assert self.js("document.querySelector('#walk-options [aria-pressed=true]').value") == "grounding"
        self.take(2.4)
        self.say("04   自主选择", "推荐随本人感受改为感官引导。也能自己选练习，或在档案里填写偏好。")
        self.click("#talk-profile")
        self.take(2.8)
        self.click("#talk-dlg-close")
        self.click("#walk-options [value=break]")
        self.say("04   选择练习", "这里改选声音休息，点选 6 分作为活动前的示范自评。")
        self.click("#walk-pre button:nth-child(7)")
        self.take(3.0)
        self.click("#walk-start")
        until(lambda:"正在播放" in self.js("document.querySelector('#walk-audio').innerText"))
        start = self.frame
        self.say("04   声音休息", "播放本地钢琴曲。可以在聊天框发“换一首”，也可以提前结束并复测。")
        self.take(6.0, live=True)
        sound = pcm(ROOT / "regulation/src/media/meditation-impromptu-02.ogg", (self.frame-start)/FPS)
        sound *= .4 / max(.1, float(abs(sound).max()))
        fade = int(.35*RATE)
        sound[:, :fade] *= np.linspace(0,1,fade)
        sound[:, -fade:] *= np.linspace(1,0,fade)
        self.sounds.append((start, sound))
        self.click("#walk-finish")
        self.say("05   即时复测", "活动后再次选择困扰程度，用表情记录这次体验。")
        self.take(1.8)
        self.click("#walk-post button:nth-child(5)")
        self.take(1.1)
        self.click("#walk-help button:first-child")
        self.take(1.6)
        self.click("#walk-submit")
        assert "2 分" in self.js("document.querySelector('#walk-delta').textContent")
        self.say("05   前后对比", "6 分和 4 分是演示自评。系统只比较这两次输入，演示结果不写入个人档案。")
        self.take(4.4)
        self.click("#walk-return")
        until(lambda:self.w.tabs.currentIndex() == 7)
        self.say("06   切换样例", "点击「换一组」继续演示。需要现场推理时，可选择「本机重算」。")
        self.take(1.3)
        self.highlight(demo.more)
        until(lambda:p._ready)
        self.take(2.7)
        assert not self.w.studio.store.records
        print("duration", self.frame/FPS, flush=True)

    def save(self):
        self.packets.extend(self.video.encode())
        wave = np.zeros((2, self.frame*RATE//FPS), np.float32)
        for offset, sound in self.sounds:
            pos = offset*RATE//FPS
            wave[:, pos:pos+sound.shape[1]] = sound
        for i in range(0, wave.shape[1], 1024):
            chunk = av.AudioFrame.from_ndarray(np.ascontiguousarray(wave[:, i:i+1024]), format="fltp", layout="stereo")
            chunk.sample_rate, chunk.pts, chunk.time_base = RATE, i, Fraction(1,RATE)
            self.packets.extend(self.audio.encode(chunk))
        self.packets.extend(self.audio.encode())
        for packet in sorted(self.packets, key=lambda p:p.dts*p.time_base):
            self.out.mux(packet)

    def close(self):
        self.w.close()
        self.root.close()
        self.out.close()
        QApplication.processEvents()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, default=ROOT / "答辩材料/观颜听语-答辩演示.mp4")
    options = parser.parse_args()
    options.out.parent.mkdir(exist_ok=True, parents=True)
    configure_environment()
    app = QApplication([])
    tmp = options.out.with_suffix(".recording.mp4")
    capture = Capture(tmp)
    try:
        capture.record()
        capture.save()
    finally:
        capture.close()
        app.processEvents()
    tmp.replace(options.out)


if __name__ == "__main__":
    main()
