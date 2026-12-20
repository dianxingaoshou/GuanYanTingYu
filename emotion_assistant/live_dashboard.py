"""Presentation-only widgets for the real-time observation tab.

§2.1 / §2.8: the result going into regulation is primary. Short-window
measurements and model diagnostics are separate, secondary views (§3.6).
Use the same forest palette, typography, art and controls as the home page.
"""
from PySide6.QtCore import Qt, QRectF
from PySide6.QtGui import QColor, QLinearGradient, QPainter
from PySide6.QtWidgets import (
    QFrame, QHBoxLayout, QLabel, QProgressBar, QSizePolicy, QVBoxLayout, QWidget,
)

from .observation import CHANNEL_NAMES, EMOJI, TONE
from .studio_design import Lakeside, button, icon, label
from .ui_theme import COLORS, RADIUS, SPACE, TYPE
from .ui_widgets import _distribution


_INK = COLORS["primary_hover"]
_MUTED = COLORS["secondary_text"]
_CHANNELS = (("audio", "waves"), ("visual", "camera"), ("text", "text"))


def _symbol(name, size=20, *, tile=False):
    item = QLabel()
    item.setPixmap(icon(name).pixmap(size, size))
    item.setAlignment(Qt.AlignmentFlag.AlignCenter)
    if tile:
        item.setFixedSize(40, 40)
        item.setStyleSheet(f"background:{COLORS['tinted_surface']}; border-radius:{RADIUS['card']}px;")
    return item


def _emoji(size):
    # A separate font run keeps supplementary-plane emoji out of YaHei text.
    item = QLabel()
    item.setAlignment(Qt.AlignmentFlag.AlignCenter)
    item.setFixedSize(size + 8, size + 12)
    item.setStyleSheet(f'font-family:"Segoe UI Emoji"; font-size:{size}px;')
    return item


def _rule(vertical=False):
    line = QFrame()
    line.setStyleSheet(f"background:{COLORS['border']};")
    if vertical:
        line.setFixedSize(1, 64)
    else:
        line.setFixedHeight(1)
    return line


class _GuideScene(Lakeside):
    """Keep the instructions legible over the home page artwork at any crop."""

    def paintEvent(self, event):
        super().paintEvent(event)
        with QPainter(self) as painter:
            painter.setRenderHint(QPainter.RenderHint.Antialiasing)
            shade = QLinearGradient(0, 0, max(450, self.width() * .65), max(310, self.height() * .78))
            shade.setColorAt(0, QColor("#EAF4ED"))
            shade.setColorAt(.55, QColor(234, 244, 237, 235))
            shade.setColorAt(.82, QColor(234, 244, 237, 70))
            shade.setColorAt(1, QColor(234, 244, 237, 0))
            painter.setPen(Qt.PenStyle.NoPen)
            painter.setBrush(shade)
            painter.drawRoundedRect(QRectF(self.rect()), 16, 16)


