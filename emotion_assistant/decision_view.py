"""Show local rule evidence. Rank the outcome, then the selected step and
numeric checks. One return action, using the host's 8/12/16/24 spacing.
"""
from __future__ import annotations

from PySide6.QtCore import Qt
from PySide6.QtWidgets import QDialog, QHBoxLayout, QVBoxLayout

from .c2.explanation import explain
from .demo_catalog import CONDITIONS
from .observation import CHANNELS, direction
from .research_view import document, local_view
from .studio_design import button, label


def frame(result, title, caption):
    trace = explain(result)
    probes = result.get("per_modality_scores") or {}
    trace.update(title=title, caption=caption, probes={
        k: {"label": direction(probes[k]), "score": max(probes[k].values())}
        for k in CHANNELS if k in trace["used"] and probes.get(k)
    })
    return trace


def demo_decisions(clip, selected=None):
    steps = [frame(s, f"{s['at_ms']/1000:g} 秒", "本机分段复算 · 截至当前时间的输入")
             for s in clip.steps[:-1]]
    steps.append(frame(clip.final, "整段", "整段封存实测 · 原实验参考文字"))
    current = next((i for i, s in enumerate(clip.steps) if s is selected), len(steps) - 1)
    masks = [frame(clip.comparisons[k], name, "整段封存实测 · 单独屏蔽一路输入")
             for k, name in CONDITIONS.items() if k != "complete"]
    return {"title": clip.title, "timepoints": steps, "masks": masks, "index": current}


def file_decisions(result, recheck=None):
    source = "本机识别 · 当前片段实际输入"
    current = frame(result, "本机重算" if recheck else "本次结果", source)
    points = [current]
    if recheck:
        points.append(frame(recheck.final, "原实验", "封存实测 · 使用原实验参考文字"))
    return {"title": recheck.title if recheck else "本次检测",
            "timepoints": points, "masks": [], "index": 0}


def utterance_decisions(result, *, example=False):
    """Only numeric evidence and fixed interface labels may reach this page."""
    item = frame(result, "整句", "本机融合 · 仅使用这次发言的有效输入")
    if not item["verified"]:
        raise ValueError("本次未保留可验证的分支分数")
    return {"title": "语音样例" if example else "本次发言",
            "timepoints": [item], "masks": [], "index": 0}


class DecisionDialog(QDialog):
    def __init__(self, payload, parent):
        super().__init__(parent)
        self.setWindowTitle("观颜听语 · C2 决策过程")
        self.setWindowFlag(Qt.WindowType.WindowMaximizeButtonHint)
        self.setAttribute(Qt.WidgetAttribute.WA_DeleteOnClose)
        area = parent.screen().availableGeometry()
        self.resize(min(1160, area.width()-48), min(840, area.height()-80))
        body = QVBoxLayout(self)
        body.setContentsMargins(16, 12, 12, 12)
        body.setSpacing(12)
        header = QHBoxLayout()
        header.addWidget(label("C2 决策过程", "heading", "#185e50", bold=True))
        header.addSpacing(12)
        header.addWidget(label(payload["title"], "body", "#496259"))
        header.addStretch()
        close = button(" 返回", "back", "plain")
        close.setAutoDefault(False)
        close.clicked.connect(self.reject)
        header.addWidget(close)
        body.addLayout(header)
        self.view = local_view(self)
        body.addWidget(self.view, 1)
        self.view.setHtml(document("decision", payload))
        self.view.setFocus()
