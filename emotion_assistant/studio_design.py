"""Visual vocabulary shared by C2 recognition and the existing desktop.

Primary: file choice or handoff. Secondary: channel evidence and self-check.
Tertiary: capture details. Spacing 4/8/12/16/24/32/48, controls 8, cards 12.
The forest palette, YaHei and type sizes come from ui_theme.
"""
from pathlib import Path

from PySide6.QtCore import QByteArray, QRectF, QSize, Qt
from PySide6.QtGui import QColor, QIcon, QPainter, QPainterPath, QPixmap
from PySide6.QtSvg import QSvgRenderer
from PySide6.QtWidgets import QFrame, QLabel, QPushButton

from .ui_theme import COLORS, TYPE

_ASSETS = Path(__file__).parent / "assets"
_ICONS = {
    "route": '<path d="M5 7v10m0-5h5q2 0 2-2V7q0-2 2-2h2m-6 7q2 0 2 2v3q0 2 2 2h2"/><circle cx="5" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="18.5" cy="5" r="2.5"/><circle cx="18.5" cy="19" r="2.5"/>',
    "waves": '<path d="M3 11v2m4-6v10m5-14v18m5-14v10m4-6v2"/>',
    "camera": '<rect x="2.5" y="5.5" width="13.5" height="13" rx="3"/><path d="m16 10 5.5-3v10L16 14"/>',
    "leaf": '<path d="M5 18C-1 5 13 6 20 3c0 11-1 18-13 16M3 21l12-11"/>',
    "history": '<path d="M3 12a9 9 0 1 0 2-5.5L3 9M3 4v5h5M12 7v5l3 2"/>',
    "person": '<circle cx="12" cy="7" r="4"/><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2"/>',
    "chat": '<path d="M6 3h12a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-8l-6 4v-4.5A4 4 0 0 1 2 14V7a4 4 0 0 1 4-4Z"/><path d="M7 9h10M7 13h6"/>',
    "pencil": '<path d="m16 4 4 4m-1-6 3 3L8 19l-5 1 1-5ZM12 21h9"/>',
    "book": '<path d="M12 6v14C8 17 5 17 2 18V4c3-1 7-1 10 2 3-3 7-3 10-2v14c-3-1-6-1-10 2"/>',
    "flask": '<path d="M9 3h6M10 3v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8"/>',
    "timer": '<circle cx="12" cy="14" r="7.5"/><path d="M10 2h4m-2 4V2m6 6 2-2m-8 8 3-3"/>',
    "upload": '<path d="M4 14v4q0 2 2 2h12q2 0 2-2v-4m-8 1V3M7 8l5-5 5 5"/>',
    "arrow": '<path d="M4 12h16m-6-6 6 6-6 6"/>',
    "download": '<path d="M4 15v3q0 2 2 2h12q2 0 2-2v-3M12 3v12M7 10l5 5 5-5"/>',
    "shield": '<path d="M12 2 4 5v6q0 7 8 11 8-4 8-11V5zM8.5 12l2 2 4.5-5"/>',
    "folder": '<path d="M3 8V6q0-2 2-2h5l2 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2zm0 2h18"/>',
    "sliders": '<path d="M3 6h7m4 0h7M3 18h11m4 0h3M3 12h2m4 0h12"/><circle cx="12" cy="6" r="2"/><circle cx="7" cy="12" r="2"/><circle cx="16" cy="18" r="2"/>',
    "spark": '<path d="M10 4Q11 12 18 13Q11 14 10 22Q9 14 2 13Q9 12 10 4ZM18 2V8M15 5H21"/>',
    "back": '<path d="M20 12H4m6-6-6 6 6 6"/>',
    "sound": '<path d="M3 8h4l5-4v16l-5-4H3zM16 8q4 4 0 8m3-11q6 7 0 14"/>',
    "text": '<path d="M4 5h16M4 10h16M4 15h10M4 20h6"/>',
    "video": '<rect x="2.5" y="4" width="19" height="16" rx="3"/><path d="M10 9l5 3-5 3Z"/>',
    "play": '<path d="M6 4.8q0-1.4 1.2-.7l12.4 7.2q1.2.7 0 1.4L7.2 20q-1.2.6-1.2-.8Z" fill="currentColor"/>',
    "pause": '<path d="M8 5v14m8-14v14" stroke-width="4"/>',
    "replay": '<path d="M4 9a8.5 8.5 0 1 1 .4 7M4 3v6h6"/>',
    "mute": '<path d="M3 8h4l5-4v16l-5-4H3zM16 10l5 5m0-5-5 5"/>',
    "compare": '<path d="M3 4v16h18M8 15V9m5 6V4m5 11v-3"/>',
    "expand": '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
    "shrink": '<path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5"/>',
    "brand": '<path d="M4 10v4m4-8v12m4-9v7m4-12v14m4-10v6"/><circle cx="12" cy="4" r="1" fill="#e9c38b" stroke="#e9c38b"/>',
}


def icon(name, color=None):
    color = color or COLORS["primary"]
    xml = (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" stroke="{color}" '
           f'stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round">{_ICONS[name]}</svg>')
    renderer = QSvgRenderer(QByteArray(xml.replace("currentColor", color).encode()))
    image = QPixmap(80, 80)
    image.fill(Qt.GlobalColor.transparent)
    with QPainter(image) as painter:
        renderer.render(painter)
    return QIcon(image)


def label(text, role="body", color=None, *, bold=False, wrap=False):
    item = QLabel(text)
    item.setTextFormat(Qt.TextFormat.PlainText)
    item.setWordWrap(wrap)
    item.setStyleSheet(f"font-size: {TYPE[role]}px; color:{color or COLORS['text']};"
                       f"font-weight:{600 if bold else 400}; background:transparent; border:0;")
    return item


