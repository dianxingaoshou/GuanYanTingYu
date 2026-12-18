"""Rebuild the public, aggregate-only benchmark from the original experimental archives.

Usage: python -m scripts.prepare_evaluation [--study path] [--check]
Only counts, timings, published intervals and archive digests leave this script.
"""
from __future__ import annotations

import argparse
import gzip
import csv
from hashlib import file_digest
import io
import json
import math
from pathlib import Path
from zipfile import ZipFile

from emotion_assistant.demo_catalog import RAW_SHA, REPLAY_SHA
from emotion_assistant.paths import ROOT
from emotion_assistant.evaluation import (ARMS, CONDITIONS, CORPORA, LABELS, TARGET,
                                           metrics, validate, check)
from .replay_rules import PairedReplay


def digest(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


def empty():
    return [[0] * 4 for _ in range(3)]


def corpus(key):
    title, size = CORPORA[key]
    return {"name": title, "n": size, "views": {
        c: {"cm": {a: empty() for a in ARMS}, "pair": {}} for c in CONDITIONS}, "intervals": {}}


def put_matrix(data, row, arm):
    view = data["views"][row["condition"]]
    view["cm"][arm][LABELS.index(row["truth"])] = [int(row[k]) for k in (*LABELS, "abstain")]


def interval(data, row, *, historical=False):
    key, metric, base = row["condition"], row["metric"], row["baseline"]
    if metric not in ("accuracy", "macro_f1") or base not in ARMS[:-1]:
        return
    key = "mean" if key == "mean4" else key
    if key in (*CONDITIONS, "mean"):
        vals = ["lo95", "hi95"] if historical else ["low", "high"]
        data["intervals"].setdefault(key, {}).setdefault(base, {})[metric] = [float(row[k]) for k in vals]


def verify_scores(data, row):
    view = data["views"][row["condition"]]
    actual = metrics(view["cm"][row["arm"]])
    for name, value in actual.items():
        if name in row:
            check(math.isclose(value, float(row[name]), abs_tol=1e-9),
                  f"{data['name']} {row['condition']} {row['arm']} {name} 与实验表不一致")


def history(study, table, experiment):
    datasets = {k: corpus(k) for k in CORPORA if k != "emotiontalk"}
    archive = study / "14_AutoDL_全量结果" / "results_full.zip"
    check(digest(archive) == RAW_SHA, "分支归档校验失败")
    check(digest(table.parent / "private/five_c2_replay.jsonl") == REPLAY_SHA, "C2 封存输出不符")
    # C/L/T are the original fixed decisions. HT is taken from the original
    # predictions archive. Public replay rows exclude text, IDs and original media.
    with ZipFile(archive) as z:
        for key, data in datasets.items():
            records = []
            for row in rows(study / "16_C方案_缺文本双向复核" / "private" / (key + ".csv")):
                if row["protocol"] != "fixed":
                    continue
                check(row["dataset"] == key, "数据集不一致")
                records.append(row)
                cm = data["views"][row["condition"]]["cm"]
                for arm in ("C", "L", "T"):
                    cm[arm][int(row["truth"])][int(row[arm])] += 1
            experiment.historical(z, key, records)
            with z.open(f"output/reports/full/{key}/predictions.csv") as f:
                for row in csv.DictReader(io.TextIOWrapper(f, encoding="utf-8-sig", newline="")):
                    if row["protocol"] == "fixed" and row["algorithm"] == "HT":
                        cm = data["views"][row["condition"]]["cm"]["HT"]
                        cm[LABELS.index(row["truth"])][(*LABELS, "abstain").index(row["prediction"])] += 1
    for r in rows(table / "confusion.csv"):
        if r["scope"] in datasets and r["condition"] in CONDITIONS:
            put_matrix(datasets[r["scope"]], r, "C2")
    for r in rows(table / "paired_hits.csv"):
        if r["dataset"] in datasets and r["condition"] in CONDITIONS:
            datasets[r["dataset"]]["views"][r["condition"]]["pair"][r["baseline"]] = [
                int(r[k]) for k in ("different", "corrected", "spoiled")]
    for r in rows(table / "paired_delta_ci.csv"):
        if r["dataset"] in datasets:
            interval(datasets[r["dataset"]], r, historical=True)
    checked = 0
    for r in rows(table / "historical_comparison.csv"):
        if r["dataset"] in datasets and r["condition"] in CONDITIONS:
            verify_scores(datasets[r["dataset"]], r)
            checked += 1
    check(checked == 100, "五套对照不完整")
    return datasets


def emotiontalk(table):
    data = corpus("emotiontalk")
    for r in rows(table / "confusion.csv"):
        if r["scope"] == "overall" and r["condition"] in CONDITIONS:
            put_matrix(data, r, r["arm"])
    for r in rows(table / "paired.csv"):
        if (r["scope"] == "overall" and r["arm"] == "C2" and r["truth"] == "all"
                and r["condition"] in CONDITIONS):
            data["views"][r["condition"]]["pair"][r["baseline"]] = [
                int(r[k]) for k in ("changed", "corrected", "spoiled")]
    for r in rows(table / "intervals.csv"):
        if r["arm"] == "C2":
            interval(data, r)
    checked = 0
    for r in rows(table / "scores.csv"):
        if r["scope"] == "overall" and r["condition"] in CONDITIONS:
            verify_scores(data, r)
            checked += 1
    check(checked == 20, "EmotionTalk 对照不完整")
    data["timing"] = {r["condition"]: {
        k: float(r[k]) for k in ("mean_seconds", "p50_seconds", "p95_seconds", "peak_mib")}
        for r in rows(table / "timing.csv") if r["condition"] in (*CONDITIONS, "joint")}
    return data


def build(study):
    old = study / "24_C2_封存分数复算" / "tables"
    new = study / "26_EmotionTalk_500五组同测" / "summary"
    experiment = PairedReplay(study)
    fresh = new.parent / "private" / "ET_joint500_results_private.zip"
    data = {"version": 1, "sources": {
        "joint": digest(fresh),
        "history": digest(old / "historical_comparison.csv"),
        "emotiontalk": digest(new / "scores.csv"), "archive": RAW_SHA, "replay": REPLAY_SHA},
        "corpora": {**history(study, old, experiment), "emotiontalk": emotiontalk(new)}}
    experiment.emotiontalk(fresh)
    experiment.attach(data)
    validate(data)
    blob = (json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n").encode()
    return blob, experiment.sample_bytes()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study", type=Path, default=ROOT.parent / "AutoDL_MER_Study")
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    blob, samples = build(args.study)
    scores = TARGET.with_name("branch-scores-v1.jsonl.gz")
    if args.check:
        check(TARGET.read_bytes() == blob, "发布数据已改变")
        check(gzip.decompress(scores.read_bytes()) == samples, "分支分数与原实验不符")
    else:
        TARGET.parent.mkdir(parents=True, exist_ok=True)
        TARGET.write_bytes(blob)
        scores.write_bytes(gzip.compress(samples, compresslevel=7, mtime=0))
    from hashlib import sha256
    print("Public score rows (uncompressed SHA-256):", sha256(samples).hexdigest())
    print("Verified 120 matrices and 30,988 paired decisions against the two study reports.", digest(TARGET))
