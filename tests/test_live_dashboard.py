"""Run the real native layout without capture devices or a network service."""
import os
from types import SimpleNamespace

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")

import pytest
from PySide6.QtCore import QPoint, QRect, Qt
from PySide6.QtGui import QTextCursor
from PySide6.QtTest import QTest
from PySide6.QtWidgets import QApplication

from emotion_assistant import controller as controller_module
from emotion_assistant import live_semantic_review
from emotion_assistant.c2 import classify
from emotion_assistant.desktop_teacher import LIGHT_MER_MODEL
from emotion_assistant.observation import EMOJI, TONE
from emotion_assistant.ui import MainWindow


DEVICES = {"cameras": [{"name": "内置摄像头", "index": 0}],
           "microphones": [{"name": "麦克风 (EDIFIER Halo Soundbar) · Windows WDM-KS", "index": 7}]}


@pytest.fixture
def window(tmp_path, monkeypatch):
    app = QApplication.instance() or QApplication([])
    monkeypatch.setattr(controller_module, "DATA", tmp_path)
    controller = controller_module.Controller(tmp_path / "session.sqlite3")
    monkeypatch.setattr(controller, "refresh_devices", lambda: None)
    monkeypatch.setattr(controller, "set_live_teacher_capture", lambda enabled: bool(enabled))
    ui = MainWindow(controller)
    ui.resize(1366, 768)
    ui.show()
    ui._navigate(0)
    app.processEvents()
    try:
        yield ui
    finally:
        ui.close()
        app.processEvents()


def settle():
    for _ in range(4):
        QApplication.processEvents()


def result(end=5, **changes):
    scores = dict(negative=.7, neutral=.2, positive=.1, uncertain=0.)
    record = dict(session_id="one", t_start=end - 1, t_end=end, status="joint", scores=scores, valid=True,
                  per_modality_output_scores=dict(visual=scores, audio=scores))
    return {**record, **changes}


def prepare_c2(ui):
    ui._on_devices(DEVICES)
    ui.mic_combo.setCurrentIndex(1)
    ui.consent.setChecked(True)
    ui.transcript_consent.setChecked(True)
    ui._on_session(dict(session_id="one", mode="real", state="running"))
    ui.live_review.teacher_capture.setChecked(True)
    assert ui.live_review.teacher_capture.isChecked()


def utterance(ui, start, tone, *, finish=True):
    meta = dict(session_id="one", segment_id=str(start), t_start=start, t_end=start+2.)
    ui._on_live_teacher(dict(meta, state="queued"))
    ui._on_transcript(dict(meta, valid=True, text=f"第 {start} 句话"))
    if finish:
        scores = {key: .8 if key == tone else .1 for key in ("negative", "neutral", "positive")}
        branch = dict(status="ok", scores=scores, label=tone, used_modalities=["audio", "text"])
        clip = classify("no_visual", branch, branch, branch)
        clip.update(model=LIGHT_MER_MODEL, reasons=[], per_modality_scores={"audio": scores, "text": scores})
        ui._on_live_teacher(dict(meta, state="finished", result=clip))
    return meta


def test_preflight_updates_without_implicitly_granting_consent(window):
    window._on_devices({})
    assert window.setup_guide.isVisible() and not window.live_body.isVisible()
    assert not window.start_button.isEnabled() and not window.preflight_c2.isEnabled()
    assert "输入设备" in window.setup_guide.title.text()
    window.setup_guide.simulate.click()
    assert window.mode_combo.currentData() == "simulation"
    assert not window.consent.isChecked() and not window.start_button.isEnabled()
    window.mode_combo.setCurrentIndex(0)
    window._on_devices(DEVICES)
    assert not window.transcript_consent.isEnabled()
    window.mic_combo.setCurrentIndex(1)
    window.consent.click()
    assert window.start_button.isEnabled() and not window.preflight_c2.isEnabled()
    window.transcript_consent.click()
    window.preflight_c2.click()
    window._on_devices(DEVICES)
    assert window.preflight_c2.isChecked() and "每句" in window.setup_guide.inputs["c2"].text()
    window._on_devices({"microphones": []})
    assert not window.preflight_c2.isChecked() and not window.transcript_consent.isChecked()
    assert not window.start_button.isEnabled()


