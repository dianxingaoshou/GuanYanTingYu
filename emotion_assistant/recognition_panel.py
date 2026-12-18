"""Recognition workspace. File -> result -> review is primary; optional personal
check-in is independent. Use SPACE 8/12/16/24/32 and the desktop type scale.
"""
from pathlib import Path

from PySide6.QtCore import QElapsedTimer, QSize, Qt, QTimer, Signal
from PySide6.QtWidgets import (QCheckBox, QFileDialog, QFrame, QHBoxLayout, QLabel,
                               QProgressBar, QPushButton, QScrollArea, QSizePolicy,
                               QStackedWidget, QVBoxLayout, QWidget)

from .c2 import LABELS, RULE_TEXT
from .decision_view import DecisionDialog, file_decisions
from .local_media import AUDIO_EXTENSIONS, VIDEO_EXTENSIONS
from .observation import CHANNEL_NAMES, EMOJI, TONE
from .studio_design import Lakeside, button, icon, label
from .ui_theme import COLORS

_MEDIA = AUDIO_EXTENSIONS | VIDEO_EXTENSIONS
_MUTED = COLORS["secondary_text"]
_GREEN = COLORS["primary_hover"]


def _face(tone, size):
    widget = QLabel(EMOJI[tone])
    widget.setAlignment(Qt.AlignmentFlag.AlignCenter)
    widget.setAccessibleName(TONE[tone])
    widget.setStyleSheet(f'font-family:"Segoe UI Emoji";font-size:{size}px;background:transparent;')
    return widget


def _column(widget, pad=0, spacing=12):
    body = QVBoxLayout(widget)
    body.setContentsMargins(pad, pad, pad, pad)
    body.setSpacing(spacing)
    return body


def _row(spacing=12):
    row = QHBoxLayout()
    row.setSpacing(spacing)
    return row


def _icon(name, size=20, color=_GREEN):
    widget = QLabel()
    widget.setPixmap(icon(name, color).pixmap(QSize(size, size)))
    widget.setFixedSize(size, size)
    return widget


