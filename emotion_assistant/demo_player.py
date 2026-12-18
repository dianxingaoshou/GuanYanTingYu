"""Local A/V transport. Evidence follows decoded media time, never wall time."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

import PySide6
from PySide6.QtCore import QPointF, QRectF, Qt, QUrl, Signal, Slot
from PySide6.QtGui import QColor, QImage, QPainter, QPainterPath, QPen, QPolygonF
from PySide6.QtMultimedia import QAudioOutput, QMediaPlayer, QVideoFrame, QVideoSink
from PySide6.QtWidgets import QComboBox, QFrame, QHBoxLayout, QSizePolicy, QSlider, QVBoxLayout, QWidget

from .studio_design import button, icon, label

# On Windows Qt loads its media plugin on first use, after Python releases
# its temporary DLL search path. Keep the wheel's FFmpeg DLLs resolvable.
_QT_DLLS = os.add_dll_directory(str(Path(PySide6.__file__).parent)) if os.name == "nt" else None


@dataclass(frozen=True)
class RecordedClip:
    """A finished recording with real audio, independent of the C2 sample timeline."""
    path: Path
    duration: int
    waveform: tuple[int, ...]
    times: tuple[int, ...] = ()

    @classmethod
    def read(cls, path):
        import av
        import numpy as np

        with av.open(str(path)) as media:
            if not media.duration or not media.streams.audio or not media.streams.video:
                raise ValueError("Missing audio or video")
            duration = round(media.duration / 1000)
            if not 0 < duration <= 120_000:
                raise ValueError("Unexpected recording duration")
            samples = np.concatenate([frame.to_ndarray()[0].astype(np.float32)
                                      for frame in media.decode(audio=0)])
        if samples.size < 240:
            raise ValueError("Missing audio samples")
        rms = np.array([np.sqrt(np.mean(part ** 2)) for part in np.array_split(samples, 240)])
        return cls(path, duration, tuple(int(v) for v in 100 * rms / max(rms.max(), 1e-8)))


def poster(path):
    """A still decoded from this local clip, independent of the playback clock."""
    import av

    try:
        with av.open(str(path)) as media:
            frame = next(media.decode(video=0))
            width = min(frame.width, 1100)
            thumb = frame.reformat(width=width, height=round(width * frame.height / frame.width), format="rgb24")
            plane = thumb.planes[0]
            return QImage(bytes(plane), thumb.width, thumb.height, plane.line_size,
                          QImage.Format.Format_RGB888).copy()
    except (StopIteration, ValueError, OSError, av.FFmpegError):
        return QImage()


class VideoSurface(QWidget):
    clicked = Signal()

    def __init__(self, *, thumbnail=False):
        super().__init__()
        self.image = QImage()
        self.thumbnail = thumbnail
        self.play_icon = not thumbnail
        if thumbnail:
            self.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        else:
            self.setMinimumHeight(150)
            self.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Expanding)
            self.setCursor(Qt.CursorShape.PointingHandCursor)
            self.setAccessibleName("样例画面，点击播放或暂停")

    def set_image(self, image):
        self.image = image
        self.update()

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton and self.rect().contains(event.pos()):
            self.clicked.emit()

    def paintEvent(self, event):
        rect = QRectF(self.rect())
        with QPainter(self) as painter:
            painter.setRenderHints(QPainter.RenderHint.Antialiasing | QPainter.RenderHint.SmoothPixmapTransform)
            mask = QPainterPath()
            r = 7 if self.thumbnail else 12
            mask.addRoundedRect(rect, r, r)
            painter.setClipPath(mask)
            painter.fillRect(rect, QColor("#050706"))
            if not self.image.isNull():
                aspect = Qt.AspectRatioMode.KeepAspectRatioByExpanding if self.thumbnail else Qt.AspectRatioMode.KeepAspectRatio
                size = self.image.size().scaled(self.size(), aspect)
                area = QRectF(0, 0, size.width(), size.height())
                area.moveCenter(rect.center())
                painter.drawImage(area, self.image)
            if self.play_icon:
                painter.translate(rect.center())
                painter.setBrush(QColor(10, 35, 31, 180))
                painter.setPen(QPen(QColor(255, 255, 255, 215), 1.8))
                painter.drawEllipse(QPointF(0, 0), 31, 31)
                painter.setBrush(QColor("#ffffff"))
                painter.setPen(Qt.PenStyle.NoPen)
                painter.drawPolygon(QPolygonF([QPointF(-6, -12), QPointF(13, 0), QPointF(-6, 12)]))


class Waveform(QSlider):
    """Normalized PCM RMS. Tick marks are genuine inference cutoffs."""
    def __init__(self):
        super().__init__(Qt.Orientation.Horizontal)
        self.clip = None
        self.setAccessibleName("播放位置")
        self.setToolTip("拖动或点击波形定位，左右方向键微调。下方圆点标记分段推理时刻。")
        self.setCursor(Qt.CursorShape.PointingHandCursor)
        self.setFixedHeight(40)
        self.setMinimumWidth(90)
        self.setSingleStep(250)
        self.setPageStep(1000)
        self.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)

    def set_clip(self, clip):
        self.clip = clip
        self.setRange(0, clip.duration)
        self.setValue(0)
        self.update()

    def _point(self, x):
        return round(self.maximum() * max(0, min(1, (x - 4) / max(1, self.width() - 8))))

    def mousePressEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton:
            self.setSliderDown(True)
            self.setValue(self._point(event.position().x()))

    def mouseMoveEvent(self, event):
        if self.isSliderDown():
            self.setValue(self._point(event.position().x()))

    def mouseReleaseEvent(self, event):
        if event.button() == Qt.MouseButton.LeftButton and self.isSliderDown():
            self.setValue(self._point(event.position().x()))
            self.setSliderDown(False)

    def paintEvent(self, event):
        if not self.clip:
            return
        wave, total = self.clip.waveform, self.clip.duration
        width = self.width() - 8
        length = max(12, min(len(wave), width // 4))
        progress = width * self.value() / total
        with QPainter(self) as p:
            p.setRenderHint(QPainter.RenderHint.Antialiasing)
            p.translate(4, 0)
            dark, light = QColor("#207563"), QColor("#c4d6cf")
            p.setPen(Qt.PenStyle.NoPen)
            for i in range(length):
                height = 3 + .20 * max(wave[i * len(wave)//length:(i+1) * len(wave)//length])
                x = (i + .5) * width / length
                p.setBrush(dark if x <= progress else light)
                p.drawRoundedRect(QRectF(x - 1.2, 16 - height/2, 2.4, height), 1.2, 1.2)
            for ms in self.clip.times:
                p.setBrush(dark if ms <= self.value() else QColor("#99b6aa"))
                p.drawEllipse(QPointF(ms * width / total, 35), 2.2, 2.2)
            p.setPen(QPen(QColor("#123d34"), 2))
            p.drawLine(QPointF(progress, 2), QPointF(progress, 29))
            if self.hasFocus():
                p.setBrush(Qt.BrushStyle.NoBrush)
                p.setPen(QPen(QColor("#78b29d"), 1))
                p.drawRoundedRect(QRectF(-3, 1, width+6, 38), 4, 4)


class ClipPlayer(QFrame):
    moved = Signal(int)
    failed = Signal(str)
    playbackChanged = Signal(bool)

    def __init__(self):
        super().__init__()
        self.setObjectName("smallPanel")
        self.clip = None
        self.position = 0
        self.finished = False
        self._was_playing = False
        self._updating = False
        self._ready = False
        self._closing = False
        self.player = self.sink = self.audio = None
        self.canvas = VideoSurface()
        self.canvas.clicked.connect(self.toggle)
        box = QVBoxLayout(self)
        box.setContentsMargins(12, 12, 12, 12)
        box.setSpacing(10)
        box.addWidget(self.canvas, 1)
        actions = QHBoxLayout()
        actions.setSpacing(8)
        self.play = button("", "play", "primary")
        self.play.setFixedSize(42, 42)
        self.play.setObjectName("playControl")
        self.play.setAccessibleName("播放")
        self.play.setToolTip("播放或暂停（空格）")
        self.play.clicked.connect(self.toggle)
        self.slider = Waveform()
        self.slider.sliderPressed.connect(self._start_scrub)
        self.slider.valueChanged.connect(self._slider_changed)
        self.slider.sliderReleased.connect(self._end_scrub)
        self.time = label("0.0 / 0.0 s", "meta", "#365a50", bold=True)
        self.time.setMinimumWidth(71)
        self.time.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.speed = QComboBox()
        self.speed.setObjectName("demoSpeed")
        self.speed.setFixedSize(72, 36)
        self.speed.setAccessibleName("播放速度")
        self.speed.setToolTip("调整速度，方便暂停讲解")
        for value in (.5, .75, 1., 1.25, 1.5):
            self.speed.addItem(f"{value:g}×", value)
        self.speed.setCurrentIndex(2)
        self.speed.currentIndexChanged.connect(self._rate)
        self.mute = button("", "sound", "ghost")
        self.mute.setObjectName("audioControl")
        self.mute.setCheckable(True)
        self.mute.setFixedSize(34, 40)
        self.mute.setAccessibleName("静音")
        self.mute.setToolTip("静音")
        self.mute.toggled.connect(self._mute)
        for item in (self.play, self.slider, self.time, self.speed, self.mute):
            actions.addWidget(item)
        box.addLayout(actions)
        self.words_header = label("本机转写", "meta", "#42695d", bold=True)
        self.words = label("", "body", "#213d34", wrap=True)
        self.words.setMinimumHeight(46)
        self.words.setAlignment(Qt.AlignmentFlag.AlignLeft | Qt.AlignmentFlag.AlignTop)
        for item in (self.words_header, self.words):
            item.setContentsMargins(6, 0, 6, 0)
            box.addWidget(item)

    def load(self, clip, image, *, autoplay=False):
        self.release()
        self._closing = False
        self._autoplay = autoplay
        self.clip = clip
        self.canvas.set_image(image)
        self._ready = self.finished = self._was_playing = False
        self._updating = True
        self.slider.set_clip(clip)
        self._updating = False
        self._display(0)
        self.play.setEnabled(False)
        self.slider.setEnabled(False)
        self.player = player = QMediaPlayer(self)
        if not player.isAvailable():
            self.failed.emit("播放器组件没有就绪，请检查 Qt 多媒体环境。仍可查看整段结果。")
            return
        self.audio = QAudioOutput(player)
        self.audio.setMuted(self.mute.isChecked())
        player.setAudioOutput(self.audio)
        self.sink = QVideoSink(player)
        player.setVideoSink(self.sink)
        # Do not block a decoder thread on Python while the GUI is seeking
        # or stopping that same player.
        self.sink.videoFrameChanged.connect(self._frame, Qt.ConnectionType.QueuedConnection)
        player.positionChanged.connect(self._position)
        player.mediaStatusChanged.connect(self._status)
        player.playbackStateChanged.connect(self._button)
        player.errorOccurred.connect(self._error)
        player.setSource(QUrl.fromLocalFile(str(clip.path.resolve())))
        self._rate()
        self._button()

    def _rate(self):
        if self.player:
            self.player.setPlaybackRate(self.speed.currentData())

    def _mute(self, muted):
        if self.audio:
            self.audio.setMuted(muted)
        self.mute.setIcon(icon("mute" if muted else "sound"))
        self.mute.setToolTip("恢复声音" if muted else "静音")
        self.mute.setAccessibleName(self.mute.toolTip())

    @Slot(QVideoFrame)
    def _frame(self, frame):
        if not self._closing and frame.isValid() and self.sender() == self.sink:
            image = frame.toImage()
            if not image.isNull():
                self.canvas.set_image(image)

    def _status(self, status):
        if self._closing or self.sender() != self.player:
            return
        if status == QMediaPlayer.MediaStatus.EndOfMedia:
            self._complete()
        elif status in (QMediaPlayer.MediaStatus.LoadedMedia, QMediaPlayer.MediaStatus.BufferedMedia):
            self._ready = True
            self.play.setEnabled(True)
            self.slider.setEnabled(True)
            if self._autoplay:
                self._autoplay = False
                self.player.play()

    def _error(self, *_):
        if self._closing or self.sender() != self.player:
            return
        self._ready = False
        self.play.setEnabled(False)
        self.slider.setEnabled(False)
        self.failed.emit("原片无法播放，请检查本地媒体文件。仍可查看已核验的整段结果。")

    def _start_scrub(self):
        self._was_playing = self.playing
        self.pause()

    def _slider_changed(self, value):
        if self._updating:
            return
        if self.slider.isSliderDown():
            self._display(value)
        else:
            self.seek(value)

    def _end_scrub(self):
        self.seek(self.slider.value())
        if self._was_playing and not self.finished and self.player:
            self.player.play()
        self._was_playing = False

    @property
    def playing(self):
        return self.player is not None and self.player.playbackState() == QMediaPlayer.PlaybackState.PlayingState

    def _position(self, ms):
        if not self._closing and self.sender() == self.player and not self.finished and not self.slider.isSliderDown():
            self._display(min(self.clip.duration - 1, ms))

    def _display(self, ms):
        self.position = max(0, min(self.clip.duration, ms))
        self._updating = True
        self.slider.setValue(self.position)
        self._updating = False
        self.time.setText(f"{self.position/1000:.1f} / {self.clip.duration/1000:.1f} s")
        self.moved.emit(self.position)

    def _button(self, *_):
        if self._closing:
            return
        play = self.playing
        self.playbackChanged.emit(play)
        self.play.setIcon(icon("pause" if play else "replay" if self.finished else "play", "#ffffff"))
        self.play.setAccessibleName("暂停" if play else "重播" if self.finished else "播放")
        self.canvas.play_icon = not play and not self.finished
        self.canvas.update()

    def _complete(self):
        self.finished = True
        self._display(self.clip.duration)
        self._button()

    def seek(self, ms):
        if not self.player:
            return
        ms = max(0, int(ms))
        # A stopped Qt player accepts a position but sends no image to its
        # sink. Prime a paused decoder so a direct jump also seeks the picture.
        if self._ready and self.player.playbackState() == QMediaPlayer.PlaybackState.StoppedState:
            self.player.pause()
        if ms >= self.clip.duration:
            self.pause()
            if self._ready and not self.finished:
                self.player.setPosition(max(self.clip.duration - 100, 0))
            self._complete()
        elif self._ready:
            self.finished = False
            self.player.setPosition(ms)
            self._display(ms)
            self._button()

    def toggle(self):
        if not self.player or not self._ready:
            return
        if self.playing:
            self.pause()
            return
        if self.finished:
            self.seek(0)
        self.player.play()

    def pause(self):
        self._autoplay = False
        if self.playing:
            self.player.pause()

    def release(self):
        self._closing = True
        if self.player:
            self.player.stop()
            self.player.setVideoSink(None)
            self.player.setAudioOutput(None)
            self.player.deleteLater()
            self.player = self.audio = self.sink = None
