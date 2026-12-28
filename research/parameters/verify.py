"""Read-only parameter audit. Run with Python 3.12, no packages or network required."""
import gzip
import hashlib
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RUNTIME = ROOT / "research" / "runtime"
PAPER = ROOT / "research" / "paper"


def check(condition, name):
    if not condition:
        raise ValueError(f"参数核对失败，位置为 {name}")


def read(path):
    return json.loads(path.read_bytes())


def compare(row, original, keys, label):
    for key in keys.split():
        check(row[key] == original[key], f"{label}.{key}")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def packaged(row, registry):
    path = ROOT / row["packed"]
    check(path.parent == RUNTIME, row["packed"])
    entry = registry[row["sha256"]]
    check(entry["file"] == path.name, path.name)
    raw = gzip.decompress(path.read_bytes())
    check(len(raw) == entry["bytes"] and sha(raw) == row["sha256"], path.name)
    return json.loads(raw)


def check_sources(registry):
    def visit(obj):
        if isinstance(obj, list):
            return sum(map(visit, obj))
        if not isinstance(obj, dict):
            return 0
        if "model_file" in obj:
            src = registry[obj["sha256"]]
            check(Path(src["path"]).name == obj["model_file"], obj["model_file"])
            if "url" in obj:
                compare(obj, src, "url", obj["model_file"])
            return 1
        return sum(map(visit, obj.values()))

    return visit(read(HERE / "backbones.json"))


def check_h(h, registry, grid):
    model = packaged(h, registry)
    compare(h, model, "labels blocks version input_dimension training_conditions "
            "development_conditions training_sources development_sources intercepts", "H")
    compare(h["selected"], model["selected"], "architecture C consistency_weight parameters", "H.selected")
    check(model["model_sha256"] == read(HERE / "backbones.json")["Light-MER"]["checkpoint"]["sha256"],
          "H / Light-MER")
    dim = h["input_dimension"]
    check(len(model["coefficients"]) == len(h["intercepts"]) == 3
          and all(len(r) == dim for r in model["coefficients"])
          and h["selected"]["parameters"] == 3 * (dim + 1), "H.shape")
    check(h["validation_macro_f1"] == model["selected"]["dev"]["cell_mean"]["macro_f1"], "H.dev")
    check(h["validation_clips"] == grid["dev_clips"] and h["development_conditions"] == grid["dev_rows"]
          and h["train_clips"] * 4 == h["training_conditions"], "H.clips")
    check(h["feature_candidates"] == grid["rows"] and h["C_candidates"] == grid["C_H"], "H.grid")
    sizes = h["size_comparison"]["sizes"]
    check(set(sizes) == {"156", "312"}, "H.sizes")
    for n, record in sizes.items():
        candidates = [(score, grid["rows"][i], grid["C_H"][j])
                      for i, row in enumerate(grid[n]) for j, score in enumerate(row)]
        check(len(candidates) == record["n_candidates"] == 16, f"H.grid.{n}")
        check(max(candidates) == (record["best_macro_f1_percent"], record["feature_choice"], record["C"]),
              f"H.best.{n}")
    for candidate in model["development_candidates"]:
        name = "all_consistency_0.2" if candidate["consistency_weight"] else candidate["architecture"]
        if name == "joint" and candidate["blocks"] == ["fused"]:
            name = "fused"  # Alias in the paper selection table.
        ref = grid["312"][grid["rows"].index(name)][grid["C_H"].index(candidate["C"])]
        check(abs(100 * candidate["dev"]["cell_mean"]["macro_f1"] - ref) < 1e-7, f"H.score.{name}")
    return h["selected"]["parameters"]


def check_t(t, registry, grid):
    model = packaged(t["weights_archive"], registry)
    check(t["labels"] == model["labels"] and t["validation_clips"] == grid["valid_clips"], "T.labels")
    check(set(t["heads"]) == set(model["heads"]) == set("1234567"), "T.masks")
    check(t["fitting"]["teacher_weight_candidates"] == grid["rho"], "T.rho")
    total = count = 0
    for key, group in t["heads"].items():
        ref = model["heads"][key]
        compare(group, ref, "teacher_weight confidence_threshold", f"T.{key}")
        check(sum(t["mask_bits"][m] for m in group["modalities"]) == int(key), f"T.mask.{key}")
        rho = group["teacher_weight"]
        check(group["desktop_weight"] == 1 - rho and grid[key][grid["rho"].index(rho)] == max(grid[key]),
              f"T.rho.{key}")
        for branch in ("desktop", "teacher"):
            head = group[branch]
            src = ref["heads"][branch]
            name = f"T.{key}.{branch}"
            compare(head, src, "features C temperature neutral_shift bias training_rows", name)
            dim = head["input_dimension"]
            check(len(src["weights"]) == len(head["bias"]) == 3
                  and all(len(r) == dim for r in src["weights"]), name + ".shape")
            check(head["parameter_count"] == 3 * (dim + 1), name + ".count")
            total += head["parameter_count"]
            count += 1
    check(count == t["head_count"] == 14 and total == t["learned_linear_parameters"], "T.total")
    return total