def test_preflight_enables_c2_only_after_the_capture_runtime_exists(tmp_path, monkeypatch):
    """Keep real controller and consent wiring, suppress device worker startup."""
    app = QApplication.instance() or QApplication([])
    monkeypatch.setattr(controller_module.CaptureRuntime, "start", lambda self: None)
    controller = controller_module.Controller(tmp_path / "preflight.sqlite3")
    monkeypatch.setattr(controller, "refresh_devices", lambda: None)
    ui = MainWindow(controller)
    try:
        ui._navigate(0)
        ui._on_devices(DEVICES)
        ui.mic_combo.setCurrentIndex(1)
        ui.consent.click()
        ui.transcript_consent.click()
        ui.preflight_c2.click()
        assert ui.preflight_c2.isChecked() and controller.runtime is None
        ui.start_button.click()
        settle()
        assert controller.state == "running" and controller.runtime is not None
        assert controller._live_teacher_enabled and ui.live_review.teacher_capture.isChecked()
        assert "C2" in ui.live_summary.source.text()
        ui.pause_button.click()
        assert not controller._live_teacher_enabled and not ui.live_review.teacher_capture.isChecked()
        ui.pause_button.click()
        assert not controller._live_teacher_enabled
    finally:
        ui.close()
        app.processEvents()


def test_handoff_follows_selected_speech_not_latest_short_window(window, monkeypatch):
    prepare_c2(window)
    sent = []
    monkeypatch.setattr(window, "_open_studio", sent.append)
    window._on_fusion(result())
    utterance(window, 1, "positive")
    summary, review = window.live_summary, window.live_review
    assert summary.title.text() == TONE["positive"] and summary.face.text() == EMOJI["positive"]
    assert "C2" in summary.source.text()
    assert summary.channel_states["visual"].text() == "未参与"
    assert summary.channel_states["text"].text() == TONE["positive"]
    assert window.fusion_label.text() == "70"
    window.request_button.click()
    assert sent[-1]["start"] == 1 and sent[-1]["combined"] == "positive"
    assert "第 1 句话" not in repr(sent[-1])
    utterance(window, 4, "neutral")
    review.choices.setCurrentIndex(1)
    assert not review.follow.isChecked()
    utterance(window, 8, "negative")
    window._on_fusion(result(11))
    assert "1.0–3.0" in summary.source.text()
    assert window.chart.selected_span == (1, 3)
    assert window.transcript.extraSelections()[0].cursor.block().text().endswith("第 1 句话")
    window.request_button.click()
    assert sent[0] == sent[1]
    review.follow.click()
    assert review.choices.currentIndex() == 0 and summary.title.text() == TONE["negative"]
    assert window.chart.selected_span == (8, 10)
    assert window.transcript.extraSelections()[0].cursor.block().text().endswith("第 8 句话")
    pending = utterance(window, 11, "neutral", finish=False)
    window.request_button.click()
    assert sent[-1] is None and "等待识别" in summary.title.text()
    assert window.chart.selected_span is None
    window._on_live_teacher(dict(pending, state="running"))
    assert "正在识别" in summary.title.text()
    window.transcript_consent.setChecked(False)
    assert not window.transcript.toPlainText() and not window.transcript.extraSelections()
    assert not review.choices.count() and "C2" not in summary.source.text()
    window.request_button.click()
    assert sent[-1] == window._basic_observation and "recognition" not in sent[-1]


def test_clicking_transcript_or_c2_line_selects_turn_but_dragging_and_whitespace_do_not(window):
    window.resize(1440, 920)  # Leave blank space below all four text blocks.
    prepare_c2(window)
    utterance(window, 1, "negative")
    utterance(window, 6, "positive")
    settle()
    review, log = window.live_review, window.transcript
    assert window.transcript_hint.isVisible() and review.follow.isChecked()
    view = log.viewport()

    def point(block):
        cursor = QTextCursor(log.document().findBlockByNumber(block))
        return log.cursorRect(cursor).center() + QPoint(10, 0)

    assert point(3).y() + log.fontMetrics().height() < view.height()
    QTest.mousePress(view, Qt.MouseButton.LeftButton, pos=point(0))
    QTest.mouseMove(view, point(0) + QPoint(32, 0))
    QTest.mouseRelease(view, Qt.MouseButton.LeftButton, pos=point(0) + QPoint(32, 0))
    assert log.textCursor().hasSelection() and review.follow.isChecked()
    for block in (0, 1):
        QTest.mouseClick(view, Qt.MouseButton.LeftButton, pos=point(block))
        assert not review.follow.isChecked() and window._live_packet()["start"] == 1
        assert window.chart.selected_span == (1, 3)
        QTest.mouseClick(view, Qt.MouseButton.LeftButton, pos=QPoint(10, view.height() - 2))
        assert window._live_packet()["start"] == 1
        review.follow.click()
        assert window._live_packet()["start"] == 6
    window._on_session(dict(session_id="one", state="paused"))
    assert not log.review_rows and not window.transcript_hint.isVisible()


