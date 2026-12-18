"""Presentation view for the user's archived C2 measurements."""
from __future__ import annotations

from PySide6.QtCore import QSize, Qt, Signal
from PySide6.QtGui import QKeySequence, QShortcut
from PySide6.QtWidgets import (QDialog, QFrame, QGridLayout, QHBoxLayout, QLabel, QProgressBar,
                               QPushButton, QSizePolicy, QVBoxLayout, QWidget)

from .c2 import RULE_TEXT
from .decision_view import DecisionDialog, demo_decisions
from .demo_catalog import CONDITIONS, load_catalog
from .demo_player import ClipPlayer, RecordedClip, VideoSurface, poster
from .observation import CHANNEL_NAMES, EMOJI, TONE, direction
from .paths import ROOT
from .studio_design import button, icon, label

VOICE_REPLAY = ROOT / "答辩材料" / "观颜听语-DeepSeek语音实测.mp4"
_GREEN = "#185e50"
_MUTED = "#566d63"
_COLORS = {"negative": "#bc6b43", "positive": "#22816a", "neutral": "#517b9b",
           "uncertain": "#8c938b", "missing": "#a4b4ab"}


def _emoji(size):
    face = QLabel()
    face.setStyleSheet(f'font-family:"Segoe UI Emoji";font-size:{size}px;background:transparent;')
    face.setAlignment(Qt.AlignmentFlag.AlignCenter)
    face.setFixedSize(size + 10, size + 12)
    return face


def _symbol(name, size=20):
    item = QLabel()
    item.setPixmap(icon(name).pixmap(QSize(size, size)))
    item.setFixedSize(size, size)
    return item


def _transparent_children(control):
    for child in control.findChildren(QWidget):
        child.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)


class ChannelRow(QWidget):
    def __init__(self, key, symbol):
        super().__init__()
        self.key = key
        line = QHBoxLayout(self)
        line.setContentsMargins(0, 0, 0, 0)
        line.setSpacing(8)
        line.addWidget(_symbol(symbol, 18))
        line.addWidget(label(CHANNEL_NAMES[key], "body", bold=True))
        line.addSpacing(4)
        self.face = _emoji(25)
        self.tone = label("等待中", "body", _MUTED)
        self.tone.setMinimumWidth(66)
        line.addWidget(self.face)
        line.addWidget(self.tone)
        self.meter = QProgressBar()
        self.meter.setRange(0, 1000)
        self.meter.setTextVisible(False)
        self.meter.setFixedHeight(8)
        self.meter.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
        self.meter.setMinimumWidth(46)
        line.addWidget(self.meter, 1)
        self.score = label("—", "body", _MUTED)
        self.score.setFixedWidth(58)
        self.score.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        line.addWidget(self.score)

    def display(self, step):
        scores = step["per_modality_scores"].get(self.key) if step else None
        tone = direction(scores)
        self.face.setText(EMOJI.get(tone, ""))
        self.face.setAccessibleName(TONE[tone])
        self.tone.setText(TONE[tone] if step else "等待中")
        value = max(scores.values()) if scores else 0.
        self.score.setText(f"{value:.1%}" if scores else "—")
        self.meter.setValue(round(value * 1000))
        self.meter.setStyleSheet("QProgressBar::chunk {border-radius:4px;background:" + _COLORS[tone] + ";}")
        help_text = "    ".join(f"{TONE[k]} {v:.1%}" for k, v in (scores or {}).items())
        if tone == "uncertain":
            help_text += "\n前两类得分相差不足 10 个百分点，暂缓判断。"
        self.setToolTip(help_text)
        self.setAccessibleName(f"{CHANNEL_NAMES[self.key]}，{self.tone.text()}，{self.score.text()}")


