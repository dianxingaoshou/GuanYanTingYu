"""Check a downloaded release without a GPU, source studies, devices or a network."""
from collections import Counter
import gzip
from hashlib import sha256
import json
import math

from emotion_assistant.c2.explanation import replay
from emotion_assistant.c2.frozen.light_mer_directional import from_outputs, top
from emotion_assistant.demo_catalog import load_catalog, SAMPLES
from emotion_assistant.evaluation import (
    ARMS, CONDITIONS, LABELS, TARGET, check, load_benchmark, metrics,
)
from .replay_rules import MODALITIES, variants
from .prepare_c2 import index, packaged

SCORES = TARGET.with_name("branch-scores-v1.jsonl.gz")
SCORE_SHA = "e4a053fb8543b69c644e15a9093edb59f45224c19d1f78763d7d58d59d0ce92e"


def unpack(scores, mask):
    check(type(mask) is int and 0 <= mask < 8, "输入掩码不合法")
    if scores is None:
        check(mask == 0, "无分数的分支带有输入")
        return {"status": "insufficient_evidence"}
    check(isinstance(scores, list) and len(scores) == 3 and mask > 0 and
          all(type(x) in (float, int) and math.isfinite(x) and 0 <= x <= 1 for x in scores),
          "分支分数不合法")
    return {"status": "ok", "scores": dict(zip(LABELS, scores)),
            "label": LABELS[top(scores)],
            "used_modalities": [m for i, m in enumerate(MODALITIES) if mask & (1 << i)]}


def classify_view(condition, record):
    """Reference labels never enter the decision path."""
    if record is None:
        return [3] * len(ARMS), [3] * 4
    light, head, teacher, seen_l, seen_t, base, final, rule = record
    parts = {"L": unpack(light, seen_l), "H": unpack(head, seen_l), "T": unpack(teacher, seen_t)}
    decisions, chosen = variants(condition, parts)
    check((decisions[0], decisions[3], chosen) == (base, final, rule), "C / C2 复算不一致")
    view = from_outputs(condition, parts["L"], parts["H"], parts["T"])
    return [top(view.light), top(view.teacher), view.ht, decisions[0], decisions[3]], decisions


def audit_scores(db, path=SCORES):
    """Independently rebuild every matrix, paired count and intervention bin."""
    with gzip.open(path, "rb") as f:
        raw = f.read(32 * 1024**2)
        check(not f.read(1) and sha256(raw).hexdigest() == SCORE_SHA, "请恢复随版本提供的分支分数")
    bins = {(key, cond): Counter() for key in db for cond in CONDITIONS}
    totals = Counter()
    for row in raw.splitlines():
        name, truth, views = json.loads(row)
        check(name in db and type(truth) is int and 0 <= truth < 3, "数据集或真值异常")
        totals[name] += 1
        for condition, record in zip(CONDITIONS, views, strict=True):
            check(record is not None or name == "mosei", "未预期的超长片段")
            models, rules = classify_view(condition, record)
            bins[name, condition][truth, tuple(models), tuple(rules)] += 1
    check(totals == {k: d["n"] for k, d in db.items()}, "片段数不一致")
    for (name, cond), counts in bins.items():
        expected = db[name]["views"][cond]
        cm = {a: [[0] * 4 for _ in LABELS] for a in ARMS}
        pair = {a: [0, 0, 0] for a in ARMS[:-1]}
        routes = Counter()
        for (truth, models, rules), n in counts.items():
            for arm, pred in zip(ARMS, models, strict=True):
                cm[arm][truth][pred] += n
                if pred != models[-1]:
                    pair[arm][0] += n
                    pair[arm][1] += n * (truth == models[-1])
                    pair[arm][2] += n * (truth == pred)
            routes[(truth, *rules)] += n
        actual = [[*values, n] for values, n in sorted(routes.items())]
        for part, computed in (("cm", cm), ("pair", pair), ("routes", actual)):
            check(computed == expected[part], f"{name} {cond} {part} 与汇总表不一致")
    return sum(totals.values()) * len(CONDITIONS)


def summary(db):
    for key, title in ((False, "历史五套"), (True, "EmotionTalk")):
        cells = [view for name, data in db.items() if (name == "emotiontalk") == key
                 for view in data["views"].values()]
        scores = [metrics(v["cm"]["C2"]) for v in cells]
        values = [sum(s[k] for s in scores) / len(cells)
                  for k in ("accuracy", "macro_f1", "negative_recall")]
        net = sum(v["pair"]["C"][1] - v["pair"]["C"][2] for v in cells)
        print(f"{title}   准确率 {values[0]:.2%}   Macro-F1 {values[1]:.2%}   "
              f"负向召回 {values[2]:.2%}   相对原 C 净命中 {net:+d} 次")


def main():
    bundled = [item for item in index() if "file" in item]
    for item in bundled:
        packaged(item)
    print(f"通过 {len(bundled)} 份随附参数及模型清单校验。")
    clips, errors = load_catalog()
    check(not errors and len(clips) == len(SAMPLES), "样例未通过校验 " + "、".join(errors))
    points = 0
    for clip in clips:
        for value in (*clip.steps, *clip.comparisons.values()):
            check(replay(value) is not None, f"{clip.title} 缺少决策输入")
        points += len(clip.steps)
    print(f"通过 {len(clips)} 条实测样例，{points} 个时间点，{len(clips)*len(CONDITIONS)} 组整段对照。")
    db = load_benchmark()["corpora"]
    n = audit_scores(db)
    cells = len(db) * len(CONDITIONS)
    print(f"通过 {n:,} 次封存分数复算，{cells*len(ARMS)} 个混淆矩阵，{cells*4} 组规则实验。")
    summary(db)


if __name__ == "__main__":
    main()
