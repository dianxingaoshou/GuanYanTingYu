"""Export anonymized decision inputs from the original archives (maintainers only).

No media, clip/speaker identifiers, utterances, access credentials or local paths
are written. The public reproduction command does not need these archives.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import csv
import gzip
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile

from emotion_assistant.evaluation import CONDITIONS, LABELS, check
from scripts.check_release import SCORES, SCORE_SHA
from scripts.replay_rules import MODALITIES, compact, variants


def encode(row):
    return json.dumps(row, separators=(",", ":"), allow_nan=False).encode("ascii")


def pack(data):
    return gzip.compress(encode(data) + b"\n", mtime=0)


def first_test(archive):
    grouped = defaultdict(dict)
    with ZipFile(archive) as z, z.open("tables/paired_points_private.csv") as raw:
        for r in csv.DictReader(io.TextIOWrapper(raw, encoding="utf-8-sig")):
            group = grouped[r["id"]]
            check(r["status"] == "ok" and r["condition"] not in group, "首测记录异常")
            scores = [[float(r[f"{a}_{k}"]) for k in LABELS] for a in ("L", "H", "T")]
            masks = [sum(1 << MODALITIES.index(m) for m in r[f"{a}_modalities"].split("+"))
                     for a in ("L", "T")]
            group[r["condition"]] = LABELS.index(r["truth"]), [*scores, *masks]
    check(len(grouped) == 1929, "首测样本数异常")
    rows = []
    for group in grouped.values():
        check(set(group) == set(CONDITIONS) and len({v[0] for v in group.values()}) == 1,
              "首测缺少输入条件或真值冲突")
        rows.append([group["complete"][0], [group[c][1] for c in CONDITIONS]])
    return sorted(rows, key=lambda r: hashlib.sha256(encode(r)).digest())


def quality(row):
    return [float(row[key]) if row[key] else None for key in ("mass", "face")]


def history(experiment, quality_dir):
    # An identical public score row may occur more than once. Consume each
    # occurrence once, even if different clips shared the same media hash.
    extra = defaultdict(list)
    with ZipFile(experiment) as z:
        for dataset in ("simsv2", "mer2023", "sims", "mosi", "mosei"):
            records = defaultdict(dict)
            with (quality_dir / f"{dataset}.csv").open(encoding="utf-8-sig", newline="") as f:
                for r in csv.DictReader(f):
                    keys = records[r["clip_id"]]
                    k = r["protocol"], r["condition"]
                    check(k not in keys, "输入记录重复")
                    keys[k] = r
            for clip, table in records.items():
                sample = json.loads(z.read(f"output/raw/{dataset}/clips/{clip}.json"))
                y = int(table["fixed", "complete"]["truth"])
                check(sample["id"] == clip and sample["dataset"] == dataset, "样本未对齐")
                check(all(r["sha256"] == sample["sha256"] and int(r["truth"]) == y
                          for r in table.values()), "同片转写协议或标签不一致")
                primary, evidence, asr = [], [], []
                for cond in CONDITIONS:
                    arms = sample["views"][cond]["arms"]
                    primary.append(compact(arms, *variants(cond, arms)))
                    evidence.append(quality(table["fixed", cond]))
                    if dataset in ("simsv2", "mer2023") and cond in ("complete", "no_visual"):
                        local = sample["views"]["asr_" + cond]["arms"]
                        # Omit the archived decisions. Recompute them at replay time.
                        values = compact(local, *variants(cond, local))
                        asr.append([*values[:5], *quality(table["desktop", cond])])
                extra[encode([dataset, y, primary])].append([evidence, asr])
    original = gzip.decompress(SCORES.read_bytes())
    check(hashlib.sha256(original).hexdigest() == SCORE_SHA, "主分数文件异常")
    result = []
    for line in original.splitlines():
        if json.loads(line)[0] != "emotiontalk":
            check(bool(extra.get(line)), "归档与公开的逐片分数不一致")
            result.append(extra[line].pop())
    check(len(result) == 7247 and not any(extra.values()), "历史分数遗漏")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--history", type=Path, required=True, help="Original results_full.zip")
    parser.add_argument("--quality", type=Path, required=True, help="Frozen directional CSV directory")
    parser.add_argument("--first", type=Path, required=True, help="Original ET_C_results_private.zip")
    parser.add_argument("--out", type=Path, required=True, help="New, empty directory")
    args = parser.parse_args()
    args.out.mkdir(exist_ok=True, parents=True)
    if any(args.out.iterdir()):
        parser.error("输出目录必须为空")
    for key, rows in (("history-extra", history(args.history, args.quality)),
                      ("first-test", first_test(args.first))):
        with (args.out / f"{key}.json.gz").open("xb") as out:
            out.write(pack(rows))
        print(key, len(rows), hashlib.sha256(encode(rows) + b"\n").hexdigest())


if __name__ == "__main__":
    main()
