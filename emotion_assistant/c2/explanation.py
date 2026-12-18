"""Trace an already made choice by replaying the frozen rule on its own inputs.

The per-channel probes are intentionally excluded here: they explain the media,
not the three model outputs used by the routing policy.
"""
from math import isclose

from . import LABELS, NAME, ROUTE, RULE_TEXT, classify, policy
from .decision import NEG, POS, negative_to_positive_gains, robust_without_audio
from .frozen.light_mer_directional import ABSTAIN, from_outputs, review, top


def label(index):
    return LABELS[index] if index != ABSTAIN else None


def replay(result):
    if result.get("route") != ROUTE or result.get("fusion", {}).get("profile") != NAME:
        raise ValueError("缺少 C2 冻结策略标识")
    inputs = result.get("decision_inputs")
    if inputs is None:
        return None
    if not isinstance(inputs, dict) or set(inputs) != {"L", "H", "T"}:
        raise ValueError("C2 决策输入不完整")
    args = (result["condition"], inputs["L"], inputs["H"], inputs["T"])
    rerun = classify(*args)
    fields = ("rule", "light_label", "head_label", "teacher_label")
    scores = result.get("scores")
    invalid_scores = (
        scores is not None if rerun["scores"] is None else
        not isinstance(scores, dict) or set(scores) != set(LABELS) or
        any(type(scores[k]) not in (int, float) or
            not isclose(rerun["scores"][k], scores[k], abs_tol=1e-9) for k in LABELS)
    )
    if (invalid_scores or any(rerun.get(k) != result.get(k) for k in ("status", "label", "score_source"))
            or any(rerun["fusion"][k] != result["fusion"].get(k) for k in fields)
            or set(rerun["used_modalities"]) != set(result["used_modalities"])):
        raise ValueError("决策复算与原记录不一致")
    return from_outputs(*args)


def explain(result):
    v = replay(result)
    fusion = result["fusion"]
    rule = fusion["rule"]
    output = {
        "label": result.get("label"), "rule": rule, "reason": RULE_TEXT[rule],
        "source": result.get("score_source"), "condition": result.get("condition"),
        "score": result["scores"][result["label"]] if result.get("scores") else None,
        "used": list(result.get("used_modalities") or ()),
        "gates": [], "verified": v is not None,
    }
    if v is None:
        # Older user exports only contain branch labels. Do not backfill
        # hypothetical posteriors, thresholds or unrecorded intermediate states.
        output["branches"] = {key: {"label": fusion.get(field), "scores": None} for key, field in
                              (("L", "light_label"), ("H", "head_label"), ("T", "teacher_label"))}
        return output

    ht = [(a + b) / 2 for a, b in zip(v.head, v.teacher)] if v.head and v.teacher else None
    output["branches"] = {name: {"label": label(index), "scores": list(scores) if scores else None}
                          for name, scores, index in (("L", v.light, top(v.light)), ("H", v.head, top(v.head)),
                                                      ("T", v.teacher, top(v.teacher)),
                                                      ("HT", ht, v.ht if ht else ABSTAIN))}
    output["candidate"] = label(v.b)
    output["consensus"] = bool(ht and v.light and top(v.light) == top(v.head) == v.ht)
    output["seen"] = {"L": v.light_seen, "T": v.teacher_seen}
    t, candidate = top(v.teacher), v.b
    if t == ABSTAIN or t == candidate:
        return output

    # Follow the exact early returns taken in decision.choose. Include only
    # executed checks. No status is inferred from the final class alone.
    gates = output["gates"]
    if v.eligible:
        details = review(v, policy(), variant="conflict", guard="protected")
        passed = details["label"] != t
        gates.append({"key": "neutral", "passed": passed, "utility": details["utility"],
                      "teacher": details["p_teacher_right"], "limit": details["limit"]})
        if not passed:
            return output
    if v.condition == "no_audio" or "audio" not in v.light_seen or "audio" not in v.teacher_seen:
        passed = robust_without_audio(v, candidate)
        def margin(scores):
            mix = [a + b for a, b in zip(v.teacher, scores)]
            return (mix[candidate] - max(value for i, value in enumerate(mix) if i != candidate)) / 2
        gates.append({"key": "no_audio", "passed": passed, "lt": margin(v.light), "ht": margin(v.head)})
        if not passed:
            return output
    if t == NEG and candidate == POS:
        acc, macro = negative_to_positive_gains(v, policy())
        gates.append({"key": "polarity", "passed": acc > 0 and macro > 0,
                      "accuracy": acc, "macro": macro})
    return output
