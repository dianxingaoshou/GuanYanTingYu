"""Adapter for the frozen EmotionTalk C2 single-clip rule.

The rule chooses a class. Scores shown to the user describe the branch
supporting that choice, not a calibrated C2 posterior or a distress score.
"""
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path

from .decision import NAME, choose
from .frozen.light_mer_directional import LABELS, VERSION, from_outputs, top

ROUTE = "light_mer_c2"
POLICY_SHA = "658cb5f0b03c09b260a31ed0a2bd500e9572685e78d63d7afa244f535acc41de"
RULE_TEXT = {
    "unchanged": "保留教师判断",
    "keep_neutral_review": "中性复核后保留教师判断",
    "keep_no_audio": "缺少声音，保留教师判断",
    "keep_no_audio_polarity": "缺少声音，未通过负转正复核",
    "keep_polarity": "负转正证据不足，保留负向",
    "accept_polarity": "负转正通过双重复核",
    "accept_consensus": "模型共识通过复核",
    "abstain": "可用证据不足，暂缓判断",
}


@lru_cache(maxsize=1)
def policy():
    raw = (Path(__file__).parent / "frozen/c_policy.json").read_bytes()
    if sha256(raw).hexdigest() != POLICY_SHA:
        raise ValueError("C2 冻结策略校验失败")
    profile = json.loads(raw)
    if profile.get("version") != VERSION:
        raise ValueError("C2 策略版本不符")
    return profile


def classify(condition, light, head, teacher):
    """Fuse L, H and T from the very same utterance and authorized inputs."""
    for key, item in (("L", light), ("H", head), ("T", teacher)):
        if not isinstance(item, dict) or item.get("status") not in ("ok", "insufficient_evidence"):
            raise ValueError(f"C2 分支 {key} 不可用")
        if item["status"] == "ok" and (
            not isinstance(item.get("scores"), dict) or set(item["scores"]) != set(LABELS)
            or any(type(x) not in (int, float) for x in item["scores"].values())
        ):
            raise ValueError(f"C2 分支 {key} 分数不完整")
    view = from_outputs(condition, light, head, teacher)
    if (view.light is None) != (view.head is None):
        raise ValueError("L 和 H 的输入不一致")
    choice = choose(view, policy())
    source, scores = None, None
    if choice.label is not None:
        if choice.index == top(view.teacher):
            source, scores = "T", view.teacher
        else:
            # C2 can only override T with the L/H/HT consensus candidate.
            if choice.index != view.ht or view.head is None:
                raise ValueError("C2 结果与候选分支不一致")
            source = "HT"
            scores = [(a + b) / 2 for a, b in zip(view.head, view.teacher, strict=True)]
    used = sorted(set(view.light_seen) | set(view.teacher_seen))
    # Keep only the exact numeric inputs used by the local decision. No media,
    # timing, filename, or transcript is part of the rule replay.
    decision_inputs = {
        name: {"status": item["status"], "scores": dict(item["scores"]),
               "label": item["label"], "used_modalities": list(seen)}
        if item["status"] == "ok" else {"status": "insufficient_evidence"}
        for name, item, seen in (("L", light, view.light_seen), ("H", head, view.light_seen),
                                 ("T", teacher, view.teacher_seen))
    }
    return {
        "status": "ok" if choice.label else "insufficient_evidence",
        "label": choice.label, "route": ROUTE, "condition": condition,
        "scores": dict(zip(LABELS, scores, strict=True)) if scores else None,
        "score_source": source, "used_modalities": used, "evidence": used,
        "decision_inputs": decision_inputs,
        "per_modality_scores": {
            k: v for k, v in (teacher.get("per_modality_scores") or {}).items()
            if k in view.teacher_seen
        },
        "fusion": {
            "profile": NAME, "rule": choice.rule,
            "light_label": light.get("label"), "head_label": head.get("label"),
            "teacher_label": teacher.get("label"), "teacher_used": view.teacher is not None,
            "teacher_timing": teacher.get("timing"),
        },
    }