class SetupGuide(QWidget):
    """§8.4: give the user an actionable next step before there is any data."""

    def __init__(self):
        super().__init__()
        row = QHBoxLayout(self)
        row.setContentsMargins(0, 0, 0, 0)
        row.setSpacing(SPACE["lg"])
        hero = _GuideScene()
        body = QVBoxLayout(hero)
        body.setContentsMargins(*([SPACE["xl"]] * 4))
        body.setSpacing(SPACE["md"])
        body.addStretch()
        steps = QHBoxLayout()
        steps.setSpacing(SPACE["sm"])
        self.steps = []
        for index, text in enumerate(("选择输入", "确认授权", "开始观察")):
            if index:
                line = _rule()
                line.setFixedWidth(24)
                line.setStyleSheet("background:#91B7A6;")
                steps.addWidget(line)
            marker = QLabel()
            marker.setFixedSize(24, 24)
            marker.setAlignment(Qt.AlignmentFlag.AlignCenter)
            caption = label(text, "meta", _INK, bold=True)
            steps.addWidget(marker)
            steps.addWidget(caption)
            self.steps.append(marker)
        steps.addStretch()
        body.addLayout(steps)
        body.addSpacing(SPACE["sm"])
        self.title = label("", "heading", bold=True, wrap=True)
        self.note = label("", "body", _MUTED, wrap=True)
        self.note.setMaximumWidth(350)
        body.addWidget(self.title)
        body.addWidget(self.note)
        body.addSpacing(SPACE["sm"])
        shortcuts = QHBoxLayout()
        shortcuts.setSpacing(SPACE["sm"])
        self.demo = button(" 看实测样例", "video", "plain")
        self.simulate = button(" 模拟回放", "replay", "plain")
        self.simulate.setToolTip("切换到模拟回放，确认后才会开始。模拟数据不会使用真实设备。")
        shortcuts.addWidget(self.demo)
        shortcuts.addWidget(self.simulate)
        shortcuts.addStretch()
        body.addLayout(shortcuts)
        body.addStretch(2)
        row.addWidget(hero, 7)

        plan = QFrame()
        plan.setObjectName("card")
        panel = QVBoxLayout(plan)
        panel.setContentsMargins(*([SPACE["lg"]] * 4))
        panel.setSpacing(SPACE["sm"])
        panel.addWidget(label("本次观察内容", "subheading", bold=True))
        self.inputs = {}
        for key, name, caption in (("visual", "camera", "画面表情"), ("audio", "waves", "声音语气"),
                                   ("text", "text", "发言文字"), ("c2", "route", "C2 逐句识别")):
            if key == "c2":
                panel.addWidget(_rule())
            line = QHBoxLayout()
            line.setSpacing(SPACE["sm"])
            line.addWidget(_symbol(name, tile=True))
            line.addWidget(label(caption, bold=True))
            state = label("", "meta", _MUTED, wrap=True)
            state.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            line.addWidget(state, 1)
            self.inputs[key] = state
            panel.addLayout(line, 1)
        row.addWidget(plan, 4)

    def update_plan(self, *, simulation, camera, mic, consent, transcript, c2, checked, named):
        has_input = simulation or camera or mic
        step = 0 if not has_input or not named else 1 if not consent else 2
        for index, marker in enumerate(self.steps):
            active = index == step
            marker.setText("✓" if index < step else str(index + 1))
            bg, fg = (COLORS["primary"], "white") if active else ("#FFFFFF", _INK)
            marker.setStyleSheet(f"color:{fg}; background:{bg}; border-radius:12px; "
                                 f"font-size:{TYPE['meta']}px; font-weight:600;")
        if not named:
            title, note = "填写个人档案名称", "用一个昵称就可以区分不同人的本地记录。"
        elif not checked and not simulation:
            title, note = "正在查找设备", "也可以先看看实测样例中的情绪变化。"
        elif not has_input:
            title, note = "先选一个输入设备", "没有设备时，也可以用模拟数据体验。"
        elif not consent:
            title = "还差一步，确认本次授权"
            note = "勾选同意后，就能开始模拟回放。" if simulation else "请勾选同意本次本地采集与记录。"
        elif simulation:
            title, note = "可以开始模拟回放了", "用预设数据体验观察和调节，不会启动设备。"
        else:
            title, note = "准备好了，按你的节奏开始", (
                "开始会话后，说完一句话就能查看 C2 结果。" if c2 else
                "开始会话后，自然地说几句话。" if mic else "开始会话后，面向摄像头，保持自然。")
        self.title.setText(title)
        self.note.setText(note)
        self.simulate.setVisible(not simulation)
        self.inputs["visual"].setText("模拟输入" if simulation else "已选摄像头" if camera else "未启用摄像头")
        self.inputs["audio"].setText("模拟输入" if simulation else "已选麦克风" if mic else "未启用麦克风")
        self.inputs["text"].setText("不使用转写" if simulation else "需启用麦克风" if not mic else
                                    "已选本地转写" if transcript else "未授权转写")
        self.inputs["c2"].setText("仅限真实采集" if simulation else "需麦克风和转写" if not mic or not transcript
                                  else "每句结束后识别" if c2 else "可选，尚未勾选")


