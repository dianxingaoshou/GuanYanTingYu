"""Frozen public benchmark. Distinguish equal-cell scores from pooled counts."""
from __future__ import annotations

from hashlib import sha256
import json
import math

from .paths import ROOT

ARMS = ("L", "T", "HT", "C", "C2")
CONDITIONS = ("complete", "no_text", "no_visual", "no_audio")
LABELS = ("negative", "neutral", "positive")
CORPORA = {"simsv2": ("CH-SIMS v2", 1034), "mer2023": ("MER 2023", 411),
           "mosi": ("MOSI", 686), "sims": ("CH-SIMS v1", 457), "mosei": ("MOSEI", 4659),
           "emotiontalk": ("EmotionTalk", 500)}
TARGET = ROOT / "research" / "evaluation-v1.json"
DATA_SHA = "9c7f80b3783b89731a13ac953aec1b6663bfaa7f5ed879c0ce78f9a8910ebe2d"


def check(condition, reason):
    if not condition:
        raise ValueError(reason)


def metrics(cm):
    """Three classes, abstention in column four. A zero denominator contributes 0."""
    hits = sum(cm[i][i] for i in range(3))
    total = sum(map(sum, cm))
    out = {"accuracy": hits / total, "coverage": 1 - sum(row[3] for row in cm) / total,
           "macro_f1": 0., "weighted_f1": 0., "balanced_accuracy": 0.}
    for i, key in enumerate(LABELS):
        actual, pred, tp = sum(cm[i]), sum(row[i] for row in cm), cm[i][i]
        f1 = 2 * tp / max(1, actual + pred)
        out[key + "_recall"] = tp / max(1, actual)
        out[key + "_precision"] = tp / max(1, pred)
        out[key + "_f1"] = f1
        out["balanced_accuracy"] += out[key + "_recall"] / 3
        out["macro_f1"] += f1 / 3
        out["weighted_f1"] += f1 * actual / total
    return out


def check_routes(view):
    """Both endpoints of the intervention must reproduce the published results."""
    matrices = {k: [[0]*4 for _ in LABELS] for k in ("C", "C2")}
    pair = [0, 0, 0]
    for truth, base, sound, polarity, both, n in view["routes"]:
        check(type(n) is int and n > 0 and type(truth) is int and 0 <= truth < 3
              and all(type(i) is int and 0 <= i < 4 for i in (base, sound, polarity, both))
              and {sound, polarity} <= {base, both} and both in (sound, polarity), "规则复算表格式错误")
        matrices["C"][truth][base] += n
        matrices["C2"][truth][both] += n
        if base != both:
            pair[0] += n
            pair[1] += n * (truth == both)
            pair[2] += n * (truth == base)
    check(matrices == {k: view["cm"][k] for k in matrices} and pair == view["pair"]["C"],
          "规则实验与原 C、C2 数据不一致")


def validate(data):
    check(data["version"] == 1 and set(data["corpora"]) == set(CORPORA), "研究数据集不完整")
    for dataset, row in data["corpora"].items():
        check((row["name"], row["n"]) == CORPORA[dataset] and set(row["views"]) == set(CONDITIONS),
              "样本数量或输入条件异常")
        support = None
        for view in row["views"].values():
            check(set(view["cm"]) == set(ARMS) and set(view["pair"]) == set(ARMS[:-1]), "对照方案缺失")
            hits = {}
            for arm, cm in view["cm"].items():
                check(len(cm) == 3 and all(len(r) == 4 and all(type(x) is int and x >= 0 for x in r)
                                           for r in cm), "混淆矩阵格式错误")
                counts = tuple(map(sum, cm))
                if support is None:
                    support = counts
                check(sum(counts) == row["n"] and counts == support, "同片支持数不相符")
                hits[arm] = sum(cm[i][i] for i in range(3))
            for base, (changed, fixed, lost) in view["pair"].items():
                check(all(type(x) is int and x >= 0 for x in (changed, fixed, lost))
                      and fixed + lost <= changed <= row["n"]
                      and hits["C2"] - hits[base] == fixed - lost, "改判与命中次数不相符")
            check_routes(view)
        for conditions in row["intervals"].values():
            for comparison in conditions.values():
                for lo, hi in comparison.values():
                    check(-1 <= lo <= hi <= 1, "配对区间错误")
    timing = data["corpora"]["emotiontalk"]["timing"]
    check(set(timing) == {*CONDITIONS, "joint"} and all(
        0 < r["p50_seconds"] <= r["p95_seconds"] and all(math.isfinite(x) and x > 0 for x in r.values())
        for r in timing.values()), "联合推理时间错误")


def load_benchmark():
    raw = TARGET.read_bytes()
    check(sha256(raw).hexdigest() == DATA_SHA, "评估数据校验失败，请恢复随版本提供的实验汇总。")
    data = json.loads(raw)
    validate(data)
    return data