class VoiceReplay(QDialog):
    """Play the recorded conversation without opening the microphone or the gateway."""

    def __init__(self, parent):
        super().__init__(parent)
        self.setWindowTitle("语音实测  ·  和小观聊聊")
        self.setWindowFlag(Qt.WindowType.WindowMaximizeButtonHint)
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
        body = QVBoxLayout(self)
        body.setContentsMargins(16, 12, 16, 16)
        body.setSpacing(10)
        top = QHBoxLayout()
        top.setSpacing(16)
        top.addWidget(label("语音实测", "heading", _GREEN, bold=True))
        top.addWidget(label("合成发言  ·  C2 识别  ·  DeepSeek 回复  ·  小观朗读", "meta", _MUTED))
        top.addStretch()
        close = button(" 返回演示", "back", "plain")
        close.clicked.connect(self.reject)
        top.addWidget(close)
        body.addLayout(top)
        self.transport = transport = ClipPlayer()
        transport.words_header.hide()
        transport.words.hide()
        transport.slider.setToolTip("拖动或点击波形定位，左右方向键微调。")
        transport.canvas.setAccessibleName("语音实测短片，点击播放或暂停")
        transport.mute.setChecked(parent.transport.mute.isChecked())
        transport.failed.connect(self._failed)
        body.addWidget(transport, 1)
        for action in self.findChildren(QPushButton):
            action.setAutoDefault(False)
        QShortcut(QKeySequence("Space"), self).activated.connect(transport.toggle)
        self.finished.connect(transport.release)
        area = self.screen().availableGeometry()
        width = min(1344, area.width() - 100, round((area.height() - 220) * 16 / 9))
        self.resize(width + 58, round(width * 9 / 16) + 156)

    def _failed(self):
        self.transport.words.setText("无法播放语音实测，请检查答辩材料中的语音实测短片和本机播放器。")
        self.transport.words.show()


