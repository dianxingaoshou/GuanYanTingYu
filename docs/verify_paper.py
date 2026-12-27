"""教师指南的只读示例。项目根目录执行 py -3.12 -B -S -m docs.verify_paper。

从匿名分支分数重建方法对照与转写对照。先预测，再取真值计分，最后
读取 CSV 核对。无需原始音视频，不估计依赖私有来源分组的置信区间。
"""
from collections import defaultdict
import csv
import gzip
from hashlib import sha256
import json
import math

from emotion_assistant.c2 import policy
from emotion_assistant.c2.frozen.light_mer_directional import from_outputs, review, top
from emotion_assistant.evaluation import CONDITIONS, LABELS, check, metrics
from emotion_assistant.light_mer_legacy_fusion import combine, protect_neutral
from scripts.check_release import SCORES, SCORE_SHA, unpack
from scripts.paper.light_mer_signed import Proposal, allocate, propose
from scripts.paper.light_mer_textless import classify
from scripts.replay_rules import variants

PAPER = SCORES.parent / "paper"
HISTORY = "6a7efe9579387653da5562793384d9653698f77a3eb38db43df9fd645089ca76"
FIRST = "c604949328b50082a7f965ae642c2eebd1885916f73f5c5a76a3845381b27d7d"
BASE = ("L", "T", "HT", "C")
MAIN = (*BASE, "C2")
POST = ("H", "LH", "LT", "LHT", "A", "B_wo_L", "B")
ALL = (*MAIN, *POST, "G", "D", "F", "F2R", "F2", "F2B")
PROTOCOLS = {
    "历史五套固定转写": ("ref", ALL), "中文两套本机转写回放": ("asr", ALL),
    "EmotionTalk 冻结首测": ("first", BASE), "EmotionTalk 探索性复测": ("repeat", MAIN),
    "EmotionTalk 事后补算": ("repeat", POST),
}
CHINESE = ("simsv2", "mer2023")
SCOPES = {
    "五套等权": (*CHINESE, "sims", "mosi", "mosei"),
    "中文两套等权": CHINESE, "两套等权": CHINESE, "CH-SIMS v1": ("sims",),
    "CH-SIMS v2": ("simsv2",), "MER2023": ("mer2023",), "MER 2023": ("mer2023",),
    "MOSI": ("mosi",), "MOSEI": ("mosei",),
    "首测子集": ("emotiontalk",), "含复测子集": ("emotiontalk",),
}
VIEWS = {
    "四项平均": CONDITIONS, "四项均值": CONDITIONS, "完整": ("complete",),
    "缺文本": ("no_text",), "缺画面": ("no_visual",), "缺音频": ("no_audio",),
    "两项均值（完整、缺画面）": ("complete", "no_visual"),
}
FIELDS = ("accuracy", "macro_f1", "negative_recall", "neutral_recall",
          "positive_recall", "neutral_precision")


def verified(path, digest):
    data = gzip.decompress(path.read_bytes())
    check(sha256(data).hexdigest() == digest, f"{path.name} 内容与封存版本不一致")
    return data


def batches():
    """同一语段保持行序。两种转写仅在完整、缺画面时使用不同分数。"""
    result = defaultdict(list)
    extra = iter(json.loads(verified(PAPER / "history-extra.json.gz", HISTORY)))
    for line in verified(SCORES, SCORE_SHA).splitlines():
        dataset, truth, views = json.loads(line)
        repeat = dataset == "emotiontalk"
        quality, asr = ([(None, None)] * 4, []) if repeat else next(extra)
        check(len(asr) == (2 if dataset in CHINESE else 0), "转写视图数量不符")
        for condition, record, q in zip(CONDITIONS, views, quality, strict=True):
            # 只取三路分数和两个可用性掩码，丢弃原 C、C2 的结果与规则名。
            scores = record[:5] if record else None
            result["repeat" if repeat else "ref", dataset, condition].append((truth, scores, q))
            if asr:
                if condition in ("complete", "no_visual"):
                    other = asr[0 if condition == "complete" else 1]
                    scores, q = other[:5], other[5:]
                result["asr", dataset, condition].append((truth, scores, q))
    check(next(extra, None) is None, "历史补充记录未用完")
    first = json.loads(verified(PAPER / "first-test.json.gz", FIRST))
    for truth, views in first:
        for c, scores in zip(CONDITIONS, views, strict=True):
            result["first", "emotiontalk", c].append((truth, scores, (None, None)))
    return result


def mean(a, b):
    return tuple((x + y) / 2 for x, y in zip(a, b, strict=True)) if a and b else a


def winner(scores, prefer):
    """并列时优先保留原分支的判断。3 代表弃判。"""
    if scores is None:
        return 3
    return max(range(3), key=lambda i: (scores[i], i == prefer))


