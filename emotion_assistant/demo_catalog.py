"""Trusted local example replays. The media clock is the only playback clock."""
from __future__ import annotations

from bisect import bisect_right
from dataclasses import dataclass
from hashlib import sha256
import json
import math
from pathlib import Path

from .c2 import classify, LABELS, NAME, POLICY_SHA, ROUTE, RULE_TEXT
from .c2.explanation import replay
from .observation import CHANNELS, c2_packet
from .paths import DATA

REPLAY_SHA = "5e2dc0e5492df4d5b22da6c2a2d375ced24a783487f574834f16f7e7c7e331b3"
RAW_SHA = "2776ffa45589321fde5b918cc6b577c1d0560804589a812b9af15619b6ea3ffe"
SAMPLES = (
    ("simsv2", "video_0053_0049", "入伏之前"),
    ("simsv2", "video_0001_0009", "说到演讲"),
    ("simsv2", "aqgy5_0017_00035", "意外的惊喜"),
    ("mer2023", "sample_00001916", "一次选择"),
    ("simsv2", "test2_00018", "回国之后"),
    ("simsv2", "test1_00003", "微笑的眼睛"),
)
CORPORA = {"simsv2": "CH-SIMS v2", "mer2023": "MER 2023"}
CONDITIONS = {"complete": "全部输入", "no_audio": "去掉声音", "no_visual": "去掉画面", "no_text": "去掉文字"}


def _require(test):
    if not test:
        raise ValueError("样例与封存的实测结果不匹配")


def _probabilities(scores):
    return (isinstance(scores, dict) and set(scores) == set(LABELS)
            and all(type(x) in (float, int) and 0 <= x <= 1 for x in scores.values())
            and math.isclose(sum(scores.values()), 1., abs_tol=1e-4))


@dataclass(frozen=True)
class DemoClip:
    path: Path
    title: str
    corpus: str
    sha256: str
    duration: int
    waveform: tuple[int, ...]
    times: tuple[int, ...]
    steps: tuple[dict, ...]
    comparisons: dict[str, dict]

    @property
    def final(self):
        return self.steps[-1]

    @property
    def packet(self):
        return c2_packet(self.final, source="demo", end=self.duration / 1000)

    def at(self, position_ms):
        """Step only at observed boundaries. Seeking back removes later evidence."""
        index = bisect_right(self.times, position_ms) - 1
        return self.steps[index] if index >= 0 else None


def load_clip(dataset, key, title, directory=DATA / "demo"):
    record_file = directory / (key + ".json")
    _require(record_file.stat().st_size <= 256 * 1024)
    row = json.loads(record_file.read_bytes())
    _require((row["schema"], row["dataset"], row["id"], row["title"]) == (1, dataset, key, title))
    _require(row["model"] == NAME and row["policy_sha256"] == POLICY_SHA)
    _require(row["replay_sha256"] == REPLAY_SHA and row["archive_sha256"] == RAW_SHA)
    _require(row["media"] in (key + ".mp4", key + ".avi"))
    path = directory / row["media"]
    _require(path.resolve().parent == directory.resolve() and path.stat().st_size < 40 * 1024 * 1024)
    _require(sha256(path.read_bytes()).hexdigest() == row["sha256"])
    _require(sha256(row["reference"].encode()).hexdigest() == row["text_sha256"])

    comparisons = {}
    for condition in CONDITIONS:
        arms = row["branches"][condition]
        check = classify(condition, arms["L"], arms["H"], arms["T"])
        _require({"C2": check["label"], "rule": check["fusion"]["rule"]} == row["sealed"][condition])
        comparisons[condition] = check
    duration = row["duration_ms"]
    _require(type(duration) is int and 0 < duration <= 60000)
    wave = tuple(row["waveform"])
    _require(len(wave) == 160 and all(type(x) is int and 0 <= x <= 100 for x in wave))
    steps = row["steps"]
    times = tuple(s["at_ms"] for s in steps)
    _require(2 <= len(times) <= 60 and times[-1] == duration)
    _require(all(type(t) is int and t > prev for prev, t in zip((0, *times), times)))
    for s in steps:
        _require(s["route"] == ROUTE and s["fusion"]["profile"] == NAME and s["fusion"]["rule"] in RULE_TEXT)
        _require(s["status"] == "ok" and s["label"] in LABELS and _probabilities(s["scores"]))
        _require(set(s["used_modalities"]) <= set(CHANNELS) and set(s["per_modality_scores"]) <= set(s["used_modalities"]))
        _require(all(_probabilities(v) for v in s["per_modality_scores"].values()))
        _require(isinstance(s["transcript"], str) and len(s["transcript"]) < 1024)
        if "decision_inputs" in s:
            _require(replay(s) is not None)
    # The sealed scores, labels and rule win. Only diagnostics from a matching
    # re-run with the same media and fixed reference can accompany this record.
    original, rerun = comparisons["complete"], steps[-1]
    _require(original["label"] == rerun["label"] and original["fusion"]["rule"] == rerun["fusion"]["rule"])
    _require(row["reference"] == rerun["transcript"] and set(rerun["per_modality_scores"]) == set(CHANNELS))
    steps[-1] = {**original, "per_modality_scores": rerun["per_modality_scores"],
                 "transcript": row["reference"], "at_ms": duration}
    clip = DemoClip(path, title, CORPORA[dataset], row["sha256"], duration, wave, times, tuple(steps), comparisons)
    _require(clip.packet is not None)
    return clip


def load_catalog(directory=DATA / "demo"):
    available, failures = [], []
    for sample in SAMPLES:
        try:
            available.append(load_clip(*sample, directory))
        except (OSError, AttributeError, KeyError, IndexError, TypeError, ValueError, ArithmeticError):
            failures.append(sample[2])
    return available, failures
