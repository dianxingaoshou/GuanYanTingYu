"""Checks independent of the original datasets, GPU and network."""
from copy import deepcopy
import json
from statistics import mean

import pytest

from emotion_assistant import evaluation
from emotion_assistant.c2 import LABELS, classify
from emotion_assistant.c2.explanation import explain
from emotion_assistant.decision_view import demo_decisions, file_decisions
from emotion_assistant.demo_catalog import load_catalog
from emotion_assistant.evaluation import ARMS, load_benchmark, metrics, validate
from emotion_assistant.research_view import document


@pytest.mark.parametrize("external,n,correct,lost,changed,scores", [
    (False, 7247, 150, 278, 494, (69.442543, 59.860341, 70.292301, 75.114684)),
    (True, 500, 38, 7, 49, (72.3, 43.584748, 73.32811, 81.310096)),
])
def test_archived_equal_cell_means_and_paired_counts(external, n, correct, lost, changed, scores):
    data = load_benchmark()
    corpora = [d for name, d in data["corpora"].items() if (name == "emotiontalk") == external]
    cells = [item for d in corpora for item in d["views"].values()]
    assert len(cells) == (4 if external else 20)
    assert sum(d["n"] for d in corpora) == n
    measured = [metrics(item["cm"]["C2"]) for item in cells]
    assert [100 * mean(row[key] for row in measured) for key in
            ("accuracy", "macro_f1", "weighted_f1", "negative_recall")] == pytest.approx(scores)
    assert tuple(map(sum, zip(*(item["pair"]["C"] for item in cells)))) == (changed, correct, lost)
    for arm in ARMS:
        rows = [row for item in cells for row in item["cm"][arm]]
        assert sum(map(sum, rows)) == n * 4
        # L and HT also abstained on four silent MER cases and four
        # MOSEI cases without text. Never copy coverage across models.
        historical = 20 if arm in ("L", "HT") else 12
        assert sum(row[3] for row in rows) == (0 if external else historical)
    if external:
        lo, hi = corpora[0]["intervals"]["mean"]["C"]["macro_f1"]
        assert lo < 0 < hi
        assert [sum(row) for row in cells[0]["cm"]["C2"]] == [416, 59, 25]


def test_abstention_is_a_missed_label_and_an_empty_class_is_zero():
    record = metrics([[5, 0, 0, 5], [0, 10, 0, 0], [0, 0, 0, 0]])
    assert record["accuracy"] == record["coverage"] == .75
    assert record["negative_precision"] == 1 and record["negative_recall"] == .5
    assert record["positive_f1"] == 0 and record["macro_f1"] == pytest.approx(5/9)


def test_damaged_benchmark_is_rejected(tmp_path, monkeypatch):
    source = load_benchmark()
    for what in ("truth", "pair", "negative", "timing", "interval", "route"):
        data = deepcopy(source)
        record = data["corpora"]["emotiontalk"]
        case = record["views"]["no_visual"]
        if what == "truth":
            case["cm"]["L"][0][0] += 1
        elif what == "pair":
            case["pair"]["T"][2] += 1
        elif what == "negative":
            case["cm"]["T"][0][2] = -2
        elif what == "timing":
            record["timing"]["joint"]["p95_seconds"] = 0
        elif what == "route":
            case["routes"][0][-1] += 1
        else:
            record["intervals"]["mean"]["C"]["accuracy"] = [.3, .1]
        with pytest.raises(ValueError):
            validate(data)
    modified = tmp_path/"changed.json"
    modified.write_bytes(evaluation.TARGET.read_bytes()+b"\n")
    monkeypatch.setattr(evaluation, "TARGET", modified)
    with pytest.raises(ValueError, match="校验"):
        load_benchmark()


def branch(*p):
    return {"status":"ok", "label": LABELS[p.index(max(p))],
            "scores":dict(zip(LABELS, p)), "used_modalities":["visual", "text"],
            "filename":"person.mp4", "transcript":"private"}


def test_missing_audio_guard_stops_before_crossing_and_keeps_inputs_private():
    clip = classify("no_audio", branch(.4, .1, .5), branch(.01, .01, .98), branch(.7, .2, .1))
    replay = explain(clip)
    assert replay["rule"] == "keep_no_audio_polarity"
    assert len(replay["gates"]) == 1
    gate = replay["gates"][0]
    assert gate["key"] == "no_audio" and not gate["passed"] and gate["lt"] < 0 < gate["ht"]
    assert replay["candidate"] == "positive" and replay["source"] == "T"
    assert "private" not in json.dumps(clip)
    clip.update(transcript="private", path="person.mp4")
    result = file_decisions(clip)
    assert not result["masks"] and "private" not in json.dumps(result) and "person.mp4" not in json.dumps(result)
    clip["fusion"]["rule"] = "unchanged"
    with pytest.raises(ValueError, match="不一致"):
        explain(clip)


def test_neutral_gate_and_unavailable_teacher():
    candidate = branch(.05, .89, .06)
    head = branch(.01, .98, .01)
    kept = explain(classify("no_audio", candidate, head, branch(.87, .03, .10)))
    assert kept["rule"] == "keep_neutral_review" and len(kept["gates"]) == 1
    passed = explain(classify("no_audio", candidate, head, branch(.52, .3, .18)))
    assert [g["key"] for g in passed["gates"]] == ["neutral", "no_audio"]
    assert all(g["passed"] for g in passed["gates"])
    abstain = classify("no_audio", candidate, head, {"status":"insufficient_evidence"})
    assert not explain(abstain)["gates"] and explain(abstain)["label"] is None
    with pytest.raises(ValueError):
        explain(dict(abstain, scores=candidate["scores"]))
    # Old exports show labels only. They cannot be passed off as a verified replay.
    abstain.pop("decision_inputs")
    assert not explain(abstain)["verified"] and explain(abstain)["branches"]["H"]["scores"] is None


def test_every_published_decision_matches_the_selected_score_and_channel_mask():
    clips, errors = load_catalog()
    assert not errors and len(clips) == 6
    seen = 0
    for clip in clips:
        trace = demo_decisions(clip, clip.steps[1])
        assert trace["index"] == 1 and len(trace["masks"]) == 3
        assert not any(k in json.dumps(trace) for k in ('"transcript"', '"path"', '"user"'))
        for r in trace["timepoints"]+trace["masks"]:
            seen += 1
            assert r["verified"] and set(r["probes"]) <= set(r["used"])
            if r["condition"] != "complete":
                assert r["condition"].removeprefix("no_") not in r["used"]
            supporting = r["branches"][r["source"]]
            assert supporting["label"] == r["label"]
            assert supporting["scores"][LABELS.index(r["label"])] == pytest.approx(r["score"])
            expected = [(a+b)/2 for a, b in zip(r["branches"]["H"]["scores"], r["branches"]["T"]["scores"])]
            assert r["branches"]["HT"]["scores"] == pytest.approx(expected)
    assert seen == 52
    assert not explain(clips[3].final)["gates"][-1]["passed"]
    assert explain(clips[5].final)["gates"][-1]["passed"]


def test_embedded_payload_is_not_markup():
    attack = "</script><script>throw 123</script>"
    html = document("decision", {"title":attack})
    assert attack not in html and r"\u003c/script>" in html and "connect-src 'none'" in html