def check_fusion(f):
    risk = f["risk_calibration"]
    orig = read(ROOT / risk["file"])
    compare(risk, orig, "version limits macro_weight poststrat moments", "C")
    for name, item in {"teacher_model": risk["teacher_model"], **risk["residuals"]}.items():
        source = orig[name] if name == "teacher_model" else orig["residuals"][name]
        check(item["bias"] == source["bias"] and item["outputs"] == len(source["weights"])
              and all(len(r) == item["input_dim"] for r in source["weights"]), name)
    for name in ("C", "D"):
        rule = f[name]
        check(rule["teacher_right_limit"] == orig["limits"][rule["guard"]][rule["review"]], name)
    for name, row in f["linear_mix_when_available"].items():
        check(set(row["weights"]) == set(name) and math.isclose(sum(row["weights"].values()), 1), name)
    textless = read(ROOT / f["F"]["profile"])
    compare(f["F"], textless, "epsilon n anchors", "F")
    check(f["F"]["band"] == textless["bands"]["F"] and f["F"]["all_bands"] == textless["bands"], "F.bands")
    compare(f["F"]["audio"], textless["audio"], "policy weight band intercept", "F.audio")
    compare(f["F2R"], read(ROOT / f["F2R"]["profile"]), "alpha by_polarity", "F2R")


def check_auxiliary():
    aux = read(HERE / "auxiliary.json")
    entries = [*aux["auxiliary_assets"].values(), aux["chsims_foundation_v1"], aux["chsims_adaptive_v2"]]
    paths = [(ROOT / aux["assets_directory"] / e["file"], e) for e in entries if "file" in e]
    guard = aux["qwen_review_guard_targeted_complete"]
    paths.append((ROOT / guard["file"], guard))
    for path, entry in paths:
        raw = path.read_bytes()
        if path.suffix == ".json":
            raw = raw.replace(b"\r\n", b"\n")
        check(sha(raw) == entry["sha256"], path.name)
    return len(paths)


def check_examples():
    # The README examples are 1-based physical lines of the existing anonymized archive.
    examples = {149: (1, 2), 655: (0, 0)}
    with gzip.open(ROOT / "research/branch-scores-v1.jsonl.gz", "rt", encoding="utf-8") as records:
        for line, raw in enumerate(records, 1):
            if line not in examples:
                continue
            dataset, label, views = json.loads(raw)
            light, head, teacher, lm, tm, c, c2, rule = views[3]
            truth, retained = examples.pop(line)
            name = f"example.{line}"
            check(dataset == "mosei" and label == truth and lm == tm == 6, name)
            check(c == 1 and c2 == retained and rule == "keep_no_audio", name)
            for branch, expected in ((light, retained), (head, c)):
                mix = [(a + b) / 2 for a, b in zip(branch, teacher, strict=True)]
                check(all(mix[expected] > p for i, p in enumerate(mix) if i != expected), name)
            if not examples:
                break
    check(not examples, "examples")


def check_history():
    # Original historical checkpoints are intentionally not required or loaded.
    early = HERE / "early"
    files = sorted(early.glob("*.json"))
    for path in files:
        check(read(path)["scope"] == "historical_experiments_only", path.name)
    variants = read(early / "student-routing.json")["variants"]
    check(len(variants) == 5 and all(len({r["seed"] for r in v["runs"]}) == 3 for v in variants.values()),
          "student.runs")
    masks = read(early / "teacher-studies.json")["teacher_refinement"]["masks"]
    check(len(masks) == 7 and all(len(v["heads"]) == 3 for v in masks.values()), "early.refinement")
    arms = read(early / "cmma-studies.json")["hard_examples"]["arms"]
    check(len(arms) == 12 and all(k + "_no_qwen" in arms for k in arms if not k.endswith("_no_qwen")),
          "early.pairs")
    return len(files)


def main():
    registry = {entry["sha256"]: entry for entry in read(RUNTIME / "index.json")}
    sources = check_sources(registry)
    heads = read(HERE / "heads.json")
    grid = read(PAPER / "branch-selection.json")
    h = check_h(heads["H"], registry, grid["H"])
    t = check_t(heads["T"], registry, grid["T"])
    fusion = read(HERE / "fusion.json")
    check(heads["H"]["labels"] == heads["T"]["labels"] == fusion["class_order"], "labels")
    check_fusion(fusion)
    aux = check_auxiliary()
    check_examples()
    history = check_history()
    print(f"通过 | 外部文件索引 {sources} 项 | H {h:,} 个参数 | T 7 组 14 个头，共 {t:,} 个线性参数")
    print(f"通过 | 选型表、融合校准、2 条示例和 {aux} 份随附文件 | 早期记录 {history} 份（仅结构和计数）")


if __name__ == "__main__":
    main()