def button(text, symbol=None, role="secondary"):
    item = QPushButton(text)
    item.setObjectName(role)
    item.setCursor(Qt.CursorShape.PointingHandCursor)
    item.setMinimumHeight(40)
    if symbol:
        item.setIcon(icon(symbol, "#ffffff" if role == "primary" else COLORS["primary"]))
        item.setIconSize(QSize(20, 20))
    return item


class Lakeside(QFrame):
    def __init__(self):
        super().__init__()
        self.art = QSvgRenderer(str(_ASSETS / "lakeside.svg"))
        self.art.setAspectRatioMode(Qt.AspectRatioMode.IgnoreAspectRatio)
        self.dragging = False

    def paintEvent(self, event):
        with QPainter(self) as painter:
            painter.setRenderHint(QPainter.RenderHint.Antialiasing)
            rect = QRectF(self.rect())
            frame = QPainterPath()
            frame.addRoundedRect(rect, 16, 16)
            painter.setClipPath(frame)
            painter.fillRect(rect, QColor("#eaf4ed"))
            # Keep the sun circular as the desktop resizes. Crop vertically at
            # the widest ratios, keeping the boat and the tree line in frame.
            width = max(rect.width(), rect.height() * 2.8)
            height = max(rect.height(), width / 3.5)
            self.art.render(painter, QRectF(rect.width()-width, (rect.height()-height)*.45, width, height))
            if self.dragging:
                painter.setPen(QColor(COLORS["primary"]))
                painter.drawRoundedRect(rect.adjusted(2, 2, -2, -2), 14, 14)


DESKTOP_STYLE = """
QWidget#central {background:#f4f7f6;}
QLabel#headerTitle {font-size:26px;font-weight:600;}
QLabel#headerSubtitle {font-size:14px;color:#52665e;}
QLabel#brandTitle {font-size:20px;letter-spacing:1px;}
QLabel#brandSubtitle {font-size:12px;color:#bad4c9;}
QLabel#brandMark {background:#28534b;border:1px solid #427068;border-radius:14px;}
QLabel#sidebarCaption {font-size:12px;color:#9ebeb1;letter-spacing:1px;}
QPushButton#navButton {padding:12px 14px;color:#c8dfd6;font-size:15px;border:0;border-radius:10px;}
QPushButton#navButton:hover {color:white;background:#20483f;}
QPushButton#navButton:checked {color:#fff;background:#2e5c52;font-weight:600;}
QPushButton#navButton:focus {border:1px solid #6e9b87;}
QPushButton#ghost {color:#396253;}
QPushButton#ghost:hover {background:#e3efe9;}
QPushButton#moodButton {border-radius:12px;padding:0;background:white;border:1px solid #dce8e0;}
QPushButton#moodButton:hover, QPushButton#moodButton:focus {background:#edf5f0;border:1px solid #6e9b87;}
QPushButton#moodButton:pressed {background:#dce8e0;}
QPushButton#demoEntry {background:white;border-radius:14px;border:1px solid #c9dfd4;padding:0;}
QPushButton#demoEntry:hover, QPushButton#demoEntry:focus {background:#f4fbf7;border:1px solid #73a38f;}
QPushButton#demoEntry:pressed {background:#e6f4ed;}
QLabel#playBadge {background:#1f7665;border-radius:24px;}
QLabel#demoLink {background:#e2f1e8;border-radius:9px;color:#175f4e;font-size:15px;font-weight:600;padding:10px 16px;}
QPushButton#clipButton {background:#fff;border:1px solid #d9e6df;border-radius:12px;padding:0;}
QPushButton#clipButton:hover, QPushButton#clipButton:focus {border:1px solid #75a695;background:#f5faf7;}
QPushButton#clipButton:checked {border:2px solid #29806d;background:#e7f3ec;}
QPushButton#playControl {background:#1f7665;border:0;border-radius:21px;padding:0;}
QPushButton#playControl:hover, QPushButton#playControl:focus {background:#12584b;}
QPushButton#playControl:disabled {background:#94b3a6;}
QPushButton#audioControl {background:transparent;border:0;padding:0;}
QPushButton#audioControl:hover, QPushButton#audioControl:focus {background:#eaf2ed;}
QComboBox#demoSpeed {font-size:14px;padding:4px 17px 4px 8px;border-color:#dde7e1;}
QComboBox#demoSpeed::drop-down {width:18px;}
QPushButton#clipStep {padding:2px 1px;font-size:12px;border:1px solid #dce7e2;background:#fff;color:#587066;border-radius:7px;}
QPushButton#clipStep:checked {background:#e4f1ea;color:#105749;border:1px solid #65a08f;font-weight:600;}
QPushButton#clipStep:hover, QPushButton#clipStep:focus {border-color:#65a08f;background:#eef6f2;}
QFrame#fusionBox {background:#eaf4ed;border-radius:12px;}
QLabel#demoMeta {color:#366756;font-size:12px;background:#e7f4eb;padding:5px 10px;border-radius:8px;}
QLabel#studioMeta {color:#496259;font-size:13px;}
QFrame#smallPanel {background:#ffffff;border:1px solid #e3ebe7;border-radius:12px;}
QCheckBox#c2Transcript {font-size:14px;color:#37594f;spacing:8px;}
QProgressBar#evidenceBar {border:0;background:#edf3ef;border-radius:4px;}
QProgressBar#evidenceBar::chunk {border-radius:4px;background:#1f7665;}
QStatusBar {border:0;background:#f4f7f6;color:#50665c;font-size:12px;}
"""