def predict(protocol, condition, scores, quality, textless, signed):
    if scores is None:
        check(protocol == "ref", "超长片段应只出现在历史回放")
        return dict.fromkeys(ALL, 3), Proposal(3, 3, 3, "unsupported_duration")
    l, h, t, mask_l, mask_t = scores
    arms = {"L": unpack(l, mask_l), "H": unpack(h, mask_l), "T": unpack(t, mask_t)}
    v = from_outputs(condition, arms["L"], arms["H"], arms["T"],
                     mass=quality[0], face_fraction=quality[1])
    light, head, teacher = top(v.light), top(v.head), top(v.teacher)
    result = dict(L=light, T=teacher, HT=v.ht)
    if protocol == "first":
        result["C"] = review(v, policy(), variant="conflict")["label"]
        return result, None

    rules, _ = variants(condition, arms)
    lh = mean(v.head, v.light)
    result.update(
        H=head, LH=winner(lh, head), LT=winner(mean(v.light, v.teacher), light),
        LHT=winner(mean(lh, v.teacher), winner(lh, head)),
        A=v.ht if condition == "no_audio" else teacher,
        B_wo_L=v.ht if v.teacher and v.head and head == v.ht else teacher,
        B=v.b, C=rules[0], C2=rules[-1],
    )
    if protocol == "repeat":
        return result, None

    blend = combine(arms["H"], arms["T"], condition, {"pooled_weight": 0.5})
    neutral = protect_neutral(blend, arms["L"], arms["H"], 0.5).get("label")
    proposal = propose(v, policy(), textless, signed)
    result.update(
        G=LABELS.index(neutral) if neutral in LABELS else 3,
        D=review(v, policy(), variant="quality")["label"],
        F=classify(v, policy(), textless)["label"], F2R=proposal.base, F2=proposal.single,
    )
    return result, proposal


def calculate():
    textless = json.loads((PAPER / "textless-policy.json").read_text(encoding="utf-8"))
    signed = json.loads((PAPER / "signed-policy.json").read_text(encoding="utf-8"))
    cells, paired = {}, {}
    for (protocol, dataset, condition), rows in batches().items():
        votes = [predict(protocol, condition, s, q, textless, signed) for _, s, q in rows]
        if protocol in ("ref", "asr"):
            # F2B 只在同一批次、同一数据集、同一输入条件内按分数分配名额。
            chosen = allocate([prop for _, prop in votes])
            for (labels, _), label in zip(votes, chosen, strict=True):
                labels["F2B"] = label
        for method in votes[0][0]:
            key = protocol, dataset, condition, method
            matrix = [[0] * 4 for _ in LABELS]
            points = []
            for (y, _, _), (labels, _) in zip(rows, votes, strict=True):
                output = labels[method]
                matrix[y][output] += 1
                points.append((y, output))
            cells[key] = metrics(matrix)
            paired[key] = points
    return cells, paired


def keys(scope, view):
    return [(d, c) for d in SCOPES[scope] for c in VIEWS[view]]


def average(cells, protocol, scope, view, method):
    group = [cells[protocol, d, c, method] for d, c in keys(scope, view)]
    return [math.fsum(g[k] for g in group) * 100 / len(group) for k in FIELDS]


def deltas(paired, scope, view, method):
    counts = [0] * 9
    for d, c in keys(scope, view):
        ref = paired["ref", d, c, method]
        asr = paired["asr", d, c, method]
        for (truth, old), (same, new) in zip(ref, asr, strict=True):
            check(truth == same, "两种转写的样本未对齐")
            counts[0] += 1
            if new == old:
                continue
            counts[1] += 1
            counts[2] += new == truth
            counts[3] += old == truth
            counts[4] += new != truth and old != truth
            net = int(new == truth) - int(old == truth)
            counts[5] += net
            counts[6 + truth] += net
    return counts


def records(name, length, width, key_columns):
    seen = set()
    with (PAPER / name).open(encoding="utf-8-sig", newline="") as src:
        reader = csv.reader(src)
        check(len(next(reader)) == width, f"{name} 列数变化")
        for row in reader:
            key = tuple(row[:key_columns])
            check(len(row) == width and key not in seen, f"{name} 重复或缺列 {key}")
            seen.add(key)
            yield row
    check(len(seen) == length, f"{name} 行数不一致")


def compare(actual, stored, key):
    # CSV 百分数保留六位小数。按未舍入分数先作差，再比较。
    for a, b in zip(actual, stored, strict=True):
        check(abs(a - float(b)) <= 0.00000051, f"{key} 计算值 {a} 与表中 {b} 不一致")


def verify(cells, paired):
    def count(protocol, scope):
        return sum(len(paired[protocol, d, "complete", "L"]) for d in SCOPES[scope])

    for row in records("paper-comparisons.csv", 980, 14, 5):
        batch, scope, n, view, method = row[:5]
        protocol, allowed = PROTOCOLS[batch]
        check(method in allowed and count(protocol, scope) == int(n), f"批次或样本数异常 {row[:5]}")
        score = average(cells, protocol, scope, view, method)
        light = average(cells, protocol, scope, view, "L")
        diff = [score[i] - light[i] for i in (0, 1)]
        compare(score[:2] + diff + score[2:], row[6:], row[:5])

    for row in records("paper-asr.csv", 108, 23, 3):
        scope, view, method, n = row[:4]
        check(count("asr", scope) == int(n), f"配对样本数异常 {row[:3]}")
        ref = average(cells, "ref", scope, view, method)
        asr = average(cells, "asr", scope, view, method)
        for i, start in enumerate((4, 9)):
            compare((ref[i], asr[i], asr[i] - ref[i]), row[start:start + 3], row[:3])
        check(deltas(paired, scope, view, method) == list(map(int, row[14:])),
              f"配对计数不一致 {row[:3]}")


def main():
    cells, paired = calculate()
    check(len(cells) == 568, "实验组合数变化")
    verify(cells, paired)
    print("通过 980 行方法对照和 108 行转写对照的指标与计数检查。")
    for protocol, scope in (("ref", "五套等权"), ("first", "含复测子集"), ("repeat", "首测子集")):
        methods = BASE if protocol == "first" else MAIN
        for m in methods:
            acc, f1, *_ = average(cells, protocol, scope, "四项平均", m)
            print(f"{scope} {m:2}  准确率 {acc:.2f}%  Macro-F1 {f1:.2f}%")
    print("转写表的 95% 区间来自原实验，未重新估计。")


if __name__ == "__main__":
    main()