def test_c2_wait_time_follows_the_selected_turn_and_clears_when_it_stops(window, monkeypatch):
    prepare_c2(window)
    clock = 100.
    monkeypatch.setattr(live_semantic_review, "time", SimpleNamespace(monotonic=lambda: clock))
    first = utterance(window, 1, "neutral", finish=False)
    assert "已等待 0 秒" in window.live_summary.source.text()
    clock += 2.8
    window._on_live_teacher(dict(first, state="running"))
    assert "已等待 2 秒" in window.live_summary.source.text()
    clock += 3
    window._update_clock()
    assert "已等待 5 秒" in window.live_summary.source.text()
    window._on_live_teacher(dict(first, state="cancelled"))
    assert "已等待" not in window.live_summary.source.text()
    assert window.live_review.selected_wait("one") is None
    window._on_transcript(dict(session_id="one", segment_id="only-text", t_start=15, t_end=17,
                               text="只有这句话", valid=True))
    assert window.live_summary.title.text() == "仅有转写"
    assert window._live_packet() is None


def test_session_boundaries_and_unavailable_observations_do_not_carry_over(window):
    window._on_session(dict(session_id="one", state="running", mode="simulation"))
    window._on_fusion(result())
    window._on_fusion(result(3, scores=dict(negative=.1, neutral=.2, positive=.7, uncertain=0.)))
    window._on_evidence(dict(effective_seconds=9.5))
    assert window.live_summary.title.text() == TONE["negative"]
    assert window.live_distribution.rows["negative"][1].text() == "70%"
    window._on_fusion(result(6, valid=False, scores=None, decision="abstain", status="unavailable"))
    assert window._live_packet() is None and window.fusion_label.text() == "—"
    assert window.live_distribution.rows["negative"][1].text() == "—"
    window._on_session(dict(session_id="one", state="paused"))
    assert window._live_packet() is None and "暂停" in window.live_summary.source.text()
    window._on_session(dict(session_id="two", state="running"))
    window._on_fusion(result(30))  # A late callback from the previous session.
    assert not window.chart.points and "9.5" not in window.evidence_progress.text()
    assert window.live_summary.title.text() == "等待输入"
    window._on_fusion(result(session_id="two", status="audio_only", per_modality_output_scores={}))
    assert window.live_summary.channel_states["visual"].text() == "未参与"
    window.live_details_toggle.click()
    settle()
    assert window.live_details.isVisible()
    window.live_details_toggle.click()
    assert not window.live_details.isVisible() and window.live_scroll.verticalScrollBar().value() == 0


def test_conflict_can_explain_both_signals_without_producing_a_combined_score(window):
    window._on_session(dict(session_id="one", state="running", mode="simulation"))
    channels = dict(visual=dict(positive=.8, neutral=.1, negative=.1),
                    audio=dict(positive=.1, neutral=.1, negative=.8))
    window._on_fusion(result(conflict=True, decision="abstain", per_modality_output_scores=channels))
    assert window._live_packet() is None and window.fusion_label.text() == "—"
    assert "分歧" in window.live_summary.title.text()
    assert window.live_summary.channel_states["visual"].text() == TONE["positive"]
    assert window.live_summary.channel_states["audio"].text() == TONE["negative"]
    assert window.live_summary.channel_faces["visual"].text() == EMOJI["positive"]
    assert window.live_summary.channel_faces["audio"].text() == EMOJI["negative"]
    window._on_fusion(result(7, valid=False, status="unavailable", scores=None))
    assert all(label.text() == "—" for label in window.live_summary.channel_states.values())


def test_dashboard_actions_fit_desktop_widths_without_horizontal_scrolling(window):
    window._on_devices({})
    for width, height in ((976, 580), (1024, 720), (1366, 768), (1440, 920)):
        window.resize(width, height)
        settle()
        assert not window.live_scroll.horizontalScrollBar().maximum()
        for caption, field in window._control_fields:
            assert caption.geometry().bottom() < field.geometry().top()
            assert field.height() >= field.minimumSizeHint().height()
            assert field.geometry().bottom() < window.consent.geometry().top()
    prepare_c2(window)
    utterance(window, 1, "neutral")
    for width, height in ((976, 580), (1024, 650), (1280, 720), (1366, 768), (1440, 920), (1920, 1080)):
        window.resize(width, height)
        settle()
        assert not window.live_scroll.horizontalScrollBar().maximum()
        view = window.live_scroll.viewport()
        for control in (window.live_summary.face, window.request_button, window.correct_button,
                        window.live_review.choices, window.live_review.trace_button):
            assert control.isVisible()
            assert view.rect().contains(QRect(control.mapTo(view, QPoint()), control.size()))
        if width >= 1280:
            assert window.live_scroll.verticalScrollBar().maximum() == 0