class LiveSummary(QFrame):
    """The displayed direction and the handoff use the very same packet."""

    def __init__(self):
        super().__init__()
        self.setObjectName("liveSummary")
        self.setStyleSheet(
            "QFrame#liveSummary {background:qlineargradient(x1:0,y1:0,x2:1,y2:0,"
            "stop:0 #e2f1e9,stop:0.6 #f0f7f3,stop:1 #ffffff);"
            "border:1px solid #d3e6dc;border-radius:12px;}")
        row = QHBoxLayout(self)
        row.setContentsMargins(SPACE["xl"], SPACE["lg"], SPACE["xl"], SPACE["lg"])
        row.setSpacing(SPACE["lg"])
        self.face = _emoji(48)
        self.face.setFixedSize(80, 80)
        self.face.setStyleSheet(self.face.styleSheet() + "background:#ffffff; border-radius:40px;")
        row.addWidget(self.face)
        copy = QVBoxLayout()
        copy.setSpacing(SPACE["xs"])
        self.source = label("", "meta", _INK, bold=True)
        self.title = label("", "heading", bold=True)
        self.note = label("", "meta", _MUTED, wrap=True)
        self.note.setMinimumWidth(122)
        copy.addStretch()
        copy.addWidget(self.source)
        copy.addWidget(self.title)
        copy.addWidget(self.note)
        copy.addStretch()
        row.addLayout(copy, 5)
        self.channel_states = {}
        self.channel_faces = {}
        cues = QHBoxLayout()
        cues.setSpacing(SPACE["xs"])
        for key, symbol in _CHANNELS:
            cue = QVBoxLayout()
            cue.setSpacing(SPACE["sm"])
            name = QHBoxLayout()
            name.setSpacing(SPACE["xs"])
            name.addStretch()
            name.addWidget(_symbol(symbol, 18))
            name.addWidget(label(CHANNEL_NAMES[key], "meta", _MUTED, bold=True))
            name.addStretch()
            cue.addStretch()
            cue.addLayout(name)
            reading = QHBoxLayout()
            reading.setSpacing(SPACE["xs"])
            reading.addStretch()
            face = _emoji(TYPE["body"])
            face.setFixedSize(20, 24)
            face.hide()
            reading.addWidget(face)
            self.channel_faces[key] = face
            text = label("", "body", _MUTED)
            text.setMinimumHeight(24)
            text.setAlignment(Qt.AlignmentFlag.AlignCenter)
            reading.addWidget(text)
            reading.addStretch()
            cue.addLayout(reading)
            cue.addStretch()
            cues.addLayout(cue, 1)
            self.channel_states[key] = text
        row.addLayout(cues, 5)
        row.addWidget(_rule(vertical=True))
        actions = QVBoxLayout()
        actions.setSpacing(SPACE["xs"])
        self.regulate = button(" 进入调节与复测", "leaf", "primary")
        self.correct = button(" 反馈当前感受", "pencil", "ghost")
        self.correct.setToolTip("反馈当前感受、提示时机，或确认自己的日常参考。")
        actions.addWidget(self.regulate)
        actions.addWidget(self.correct)
        row.addLayout(actions)
        self.history = button(" 查看历史记录", "history", "plain")
        row.addWidget(self.history)
        self.history.hide()

    def show_result(self, packet, *, state, c2, c2_state, trial, conflict, reason, has_window, channels, wait_seconds):
        running = state == "running"
        tone = packet.get("combined") if packet else None
        if state == "paused":
            source, title, note = "观察已暂停", "休息一下", "继续采集后会更新线索。也可以直接按自己的感受调节。"
        elif state in ("stopped", "stopping", "stop_failed"):
            source = "本次观察"
            title, note = {
                "stopped": ("会话已结束", "下方保留本次趋势。可在历史记录里回顾或导出。"),
                "stopping": ("正在结束", "正在停止采集并保存记录。"),
                "stop_failed": ("结束未完成", "请再次点击「结束会话」。"),
            }[state]
        elif packet:
            start, end = packet["start"], packet["end"]
            source = ("C2 · 整句识别" if c2 else "短时声画") + f"   {start:.1f}–{end:.1f} 秒"
            title = TONE[tone]
            if packet.get("conflict"):
                note = ("各路线索有分歧。调节将带入这句 C2 结果，感受由你确认。" if c2
                        else "画面和声音有分歧，调节时请以自己的感受为准。")
            elif tone == "uncertain":
                note = "各类线索比较接近，调节时可以自己填写感受。"
            elif c2:
                note = "调节将带入这句发言的识别结果。"
            else:
                note = "调节将带入本段观察结果。"
        elif c2:
            source = "C2 · 逐句识别"
            if wait_seconds is not None:
                source += f"   已等待 {wait_seconds} 秒"
            title = {None: "等待发言", "queued": "等待识别", "running": "正在识别",
                     "skipped": "本句已跳过", "cancelled": "识别已取消", "unmatched": "仅有转写"}.get(c2_state, "暂无结论")
            note = {
                None: "自然说一句话，结束后会在本机识别。",
                "running": "首次识别需要加载本地模型。现在调节可先自述感受。",
                "queued": "正在等待前一句处理完成。现在调节可先自述感受。",
                "unmatched": "本句还没有匹配的 C2 结果。可以再说一句短话。",
            }.get(c2_state, "本句暂无结果。现在进入调节可自行填写感受。")
        else:
            source = "短时声画"
            title = "线索有分歧" if conflict else "暂缓判断" if has_window else "等待输入"
            note = ("画面和声音方向不同，请以自己的感受为准。" if conflict else
                    reason if has_window else "收到有效线索后，这里会显示情绪方向。")
        if trial and running:
            note = "当前为对照实验，将按本场安排进入实验调节。"
        self.source.setText(source)
        self.title.setText(title)
        self.note.setText(note)
        self.face.clear()
        if tone in EMOJI:
            self.face.setText(EMOJI[tone])
        else:
            symbol = {"paused": "pause", "stopped": "history"}.get(state, "route" if c2 else "waves")
            self.face.setPixmap(icon(symbol).pixmap(36, 36))
        self.face.setAccessibleName(title)
        self.regulate.setVisible(state in ("running", "paused"))
        self.correct.setVisible(running)
        self.history.setVisible(state == "stopped")
        self.regulate.setText(" 进入实验调节" if trial else " 进入调节与复测")
        self.regulate.setToolTip(note)
        if packet:
            channels = {**packet, "text": (packet.get("recognition") or {}).get("text")}
        elif c2 or not running:
            channels = {}
        for key, item in self.channel_states.items():
            value = channels.get(key)
            used = value in EMOJI
            if used:
                caption = TONE[value]
            elif packet and key in packet.get("recognition", {}).get("modalities", ()):
                caption = "暂无分数"
            else:
                caption = "未参与" if channels else "—"
            if item.text() == caption:
                continue
            face = self.channel_faces[key]
            face.setText(EMOJI.get(value, ""))
            face.setVisible(used and value != "uncertain")
            item.setText(caption)
            item.setAccessibleName(CHANNEL_NAMES[key] + "，" + item.text())
            color = {"positive": _INK, "negative": COLORS["warning"], "neutral": COLORS["text"]}.get(value, _MUTED)
            item.setStyleSheet(f"color:{color}; font-size:{TYPE['body']}px; font-weight:{600 if used else 400};")


