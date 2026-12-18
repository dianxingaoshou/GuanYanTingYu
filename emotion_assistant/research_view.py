"""Desktop wrapper for the self-contained assessment and decision documents.

Primary: evidence. Secondary: a single export action. Preserve the desktop
forest palette, 8/12/16 spacing and high-contrast keyboard focus.
"""
from __future__ import annotations

import json
from pathlib import Path

from PySide6.QtCore import QIODevice, QMarginsF, QSaveFile, Qt, QTimer, Signal
from PySide6.QtGui import QColor, QPageLayout, QPageSize
from PySide6.QtWidgets import (QFileDialog, QLabel, QMessageBox,
                               QVBoxLayout, QWidget)
from PySide6.QtWebEngineCore import QWebEngineSettings
from PySide6.QtWebEngineWidgets import QWebEngineView

from .evaluation import load_benchmark
from .paths import ROOT
from .studio_design import button


ASSETS = ROOT / "research/ui"


def document(kind, data, *, desktop=True):
    """Escape data before embedding. Never give this web view a gateway or filesystem bridge."""
    title, files = {"lab": ("算法实验与评估中心", ("metrics.js", "lab.js")),
                    "decision": ("C2 决策过程", ("decision.js",))}[kind]
    read = lambda name: (ASSETS / name).read_text(encoding="utf-8")
    payload = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")).replace("<", r"\u003c")
    return (read("shell.html").replace("{{title}}", title).replace("{{mode}}", "desktop" if desktop else "portable")
            .replace("{{css}}", read("shared.css") + "\n" + read(kind + ".css"))
            .replace("{{js}}", "\n".join(map(read, files))).replace("{{payload}}", payload))


def local_view(parent):
    view = QWebEngineView(parent)
    view.page().setBackgroundColor(QColor("#f4f7f5"))
    view.setContextMenuPolicy(Qt.ContextMenuPolicy.NoContextMenu)
    for key in ("LocalContentCanAccessFileUrls", "LocalContentCanAccessRemoteUrls",
                "JavascriptCanOpenWindows", "LocalStorageEnabled", "PluginsEnabled"):
        view.settings().setAttribute(getattr(QWebEngineSettings.WebAttribute, key), False)
    return view


class LabPage(QWidget):
    ready = Signal(bool)

    def __init__(self, parent=None):
        super().__init__(parent)
        self.view = None
        self.loaded = False
        layout = QVBoxLayout(self)
        layout.setContentsMargins(0, 0, 0, 0)
        self.note = QLabel("正在核验实验汇总…")
        self.note.setAlignment(Qt.AlignmentFlag.AlignCenter)
        self.note.setWordWrap(True)
        layout.addWidget(self.note)
        self.retry = button("重新读取", "replay", "plain")
        self.retry.clicked.connect(self._load)
        self.retry.hide()
        layout.addWidget(self.retry, 0, Qt.AlignmentFlag.AlignHCenter)

    def showEvent(self, event):
        super().showEvent(event)
        if self.view is None:
            QTimer.singleShot(0, self._load)

    def _load(self):
        if self.view is None:
            self.view = local_view(self)
            self.view.loadFinished.connect(self._check)
            self.layout().addWidget(self.view)
        self.view.hide()
        self.retry.hide()
        self.note.setText("正在核验实验汇总…")
        self.note.show()
        try:
            self.view.setHtml(document("lab", load_benchmark()))
        except (OSError, ValueError, TypeError, KeyError):
            self._finish(False)

    def _check(self, ok):
        if ok:
            self.view.page().runJavaScript("!!window.lab && !!document.querySelector('[data-kpi]')", 0, self._finish)
        else:
            self._finish(False)

    def _finish(self, ok):
        self.loaded = bool(ok)
        self.ready.emit(self.loaded)
        self.note.setText("无法读取实验数据。请恢复 research 中的实验汇总及界面文件。")
        self.retry.setVisible(not self.loaded)
        self.note.setVisible(not self.loaded)
        self.view.setVisible(self.loaded)

    def export(self, pdf=False):
        if not self.loaded:
            return
        ext = "pdf" if pdf else "csv"
        name, _ = QFileDialog.getSaveFileName(self, "导出实验报告", "观颜听语-实验评估." + ext,
                                              f"{ext.upper()} (*.{ext})")
        if name:
            self.write_report(Path(name), pdf, self._saved)

    def _saved(self, ok):
        if not ok:
            QMessageBox.warning(self, "导出失败", "请确认目标文件没有被占用，并选择可写入的文件夹。")
        else:
            self.window().statusBar().showMessage("实验报告已导出", 4500)

    def write_report(self, path, pdf, done):
        def save(content):
            output = QSaveFile(str(path))
            if not content or not output.open(QIODevice.OpenModeFlag.WriteOnly):
                done(False)
                return
            raw = bytes(content) if pdf else str(content).encode("utf-8-sig")
            done(output.write(raw) == len(raw) and output.commit())

        if pdf:
            layout = QPageLayout(QPageSize(QPageSize.PageSizeId.A4), QPageLayout.Orientation.Landscape,
                                 QMarginsF(10, 10, 10, 10), QPageLayout.Unit.Millimeter)
            self.view.page().printToPdf(save, layout)
        else:
            self.view.page().runJavaScript("window.lab.csv()", 0, save)
