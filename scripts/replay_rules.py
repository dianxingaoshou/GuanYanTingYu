"""Paired interventions on frozen branch probabilities, for research display only.

Never fit a rule, inspect a target before deciding, or modify the production
classifier. The desktop uses histogram bins, each containing:
[reference, C, C + audio guard, C + polarity guard, C2, count].
"""
from collections import Counter
from hashlib import sha256
import json
from zipfile import ZipFile

from emotion_assistant.c2 import policy
from emotion_assistant.c2.decision import (
    NEG, POS, choose, negative_to_positive_gains, robust_without_audio,
)
from emotion_assistant.c2.frozen.light_mer_directional import ABSTAIN, from_outputs, review, top
from emotion_assistant.evaluation import CONDITIONS, LABELS, check

MODALITIES = ("audio", "visual", "text")


def compact(arms, decisions, rule):
    """Only branch scores, observed input masks and audit targets may leave the study."""
    if rule == "unsupported_duration":
        return None
    def numbers(item):
        if item["status"] != "ok":
            return None
        return [float(item["scores"][k]) for k in LABELS]
    def mask(item):
        if item["status"] != "ok":
            return 0
        return sum(1 << i for i, k in enumerate(MODALITIES) if k in item["used_modalities"])
    return [numbers(arms["L"]), numbers(arms["H"]), numbers(arms["T"]),
            mask(arms["L"]), mask(arms["T"]), decisions[0], decisions[-1], rule]


def variants(condition, arms):
    parts = [arms[k] for k in ("L", "H", "T")]
    if all(item["status"] == "unsupported_duration" for item in parts):
        return [3, 3, 3, 3], "unsupported_duration"
    check(all(r["status"] in ("ok", "insufficient_evidence") for r in parts), "分支不可用")
    v = from_outputs(condition, *parts)
    t = top(v.teacher)
    decision = choose(v, policy())
    if t == ABSTAIN:
        check(decision.label is None, "缺少教师输出时未弃判")
        return [3, 3, 3, 3], decision.rule
    # Preserve C's polar-to-neutral review in all four variants.
    base = review(v, policy(), variant="conflict", guard="protected")["label"]
    sound = crossing = base
    if base != t:
        silent = condition == "no_audio" or "audio" not in v.light_seen or "audio" not in v.teacher_seen
        if silent and not robust_without_audio(v, base):
            sound = t
        if t == NEG and base == POS:
            acc, macro = negative_to_positive_gains(v, policy())
            if acc <= 0.0 or macro <= 0.0:
                crossing = t
    both = t if t in (sound, crossing) else base
    check(both == decision.index, "双保护消融与原始 C2 决策不一致")
    return [base, sound, crossing, both], decision.rule


class PairedReplay:
    def __init__(self, study):
        self.counts = {}
        self.samples = []
        self.sealed = Counter()
        replay = study / "24_C2_封存分数复算" / "private" / "five_c2_replay.jsonl"
        with replay.open(encoding="utf-8") as f:
            for row in map(json.loads, f):
                for condition, item in row["views"].items():
                    self.sealed[row["dataset"], row["sha256"], condition, item["C2"], item["rule"]] += 1

    def add(self, name, cond, truth, decisions):
        group = self.counts.setdefault((name, cond), Counter())
        group[(truth, *decisions)] += 1

    def add_sample(self, name, truth, views):
        row = [name, truth, [views[k] for k in CONDITIONS]]
        self.samples.append(json.dumps(row, allow_nan=False, separators=(",", ":")).encode())

    def sample_bytes(self):
        # Preserve pairing over conditions, exclude filenames and original order.
        return b"".join(row + b"\n" for row in sorted(self.samples, key=lambda x: sha256(x).digest()))

    def historical(self, archive, name, records):
        # Join on dataset + clip ID + condition. A few different records share
        # media bytes. A hash alone is not a unique identity for this study.
        joined = {}
        for r in records:
            by_view = joined.setdefault(r["clip_id"], {})
            check(r["condition"] not in by_view, "历史记录重复")
            by_view[r["condition"]] = r
        for key, conditions in joined.items():
            check(set(conditions) == set(CONDITIONS), "历史输入条件不全")
            sample = json.loads(archive.read(f"output/raw/{name}/clips/{key}.json"))
            check((sample["id"], sample["dataset"]) == (key, name), "原始记录不匹配")
            views = {}
            truth = int(conditions["complete"]["truth"])
            for cond, r in conditions.items():
                check(int(r["truth"]) == truth, "同片标注不一致")
                check(r["sha256"] == sample["sha256"], "原片校验失败")
                arms = sample["views"][cond]["arms"]
                decisions, rule = variants(cond, arms)
                views[cond] = compact(arms, decisions, rule)
                label = (*LABELS, None)[decisions[-1]]
                identity = (name, r["sha256"], cond, label, rule)
                check(self.sealed[identity] > 0 and int(r["C"]) == decisions[0], "原 C 或 C2 复算不一致")
                self.sealed[identity] -= 1
                self.add(name, cond, truth, decisions)
            self.add_sample(name, truth, views)

    def emotiontalk(self, archive):
        with ZipFile(archive) as z:
            labels = json.loads(z.read("gold.json"))
            sample_ids = set()
            with z.open("test/predictions.jsonl") as stream:
                for p in map(json.loads, stream):
                    check(p["id"] not in sample_ids and set(p["views"]) == set(CONDITIONS), "复测输入不完整")
                    sample_ids.add(p["id"])
                    views = {}
                    for cond, view in p["views"].items():
                        decisions, rule = variants(cond, view["parts"])
                        check(decisions[0] == LABELS.index(view["C"]) and rule == view["rule"]
                              and decisions[-1] == LABELS.index(view["C2"]), "原片复测结果不一致")
                        self.add("emotiontalk", cond, LABELS.index(labels[p["id"]]["truth"]), decisions)
                        views[cond] = compact(view["parts"], decisions, rule)
                    self.add_sample("emotiontalk", LABELS.index(labels[p["id"]]["truth"]), views)
            check(sample_ids == set(labels) and len(labels) == 500, "五组同测名单不一致")

    def attach(self, data):
        check(not any(self.sealed.values()), "有遗漏的封存记录")
        for dataset, corpus in data["corpora"].items():
            for cond, view in corpus["views"].items():
                bins = self.counts[dataset, cond]
                view["routes"] = [[*values, count] for values, count in sorted(bins.items())]
