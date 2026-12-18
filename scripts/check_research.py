"""End-to-end verification of both local research pages, without user data or a GPU."""
from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from .check_presentation import (
    QApplication, Controller, MainWindow, QTest, Qt, StudioStore, configure_environment, wait, wait_for,
)
from PySide6.QtCore import QUrl
from PySide6.QtPdf import QPdfDocument
from emotion_assistant.decision_view import demo_decisions
from emotion_assistant.evaluation import ARMS, load_benchmark, metrics
from emotion_assistant.paths import ROOT
from emotion_assistant.research_view import local_view


def js(view, code):
    response = []
    view.page().runJavaScript(code, 0, response.append)
    wait_for(lambda: response)
    return response[0]


def click(view, selector):
    assert js(view, f"!!document.querySelector({json.dumps(selector)})"), selector
    js(view, f"document.querySelector({json.dumps(selector)}).click()")


def fits(view):
    wait(65)
    assert js(view, "document.documentElement.scrollWidth <= innerWidth + 1")


def shot(name, widget, folder):
    wait(180)
    assert widget.grab().save(str(folder/(name+".png")))


def export(lab, scope, folder):
    files = [folder/(scope+extension) for extension in (".csv", ".pdf")]
    for path in files:
        response = []
        lab.write_report(path, path.suffix == ".pdf", response.append)
        wait_for(lambda: response, 25)
        assert response[0] and path.is_file()
    with files[0].open(encoding="utf-8-sig", newline="") as stream:
        rows = list(csv.reader(stream))
    assert len(set(map(len, rows))) == 1 and len(rows) == (271 if scope=="history" else 46)
    assert any(row[5]=="完整 C2" for row in rows)
    report = QPdfDocument(lab)
    assert report.load(str(files[1])) == QPdfDocument.Error.None_
    assert report.pageCount() == 5, report.pageCount()
    for number, expected in enumerate(("五种方案", "混淆矩阵", "五方案交叉对照", "四种组合", "实验怎么做")):
        assert expected in report.getAllText(number).text(), (number, expected)
    report.close()


def analysis(w, folder):
    w.nav_buttons[8].click()
    wait_for(lambda: w.lab.loaded)
    view = w.lab.view
    assert view.page().webChannel() is None
    for key, corpus in load_benchmark()["corpora"].items():
        for condition, record in corpus["views"].items():
            code = f"'{condition}','{key}'"
            results = json.loads(js(view, f"JSON.stringify([lab.stat({code}).models,lab.experiment({code})])"))
            models, variants = results
            for name in ARMS:
                for keyname, value in metrics(record["cm"][name]).items():
                    assert abs(models[name][keyname] - value) < 1e-10
            for i in range(4):
                cm = [[0]*4 for _ in range(3)]
                for row in record["routes"]:
                    cm[row[0]][row[i+1]] += row[-1]
                assert cm == variants[i]["model"]["cm"]
                assert variants[i]["net"] == variants[i]["model"]["hits"] - models["C"]["hits"]
            assert variants[0]["model"]["cm"] == models["C"]["cm"]
            assert variants[3]["model"]["cm"] == models["C2"]["cm"]
    for scope, count, overlap in (("history",494,5), ("emotiontalk",49,4)):
        js(view, f"document.querySelector('#scope').value='{scope}';" +
           "document.querySelector('#scope').dispatchEvent(new Event('change',{bubbles:true}))")
        for tab in ("overview", "matrix", "inputs", "rules", "methods"):
            click(view, f"[data-key=tab][data-value={tab}]")
            fits(view)
            if tab in ("overview","rules","matrix"):
                shot(scope+"-"+tab, w, folder)
            if tab=="rules":
                assert js(view, "lab.experiment()[3].changed") == count
                assert js(view, "lab.experiment()[3].overlap") == overlap
                for guard, chosen in ((1,2),(2,0),(1,1),(2,3)):
                    click(view, f'[data-guard="{guard}"]')
                    assert js(view, "lab.state.guards") == chosen
                    assert js(view, "document.querySelector('[data-trial=accuracy]').textContent === "
                              "(100*lab.experiment()[lab.state.guards].model.accuracy).toFixed(2)+'%'")
                export(w.lab, scope, folder)
        click(view, "[data-key=tab][data-value=overview]")
    for width, height in ((976,580),(1280,760)):
        w.resize(width, height)
        fits(view)
    portable = local_view(None)
    try:
        portable.resize(375,812)
        portable.show()
        portable.load(QUrl.fromLocalFile(str(ROOT/"答辩材料/观颜听语-算法评估.html")))
        wait_for(lambda: js(portable,"!!window.lab"))
        for tab in ("overview", "matrix", "rules", "inputs", "methods"):
            click(portable, f"[data-key=tab][data-value={tab}]")
            fits(portable)
    finally:
        portable.close()
    print("PASS: 120 matrices, 96 rule combinations, responsive tabs, two CSV and five-page PDF reports")