class RecognitionPanel(QScrollArea):
    fileRequested = Signal(str, bool)
    cancelRequested = Signal()
    exportRequested = Signal()
    liveRequested = Signal()
    demoRequested = Signal()
    advancedRequested = Signal()
    regulationRequested = Signal(dict)
    feelingSelected = Signal(str)
    moodRequested = Signal()

    def __init__(self, parent=None):
        super().__init__(parent)
        self.setWidgetResizable(True)
        self.setFrameShape(QFrame.Shape.NoFrame)
        self.setHorizontalScrollBarPolicy(Qt.ScrollBarPolicy.ScrollBarAlwaysOff)
        self.setAcceptDrops(True)
        self.setObjectName("recognitionPage")
        self.data = None
        self.decision_dialog = self.trace_data = None
        self.busy = False
        self.clock = QElapsedTimer()
        self.tick = QTimer(self)
        self.tick.setInterval(500)
        self.tick.timeout.connect(self._elapsed)
        content = QWidget()
        self.setWidget(content)
        layout = _column(content, spacing=18)
        self.stack = QStackedWidget()
        self.stack.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Preferred)
        self.stack.addWidget(self._welcome())
        self.stack.addWidget(self._progress())
        self.stack.addWidget(self._result())
        layout.addWidget(self.stack, 3)
        self.demo_button = self._demo_entry()
        layout.addWidget(self.demo_button)
        self.notice = label("", "body", _MUTED, wrap=True)
        self.notice.hide()
        layout.addWidget(self.notice)
        self.start_panel = self._feelings()
        self.evidence = self._evidence()
        self.evidence.hide()
        layout.addWidget(self.start_panel, 2)
        layout.addWidget(self.evidence, 2)
        bottom = _row(8)
        bottom.addWidget(_icon("shield", 18))
        self.privacy = label("原始音视频仅用于本机分析。", "meta", _MUTED)
        bottom.addWidget(self.privacy)
        bottom.addStretch()
        self.more = button("照片、文字与更多选项", "sliders", "ghost")
        self.more.clicked.connect(self.advancedRequested)
        bottom.addWidget(self.more)
        layout.addLayout(bottom)

    def _welcome(self):
        self.hero = Lakeside()
        self.hero.setMinimumHeight(258)
        body = _column(self.hero, 24, 10)
        body.addStretch()
        intro = _row(8)
        intro.addWidget(_icon("waves", 20))
        intro.addWidget(label("情绪识别   /   本机分析", "meta", _GREEN, bold=True))
        intro.addStretch()
        body.addLayout(intro)
        self.welcome_title = label("从一段声音或画面开始", "heading", bold=True)
        body.addWidget(self.welcome_title)
        body.addWidget(label("选择或拖入 60 秒以内的音频、视频。", "body", _MUTED))
        body.addSpacing(8)
        actions = _row()
        self.choose = button(" 选择音视频", "upload", "primary")
        self.choose.setMinimumSize(154, 46)
        self.choose.clicked.connect(self.choose_file)
        live = button(" 实时观察", "camera", "plain")
        live.setMinimumSize(134, 46)
        live.clicked.connect(self.liveRequested)
        actions.addWidget(self.choose)
        actions.addWidget(live)
        actions.addStretch()
        body.addLayout(actions)
        self.transcribe = QCheckBox("同时在本机转写语音，加入文字线索")
        self.transcribe.setObjectName("c2Transcript")
        self.transcribe.setToolTip("仅授权下一次检测。导出完整检测 JSON 时包含文字，调节摘要不包含转写。")
        body.addWidget(self.transcribe, 0, Qt.AlignmentFlag.AlignLeft)
        body.addStretch()
        return self.hero

    def _demo_entry(self):
        entry = QPushButton()
        entry.setObjectName("demoEntry")
        entry.setAccessibleName("演示中心，播放 C2 实测样例")
        entry.setCursor(Qt.CursorShape.PointingHandCursor)
        entry.setMinimumHeight(96)
        row = QHBoxLayout(entry)
        row.setContentsMargins(22, 14, 22, 14)
        row.setSpacing(16)
        play = _icon("play", 22, "#ffffff")
        play.setFixedSize(48, 48)
        play.setAlignment(Qt.AlignmentFlag.AlignCenter)
        play.setObjectName("playBadge")
        row.addWidget(play)
        copy = QVBoxLayout()
        copy.setSpacing(4)
        copy.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        copy.addWidget(label("演示中心", "subheading", bold=True))
        copy.addWidget(label("回放 C2 实测样例，看声音、画面和文字如何融合，再体验调节与复测。", "meta", _MUTED, wrap=True))
        row.addLayout(copy, 1)
        faces = _face("neutral", 26)
        faces.setText("  ".join(EMOJI[t] for t in ("negative", "neutral", "positive")))
        faces.setAccessibleName("偏负向、中性、偏正向")
        row.addWidget(faces)
        go = QLabel("进入演示   →")
        go.setObjectName("demoLink")
        go.setFixedHeight(44)
        row.addWidget(go)
        for child in entry.findChildren(QLabel):
            child.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
        entry.clicked.connect(self.demoRequested)
        return entry

    def _feelings(self):
        panel = QWidget()
        body = _column(panel, spacing=12)
        title = _row(12)
        title.addWidget(label("此刻，你感觉如何？", "subheading", bold=True))
        title.addStretch()
        self.custom_mood = button(" 自己填写", "pencil", "ghost")
        self.custom_mood.setToolTip("选择表情，或写下你现在的心情，无需先做识别")
        self.custom_mood.clicked.connect(self.moodRequested)
        title.addWidget(self.custom_mood)
        body.addLayout(title)
        choices = _row(16)
        self.moods = {}
        for tone, text, hint in (("negative", "有点低落", "给自己留一点安静"),
                                 ("neutral", "比较平静", "感受此刻的节奏"),
                                 ("positive", "心情不错", "试着开始一件小事")):
            item = QPushButton()
            self.moods[tone] = item
            item.setObjectName("moodButton")
            item.setAccessibleName(text + "，直接去调节")
            item.setCursor(Qt.CursorShape.PointingHandCursor)
            item.setMinimumHeight(104)
            item.setMaximumHeight(172)
            item.setSizePolicy(QSizePolicy.Policy.Expanding, QSizePolicy.Policy.Expanding)
            row = QHBoxLayout(item)
            row.setContentsMargins(20, 16, 20, 16)
            row.setSpacing(16)
            row.addWidget(_face(tone, 40))
            copy = QVBoxLayout()
            copy.setSpacing(6)
            copy.setAlignment(Qt.AlignmentFlag.AlignVCenter)
            copy.addWidget(label(text, "body", bold=True))
            copy.addWidget(label(hint, "meta", _MUTED))
            row.addLayout(copy, 1)
            row.addWidget(_icon("arrow", 16))
            for child in item.findChildren(QLabel):
                child.setAttribute(Qt.WidgetAttribute.WA_TransparentForMouseEvents)
            item.clicked.connect(lambda checked=False, value=tone: self.feelingSelected.emit(value))
            choices.addWidget(item, 1)
        body.addLayout(choices, 1)
        return panel

    def _progress(self):
        card = Lakeside()
        body = _column(card, 32, 12)
        body.addStretch()
        body.addWidget(label("C2  ·  正在本机分析", "meta", _GREEN, bold=True))
        self.stage = label("", "subheading", bold=True, wrap=True)
        self.stage.setMaximumWidth(420)
        body.addWidget(self.stage)
        self.elapsed = label("", "body", _MUTED)
        body.addWidget(self.elapsed)
        progress = QProgressBar()
        progress.setRange(0, 0)
        progress.setMaximumWidth(300)
        progress.setTextVisible(False)
        progress.setFixedHeight(6)
        body.addWidget(progress)
        self.cancel = button("取消检测", role="plain")
        self.cancel.clicked.connect(self.cancelRequested)
        body.addWidget(self.cancel, 0, Qt.AlignmentFlag.AlignLeft)
        body.addStretch()
        return card

    def _result(self):
        card = QFrame()
        card.setObjectName("card")
        body = _column(card, 24, 16)
        top = _row()
        top.addWidget(_icon("waves"))
        top.addWidget(label("C2  ·  识别结果", "body", _GREEN, bold=True))
        self.file_info = label("", "meta", _MUTED)
        self.file_info.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Preferred)
        self.file_info.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
        top.addWidget(self.file_info, 1)
        body.addLayout(top)
        row = _row(20)
        self.face = _face("neutral", 72)
        row.addWidget(self.face)
        summary = QVBoxLayout()
        summary.setSpacing(6)
        summary.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        self.tone = label("", "stat", bold=True)
        self.explanation = label("", "body", _MUTED, wrap=True)
        summary.addWidget(self.tone)
        summary.addWidget(self.explanation)
        row.addLayout(summary, 1)
        self.bars = {}
        bar_box = QVBoxLayout()
        bar_box.setSpacing(8)
        bar_box.setAlignment(Qt.AlignmentFlag.AlignVCenter)
        for key in LABELS:
            value = label("", "meta", _MUTED)
            value.setFixedWidth(52)
            value.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            track = _row(8)
            track.addWidget(label(TONE[key], "meta", _MUTED))
            bar = QProgressBar()
            bar.setObjectName("evidenceBar")
            bar.setRange(0, 1000)
            bar.setFixedHeight(8)
            bar.setMinimumWidth(96)
            bar.setTextVisible(False)
            bar.setAccessibleName(TONE[key] + "分支分数")
            self.bars[key] = bar, value
            track.addWidget(bar, 1)
            track.addWidget(value)
            bar_box.addLayout(track)
        self.origin = label("", "meta", _MUTED)
        bar_box.addWidget(self.origin)
        row.addLayout(bar_box, 1)
        body.addLayout(row, 1)
        self.transcript = label("", "body", _MUTED, wrap=True)
        self.transcript.setTextInteractionFlags(Qt.TextInteractionFlag.TextSelectableByMouse)
        self.transcript.hide()
        body.addWidget(self.transcript)
        actions = _row()
        self.continue_button = button(" 带入调节", "leaf", "primary")
        self.continue_button.clicked.connect(self._handoff)
        actions.addWidget(self.continue_button)
        self.trace_button = button(" 决策过程", "route", "secondary")
        self.trace_button.clicked.connect(self.show_decision)
        actions.addWidget(self.trace_button)
        self.another = button("重新选择", role="plain")
        self.another.clicked.connect(self.reset)
        actions.addWidget(self.another)
        self.back_demo = button("返回演示", role="ghost")
        self.back_demo.clicked.connect(self.demoRequested)
        self.back_demo.hide()
        actions.addWidget(self.back_demo)
        actions.addStretch()
        self.export = button(" 导出检测结果", "download", "ghost")
        self.export.setToolTip("导出本次完整检测 JSON，包括获授权的转写。")
        self.export.clicked.connect(self.exportRequested)
        actions.addWidget(self.export)
        body.addLayout(actions)
        return card

    def _evidence(self):
        panel = QWidget()
        body = _column(panel)
        head = _row()
        head.addWidget(label("单通道参考", "subheading", bold=True))
        head.addStretch()
        self.rule = label("", "meta", _MUTED)
        head.addWidget(self.rule)
        head.addSpacing(4)
        body.addLayout(head)
        channels = _row(16)
        self.cues = {}
        self.cue_details = {}
        for key, symbol in (("audio", "sound"), ("visual", "video"), ("text", "text")):
            card = QFrame()
            card.setObjectName("smallPanel")
            column = _column(card, 16, 12)
            column.setAlignment(Qt.AlignmentFlag.AlignVCenter)
            title = _row(8)
            title.addWidget(_icon(symbol, 18))
            title.addWidget(label(CHANNEL_NAMES[key], "body", bold=True))
            title.addStretch()
            column.addLayout(title)
            result = _row(8)
            face = _face("neutral", 24)
            text = label("", "body", _MUTED)
            self.cues[key] = face, text
            result.addWidget(face)
            result.addWidget(text, 1)
            column.addLayout(result)
            score = label("", "meta", _MUTED, wrap=True)
            self.cue_details[key] = score
            column.addWidget(score)
            channels.addWidget(card, 1)
        body.addLayout(channels, 1)
        return panel

    def _elapsed(self):
        self.elapsed.setText(f"已用 {self.clock.elapsed() / 1000:.0f} 秒   ·   初次加载模型可能需要约一分钟")

    def choose_file(self):
        pattern = " ".join("*" + suffix for suffix in sorted(_MEDIA))
        path, _ = QFileDialog.getOpenFileName(self, "选择音频或视频", "", f"音视频 ({pattern})")
        if path:
            self.request_file(path)

    def request_file(self, path):
        if self.busy:
            return
        if Path(path).suffix.lower() not in _MEDIA:
            self.inform("请拖入一段音频或视频。照片与文字可从下方的更多选项打开。")
            return
        self.fileRequested.emit(str(path), self.transcribe.isChecked())

    def begin(self):
        self.clear_decision()
        self.data = None
        self.busy = True
        self.cancel.setEnabled(True)
        self.more.setEnabled(False)
        self.transcribe.setChecked(False)
        self.inform("")
        self.stage.setText("正在准备片段…")
        self.clock.start()
        self._elapsed()
        self.tick.start()
        self.evidence.hide()
        self.start_panel.show()
        self.stack.setCurrentIndex(1)
        self.verticalScrollBar().setValue(0)

    def reset(self):
        self.clear_decision()
        self.tick.stop()
        self.busy = False
        self.data = None
        self.transcript.clear()
        self.transcript.hide()
        self.back_demo.hide()
        self.more.setEnabled(True)
        self.transcribe.setChecked(False)
        self.stack.setCurrentIndex(0)
        self.demo_button.show()
        self.start_panel.show()
        self.evidence.hide()
        self.inform("")
        self.privacy.setText("原始音视频仅用于本机分析。")
        self.verticalScrollBar().setValue(0)

    def inform(self, message):
        self.notice.setText(message)
        self.notice.setVisible(bool(message))

    def show_result(self, summary, *, recheck=None):
        self.reset()
        packet = summary.get("regulation_observation")
        result = summary.get("foundation_clip") or {}
        if not packet:
            self.inform("　".join(result.get("reasons") or ["当前线索不足，暂缓判断。可以换一段音频或视频。"]))
            return
        self.data = packet
        try:
            self.trace_data = file_decisions(result, recheck)
        except (ValueError, KeyError, TypeError):
            self.trace_data = None
        self.trace_button.setVisible(self.trace_data is not None)
        tone = packet["combined"]
        if recheck:
            self.back_demo.show()
            self.data = {**packet, "source":"demo"}
            expected = recheck.final["label"]
            self.inform(f"「{recheck.title}」    封存实测（参考文字） {TONE[expected]}    ·    "
                        f"本机重算（自动转写） {TONE[tone]}    ·    " +
                        ("两次结论一致" if tone == expected else "输入文字不同，本次结论有变化"))
        if result.get("transcript"):
            self.transcript.setText("本机转写    " + result["transcript"])
            self.transcript.show()
        self.face.setText(EMOJI[tone])
        self.face.setAccessibleName(TONE[tone])
        self.tone.setText(TONE[tone])
        seconds = (result.get("timing") or {}).get("total_s")
        info = f"片段 {packet['end'] - packet['start']:.1f} 秒"
        if seconds is not None:
            info += f"    ·    识别用时 {seconds:.1f} 秒"
        self.file_info.setText(info)
        self.explanation.setText("不同通道的线索有分歧，请按自己的感受核对。" if packet["conflict"]
                                 else "这是片段中的表达倾向。你可以核对后再决定是否采用。")
        for key, (bar, value) in self.bars.items():
            score = result["scores"][key]
            bar.setValue(round(1000 * score))
            value.setText(f"{score:.1%}")
            bar.setStyleSheet("" if key == tone else "QProgressBar#evidenceBar::chunk {background:#9ebeb1;}")
        branch = "教师" if result["score_source"] == "T" else "分类头与教师均值"
        self.origin.setText(f"{branch}分数 · 与自评分开")
        fusion = result["fusion"]
        self.rule.setText(RULE_TEXT[fusion["rule"]])
        self.rule.setToolTip("  ·  ".join(f"{name} {TONE.get(fusion.get(field),'暂缓')}" for name, field in
                             (("Light-MER","light_label"),("分类头","head_label"),("教师","teacher_label"))))
        for key, (face, text) in self.cues.items():
            reading = packet["recognition"]["text"] if key == "text" else packet[key]
            face.setText(EMOJI.get(reading, ""))
            face.setAccessibleName(TONE[reading])
            face.setVisible(reading in EMOJI)
            message = TONE[reading]
            if key not in packet["recognition"]["modalities"]:
                message = "未开启转写" if key == "text" and (result.get("transcription") or {}).get("source") == "withheld" else "本段未参与"
            text.setText(message)
            values = (result.get("per_modality_scores") or {}).get(key)
            detail = self.cue_details[key]
            detail.setVisible(bool(values))
            if values:
                detail.setText("  ".join(f"{TONE[k]}\u00a0{values[k]:.0%}" for k in LABELS))
                detail.setToolTip("单独保留该通道时，本机 C2 教师分支输出的三类分数。该分支使用 Qwen2.5-Omni 3B 提取识别线索。")
        self.privacy.setText("带入调节时只传递识别摘要，不包含文件、转写和分数。")
        self.start_panel.hide()
        self.demo_button.hide()
        self.evidence.show()
        self.stack.setCurrentIndex(2)

    def clear_decision(self):
        if self.decision_dialog:
            self.decision_dialog.reject()
        self.trace_data = None

    def show_decision(self):
        if self.trace_data and not self.decision_dialog:
            try:
                self.decision_dialog = DecisionDialog(self.trace_data, self)
            except OSError:
                self.inform("无法打开决策页面，请检查研究界面文件。")
                return
            self.decision_dialog.finished.connect(self._decision_closed)
            self.decision_dialog.open()

    def _decision_closed(self):
        self.decision_dialog = None

    def _handoff(self):
        if self.data and not self.busy:
            self.regulationRequested.emit(dict(self.data))

    def _drag(self, active):
        self.hero.dragging = active
        self.hero.update()

    def dragEnterEvent(self, event):
        urls = event.mimeData().urls()
        if not self.busy and len(urls) == 1 and urls[0].isLocalFile() and self.stack.currentIndex() == 0:
            self._drag(True)
            event.acceptProposedAction()

    def dragMoveEvent(self, event):
        if self.hero.dragging:
            event.acceptProposedAction()

    def dragLeaveEvent(self, event):
        self._drag(False)
        event.accept()

    def dropEvent(self, event):
        self._drag(False)
        urls = event.mimeData().urls()
        if len(urls) == 1 and urls[0].isLocalFile() and self.stack.currentIndex() == 0:
            event.acceptProposedAction()
            self.request_file(urls[0].toLocalFile())