class ScoreDistribution(QFrame):
    """Show the actual short-window distribution when no live feed is open."""

    def __init__(self):
        super().__init__()
        self.setObjectName("card")
        panel = QVBoxLayout(self)
        panel.setContentsMargins(*([SPACE["lg"]] * 4))
        panel.setSpacing(SPACE["sm"])
        panel.addWidget(label("本段线索分布", "body", bold=True))
        self.rows = {}
        for key, caption, color in (("positive", "正向", COLORS["primary"]), ("neutral", "中性", "#63818B"),
                                    ("negative", "负向", "#B66A40"), ("uncertain", "未映射", "#808A86")):
            row = QHBoxLayout()
            row.setSpacing(SPACE["sm"])
            face = _emoji(TYPE["subheading"])
            face.setText(EMOJI[key] if key != "uncertain" else "")
            row.addWidget(face)
            text = label(caption, color=_MUTED)
            text.setFixedWidth(48)
            row.addWidget(text)
            bar = QProgressBar()
            bar.setTextVisible(False)
            bar.setFixedHeight(8)
            bar.setRange(0, 1000)
            bar.setAccessibleName(caption + "线索占比")
            bar.setSizePolicy(QSizePolicy.Policy.Ignored, QSizePolicy.Policy.Fixed)
            bar.setStyleSheet("QProgressBar::chunk {border-radius:4px; background:" + color + ";}")
            row.addWidget(bar, 1)
            value = label("—", bold=True)
            value.setFixedWidth(50)
            value.setAlignment(Qt.AlignmentFlag.AlignRight | Qt.AlignmentFlag.AlignVCenter)
            row.addWidget(value)
            self.rows[key] = bar, value
            panel.addLayout(row, 1)
        panel.addWidget(_rule())
        self.note = label("", "meta", _MUTED, wrap=True)
        panel.addWidget(self.note)
        self.set_scores(None)

    def set_scores(self, scores):
        scores = _distribution(scores)
        for key, (bar, value) in self.rows.items():
            number = (scores or {}).get(key)
            value.setText(f"{number:.0%}" if number is not None else "—")
            bar.setValue(round(1000 * (number or 0)))
        self.note.setText("各项为短时声画模型的输出占比，与你的感受强度无关。" if scores
                          else "收到有效的画面或声音后，这里会显示各类线索的占比。")