def decisions(w, folder):
    w.resize(1440,900)
    w.nav_buttons[7].click()
    demo = w.demo
    count = 0
    for index in range(6):
        demo.select(index)
        wait_for(lambda: demo.transport._ready)
        demo.trace_button.click()
        dlg = demo.decision_dialog
        dlg.resize(1130,790)
        view = dlg.view
        wait_for(lambda: js(view, "!!window.routeView"))
        assert view.page().webChannel() is None
        expected = demo_decisions(demo.clip)
        if index in (0,3,5):
            shot("decision-"+str(index+1), dlg, folder)
        for group, data_key, first in (("timepoints","index",0), ("masks","mask",1)):
            for i, item in enumerate(expected[group]):
                click(view, f'[data-{data_key}="{i+first}"]')
                assert js(view, "routeView.get().verified && routeView.get().rule") == item["rule"]
                assert js(view, "routeView.get().label") == item["label"]
                assert js(view, "routeView.get().title") == item["title"]
                count += 1
        if not index:
            click(view, "#animate")
            assert js(view, "routeView.state.auto && routeView.state.step===0")
            wait_for(lambda: js(view, "routeView.state.step===1"),5)
            click(view, "#animate")
            assert not js(view, "routeView.state.auto")
            dlg.resize(750,540)
            fits(view)
        QTest.keyClick(dlg, Qt.Key.Key_Escape)
        wait_for(lambda: demo.decision_dialog is None)
    assert count == 52
    clip = demo.clips[0]
    w.nav_buttons[5].click()
    panel = w.local_media_page.recognition
    panel.show_result({"foundation_clip":clip.final,"regulation_observation":clip.packet},recheck=clip)
    w.resize(976,580)
    shot("file",w,folder)
    assert panel.widget().width() <= panel.viewport().width()
    panel.trace_button.click()
    view = panel.decision_dialog.view
    wait_for(lambda: js(view, "!!window.routeView"))
    assert js(view, "routeView.get().verified && routeView.get().title") == "本机重算"
    click(view, '[data-index="1"]')
    assert js(view, "routeView.get().title") == "原实验"
    panel.decision_dialog.close()
    print("PASS: 34 timepoints, 18 input masks, animated decision path, local inspection and reference")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,help="Retain screenshots and reports in this folder")
    args = parser.parse_args()
    configure_environment()
    app = QApplication([])
    with TemporaryDirectory() as tmp:
        folder = args.out or Path(tmp)
        folder.mkdir(exist_ok=True, parents=True)
        w = MainWindow(Controller(database=":memory:"))
        w.studio.store = StudioStore()
        w.demo.transport.mute.setChecked(True)
        w.resize(1440,900)
        w.show()
        wait(170)
        try:
            analysis(w, folder)
            decisions(w, folder)
        finally:
            w.close()
            app.processEvents()


if __name__=="__main__":
    main()