class DemoCenter(QWidget):
    regulationRequested = Signal(dict)
    recheckRequested = Signal(object)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.clips = []
        self.errors = []
        self.clip = self.current_step = self.dialog = None
        self.voice_dialog = self.decision_dialog = None
        self._posters = {}
        self._index = -1
        self._loaded = False
        self._compact = False
        self.selectors = {}
        self.layout_box = QVBoxLayout(self)
        self.layout_box.setContentsMargins(0, 0, 0, 0)
        self.layout_box.setSpacing(14)
        self.chooser = QHBoxLayout()
        self.chooser.setSpacing(12)
        self.layout_box.addLayout(self.chooser)
        self.transport = ClipPlayer()
        self.transport.moved.connect(self._update)
        self.transport.playbackChanged.connect(self._playback_changed)
        self.transport.failed.connect(self._warn)
        self.scene = QWidget()
        scene = QHBoxLayout(self.scene)
        scene.setContentsMargins(0, 0, 0, 0)
        scene.setSpacing(16)
        scene.addWidget(self.transport, 7)
        scene.addWidget(self._readings(), 5)
        self.layout_box.addWidget(self.scene, 1)
        foot = QHBoxLayout()
        foot.setSpacing(8)
        foot.addWidget(_symbol("shield", 17))
        self.origin = label("", "meta", _MUTED, wrap=True)
        foot.addWidget(self.origin, 1)
        self.recheck = button(" 本机重算", "waves", "ghost")
        self.recheck.setToolTip("用本机语音转写重新运行 C2，和参考文字下的封存结论分开显示。初次加载模型约需一分钟。")
        self.recheck.clicked.connect(self._recheck)
        foot.addWidget(self.recheck)
        self.trace_button = button(" 决策过程", "route", "secondary")
        self.trace_button.setToolTip("暂停并查看 C2 的判断依据，可切换时间点和输入条件。未播放时查看整段。")
        self.trace_button.clicked.connect(self.show_decision)
        foot.addWidget(self.trace_button)
        self.compare = button(" 实测对照", "compare", "plain")
        self.compare.clicked.connect(self.show_comparisons)
        foot.addWidget(self.compare)
        self.layout_box.addLayout(foot)
        self.warning = label("", "body", "#864828", wrap=True)
        self.warning.hide()
        self.layout_box.addWidget(self.warning)
        self._shortcuts = []
        for key, callback in (("Space", self.transport.toggle), ("Left", lambda: self.advance(-1)),
                              ("Right", lambda: self.advance(1))):
            shortcut = QShortcut(QKeySequence(key), self)
            shortcut.setContext(Qt.ShortcutContext.WidgetWithChildrenShortcut)
            shortcut.activated.connect(callback)
            self._shortcuts.append(shortcut)

    def _readings(self):
        card = QFrame()
        card.setObjectName("smallPanel")
        self.readings = box = QVBoxLayout(card)
        box.setContentsMargins(18, 16, 18, 16)
        box.setSpacing(10)
        head = QHBoxLayout()
        head.addWidget(label("情绪线索", "subheading", bold=True))
        head.addStretch()
        self.phase = QLabel("等待播放")
        self.phase.setObjectName("demoMeta")
        head.addWidget(self.phase)
        box.addLayout(head)
        self.rows = {}
        for key, symbol in (("audio", "waves"), ("visual", "camera"), ("text", "text")):
            self.rows[key] = ChannelRow(key, symbol)
            box.addWidget(self.rows[key], 1)
        note = label("条形图为各通道单独推理的最高类别分数", "meta", _MUTED)
        box.addWidget(note)
        self.fusion_box = QFrame()
        self.fusion_box.setObjectName("fusionBox")
        result = QHBoxLayout(self.fusion_box)
        result.setContentsMargins(14, 12, 14, 12)
        result.setSpacing(12)
        self.face = _emoji(46)
        result.addWidget(self.face)
        details = QVBoxLayout()
        details.setSpacing(4)
        details.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        self.fusion_label = label("", "meta", _GREEN, bold=True)
        self.outcome = label("", "heading", _GREEN, bold=True)
        self.reason = label("", "meta", "#426357", wrap=True)
        self.support = label("", "meta", _GREEN)
        self.support.setToolTip("显示被采用分支在该类别上的原始分数，不代表校准后的 C2 置信度或困扰程度。")
        heading = QHBoxLayout()
        heading.addWidget(self.fusion_label)
        heading.addStretch()
        heading.addWidget(self.support)
        details.addLayout(heading)
        details.addWidget(self.outcome)
        details.addWidget(self.reason)
        result.addLayout(details, 1)
        box.addWidget(self.fusion_box, 2)
        self.stops = QHBoxLayout()
        self.stops.setSpacing(5)
        box.addLayout(self.stops)
        self.cta = button(" 查看整段结果", "arrow", "secondary")
        self.cta.clicked.connect(self._continue)
        self.cta.setMinimumHeight(44)
        box.addWidget(self.cta)
        return card

    def showEvent(self, event):
        super().showEvent(event)
        if not self._loaded:
            self._loaded = True
            self.clips, self.errors = load_catalog()
            if self.clips:
                self.select(0)
            else:
                self.scene.hide()
                self.recheck.hide()
                self.compare.hide()
                self.trace_button.hide()
                self.origin.setText("缺少已核验的演示数据。请恢复项目内的 data/demo 原片及对应的结果文件。")
                self._warn("没有可播放的实测样例。你仍可以在首页选择自己的音视频进行识别。")

    def hideEvent(self, event):
        self.pause()
        super().hideEvent(event)

    def resizeEvent(self, event):
        super().resizeEvent(event)
        compact = self.height() < 565
        if compact == self._compact:
            return
        self._compact = compact
        self.layout_box.setSpacing(8 if compact else 14)
        self.readings.setSpacing(4 if compact else 10)
        self.readings.setContentsMargins(*((14, 9, 14, 9) if compact else (18, 16, 18, 16)))
        self.fusion_box.layout().setContentsMargins(*((10, 6, 10, 6) if compact else (14, 12, 14, 12)))
        self.fusion_box.layout().setSpacing(8 if compact else 12)
        for row in self.rows.values():
            row.face.setFixedHeight(31 if compact else 37)
        for control in self.selectors.values():
            self._size_choice(control)

    def _size_choice(self, control):
        control.setFixedHeight(60 if self._compact else 76)
        inset = 3 if self._compact else 10
        control.layout().setContentsMargins(12, inset, 12, inset)

    def _warn(self, message):
        self.warning.setText(message)
        self.warning.setVisible(bool(message))

    @staticmethod
    def _clear(row):
        while row.count():
            item = row.takeAt(0).widget()
            item.hide()
            item.deleteLater()

    def _poster(self, clip):
        if clip.path not in self._posters:
            self._posters[clip.path] = poster(clip.path)
        return self._posters[clip.path]

    def _choices(self, group):
        self._clear(self.chooser)
        self.selectors = {}
        for index in range(group, min(group + 3, len(self.clips))):
            clip = self.clips[index]
            control = QPushButton()
            control.setObjectName("clipButton")
            control.setCursor(Qt.CursorShape.PointingHandCursor)
            control.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Fixed)
            control.setCheckable(True)
            control.setAccessibleName(f"切换到{clip.title}，{clip.duration/1000:.1f}秒")
            control.setToolTip(f"{clip.corpus}   ·   {clip.path.stem}")
            line = QHBoxLayout(control)
            self._size_choice(control)
            line.setSpacing(12)
            cover = VideoSurface(thumbnail=True)
            cover.set_image(self._poster(clip))
            cover.setFixedSize(78, 50)
            line.addWidget(cover)
            copy = QVBoxLayout()
            copy.setSpacing(4)
            copy.setAlignment(Qt.AlignmentFlag.AlignVCenter)
            copy.addWidget(label(clip.title, "body", bold=True))
            copy.addWidget(label(f"样例 {index+1:02}   ·   {clip.duration/1000:.1f} 秒", "meta", _MUTED))
            line.addLayout(copy, 1)
            _transparent_children(control)
            control.clicked.connect(lambda _, n=index: self.select(n))
            self.chooser.addWidget(control, 1)
            self.selectors[index] = control
        if len(self.clips) > 3:
            self.more = button("换一组", role="plain")
            self.more.clicked.connect(lambda: self.select(group+3 if group+3 < len(self.clips) else 0))
            self.chooser.addWidget(self.more)

    def select(self, index):
        if not 0 <= index < len(self.clips):
            return
        if index // 3 != self._index // 3:
            self._choices(index // 3 * 3)
        for i, item in self.selectors.items():
            item.setChecked(index == i)
        if self._index == index:
            return
        self._index = index
        self.clip = clip = self.clips[index]
        self._warn(f"未通过核验，已跳过「{'、'.join(self.errors)}」。" if self.errors else "")
        self.origin.setText(f"{clip.corpus}    ·    {clip.path.stem}     |     分段为本机预先推理，整段为 C2 封存实测")
        self._clear(self.stops)
        self.markers = []
        for ms in clip.times:
            item = QPushButton("整段" if ms == clip.duration else f"{ms/1000:g}s")
            item.setObjectName("clipStep")
            item.setCheckable(True)
            item.setFixedHeight(28)
            item.setCursor(Qt.CursorShape.PointingHandCursor)
            item.setToolTip(f"暂停在 {ms/1000:g} 秒，查看该时刻的累计推理")
            item.clicked.connect(lambda _, stamp=ms: self.go(stamp))
            self.stops.addWidget(item, 1)
            self.markers.append(item)
        self.current_step = object()
        self.transport.load(clip, self._poster(clip))

    def go(self, ms):
        self.pause()
        self.transport.seek(ms)

    def advance(self, offset):
        if self.clip:
            times = (0, *self.clip.times)
            pos = self.transport.position
            self.go(next((t for t in (times if offset > 0 else reversed(times)) if (t - pos)*offset > 0), pos))

    def _update(self, ms):
        if not self.clip:
            return
        step = self.clip.at(ms)
        if self.current_step is step:
            if step:
                self.markers[self.clip.times.index(step["at_ms"])].setChecked(True)
            return
        self.current_step = step
        last = step is self.clip.final
        count = len(self.clip.times)
        at = step["at_ms"] if step else 0
        for item, t in zip(self.markers, self.clip.times):
            item.setChecked(t == at)
        for row in self.rows.values():
            row.display(step)
        if step:
            self.phase.setText("整段实测" if last else f"分段复算  {self.clip.times.index(at)+1} / {count}")
            self.transport.words_header.setText("实测参考文本" if last else f"本机转写    ·    前 {at/1000:g} 秒")
            self.transport.words.setText(step["transcript"] or "暂未识别出文字")
            self.fusion_label.setText("C2  ·  整段融合" if last else f"C2  ·  前 {at/1000:g} 秒")
            tone = step["label"]
            self.face.setText(EMOJI[tone])
            self.face.setAccessibleName(TONE[tone])
            self.outcome.setText(TONE[tone])
            branch = "H、T 均值" if step["score_source"] == "HT" else "教师分数"
            self.support.setText(f"{branch} {step['scores'][tone]:.1%}")
            teacher = step["fusion"]["teacher_label"]
            if last and teacher != tone:
                self.reason.setText(f"教师初判{TONE[teacher]}，复核后{TONE[tone]}")
            elif last:
                self.reason.setText(RULE_TEXT[step["fusion"]["rule"]])
            else:
                self.reason.setText("片段累计判断，结论以整段为准")
        else:
            self._playback_changed(self.transport.playing)
            self.transport.words_header.setText("语音转写")
            self.transport.words.setText("点击画面或按空格播放，文字将随进度更新。")
            self.fusion_label.setText("C2  ·  融合结果")
            self.support.setText("")
            self.face.setText("")
            self.face.setPixmap(icon("waves").pixmap(38, 38))
            self.face.setAccessibleName("等待输入")
            self.outcome.setText("等待第一段")
            self.reason.setText(f"播放至 {self.clip.times[0]/1000:g} 秒，显示首次判断")
        self.cta.setObjectName("primary" if last else "secondary")
        self.cta.setText(" 一键调节与复测" if last else " 查看整段结果")
        self.cta.setIcon(icon("leaf", "#ffffff") if last else icon("arrow"))
        self.cta.style().unpolish(self.cta)
        self.cta.style().polish(self.cta)

    def _playback_changed(self, playing):
        if self.current_step is None:
            self.phase.setText("等待首段" if playing else "等待播放")

    def _continue(self):
        if self.current_step is self.clip.final:
            self.pause()
            self.regulationRequested.emit(self.clip.packet)
        else:
            self.go(self.clip.duration)

    def _recheck(self):
        self.pause()
        self.recheckRequested.emit(self.clip)

    def show_comparisons(self):
        self.pause()
        self.dialog = comparison_dialog(self.clip, self)
        self.dialog.open()

    def show_decision(self):
        if not self.clip or self.decision_dialog is not None:
            return
        self.pause()
        try:
            payload = demo_decisions(self.clip, self.current_step)
            self.decision_dialog = DecisionDialog(payload, self)
        except (OSError, ValueError, KeyError, TypeError):
            self._warn("无法核验这一步的决策数据，请恢复样例与研究界面文件。")
            return
        self.decision_dialog.finished.connect(self._decision_closed)
        self.decision_dialog.open()

    def _decision_closed(self):
        self.decision_dialog = None
        if self.isVisible():
            self.setFocus(Qt.FocusReason.OtherFocusReason)

    def show_voice_replay(self):
        if self.voice_dialog:
            self.voice_dialog.activateWindow()
            return
        self.pause()
        try:
            clip = RecordedClip.read(VOICE_REPLAY)
        except (OSError, ValueError):
            self._warn("语音实测短片无法读取，请检查答辩材料中的文件。其他样例仍可播放。")
            return
        self.voice_dialog = dialog = VoiceReplay(self)
        dialog.finished.connect(self._voice_closed)
        dialog.open()
        dialog.transport.load(clip, poster(clip.path), autoplay=True)

    def _voice_closed(self):
        self.voice_dialog = None
        if self.isVisible():
            self.setFocus(Qt.FocusReason.OtherFocusReason)

    def pause(self):
        self.transport.pause()
        if self.decision_dialog:
            self.decision_dialog.reject()
        if self.voice_dialog:
            self.voice_dialog.reject()

    def shutdown(self):
        self.pause()
        self.transport.release()


def comparison_dialog(clip, parent):
    dialog = QDialog(parent)
    dialog.setWindowTitle("C2 实测对照")
    dialog.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
    dialog.setMinimumWidth(720)
    body = QVBoxLayout(dialog)
    body.setContentsMargins(24, 22, 24, 22)
    body.setSpacing(14)
    body.addWidget(label(f"{clip.title}    /    C2 实测对照", "heading", bold=True))
    body.addWidget(label(f"{clip.corpus}    ·    {clip.path.stem}    ·    {clip.duration/1000:g} 秒", "body", _MUTED))
    card = QFrame()
    card.setObjectName("smallPanel")
    grid = QGridLayout(card)
    grid.setContentsMargins(18, 18, 18, 18)
    grid.setHorizontalSpacing(18)
    grid.setVerticalSpacing(14)
    for column, title in enumerate(("输入", "L", "H", "T", "C2 融合", "复核规则")):
        grid.addWidget(label(title, "meta", _MUTED, bold=True), 0, column)
    for row, (condition, name) in enumerate(CONDITIONS.items(), 1):
        result = clip.comparisons[condition]
        fusion = result["fusion"]
        grid.addWidget(label(name, "body", bold=row == 1), row, 0)
        for col, key in enumerate(("light_label", "head_label", "teacher_label"), 1):
            grid.addWidget(label(TONE.get(fusion[key], "暂缓"), "body", _MUTED), row, col)
        tone = result["label"] or "uncertain"
        cell = QHBoxLayout()
        face = _emoji(21)
        face.setText(EMOJI[tone])
        cell.addWidget(face)
        cell.addWidget(label(TONE[tone], "body", _GREEN, bold=True))
        grid.addLayout(cell, row, 4)
        grid.addWidget(label(RULE_TEXT[fusion["rule"]], "meta", _GREEN), row, 5)
    body.addWidget(card)
    for note in (
        "L 是 Light-MER，H 是冻结分类头，T 是教师模型。只有 L、H 以及 H 和 T 的平均分都指向同一类别，C2 才考虑修改教师初判。融合卡显示采用分支的分数。",
        "声音、画面、文字的条形图来自教师模型分别只用一个通道时的结果。前两类相差不足 10 个百分点时显示暂缓判断。各通道不直接投票。",
        "回放节点使用从开头到该时刻的音视频和本机转写预先推理。整段使用原实验的参考文字与封存分数，原片和四组 C2 结果均已核验。",
    ):
        body.addWidget(label(note, "body", _MUTED, wrap=True))
    foot = QHBoxLayout()
    checksum = label(f"原片 SHA-256    {clip.sha256[:24]}…", "meta", _MUTED)
    checksum.setToolTip(clip.sha256)
    foot.addWidget(checksum)
    foot.addStretch()
    back = button("返回演示", role="primary")
    back.clicked.connect(dialog.accept)
    foot.addWidget(back)
    body.addLayout(foot)
    return dialog
