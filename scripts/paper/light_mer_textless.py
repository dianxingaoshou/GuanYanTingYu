"""Optional, single-view correction of the frozen C decision on missing text only.

F uses only the three predictions already used by C. A separate FA arm is an
acoustic ablation. Neither entry point takes IDs, labels or scores from other
views. This module is intentionally independent of training and media I/O.
"""

from __future__ import annotations

import math

from emotion_assistant.c2.frozen.light_mer_directional import ABSTAIN, N, View, review, top

VERSION = "light-mer-textless-v1"
BANDS = {"F": (.925, .95), "relaxed": (.90, .95), "strict": (.95, .975)}
EPSILON = .005


def margin(p):
    """Teacher support for neutral relative to its stronger signed class."""
    return math.log((p[N] + EPSILON) / (max(p[0], p[2]) + EPSILON))


def _step(view, c):
    t = top(view.teacher)
    if view.condition != "no_text":
        return "outside"
    if t == ABSTAIN or view.light is None or view.head is None:
        return "unavailable"
    if t == N:
        return "teacher_neutral"
    if c == N:
        return "check_neutral"
    # A different polar label is a separate decision made by C. Neither an
    # opposing polarity nor a third-place neutral is enough to add a neutral.
    if c != t or N not in (top(view.light), top(view.head)):
        return "no_vote"
    if view.teacher[N] <= view.teacher[2-t]:
        return "not_runner_up"
    return "check_polar"


def _decide(c, t, step, m, limits):
    lo, hi = limits
    if not math.isfinite(lo) or not math.isfinite(hi) or lo > hi:
        raise ValueError("Invalid textless boundaries")
    if step == "check_neutral" and m < lo:
        return t, "restore_polar"
    if step == "check_polar" and m >= hi:
        return N, "recover_neutral"
    return c, step


def classify(view: View, c_policy, policy):
    """The score-only research candidate F. Fall back to C if not fitted."""
    c = review(view, c_policy, variant="conflict")["label"]
    step = _step(view, c)
    if policy is None or not step.startswith("check_"):
        return {"label": c, "c": c, "reason": "unfitted" if policy is None else step}
    if policy["version"] != VERSION or policy["epsilon"] != EPSILON:
        raise ValueError("Unexpected score calibration")
    m = margin(view.teacher)
    label, reason = _decide(c, top(view.teacher), step, m, policy["bands"]["F"])
    return {"label": label, "c": c, "reason": reason, "margin": m}


def _cue(values, model):
    if not values:
        return None
    def term(name, mu, sd, coef):
        v = float(values[name])
        if not math.isfinite(v) or sd <= 0:
            raise ValueError("Invalid acoustic value")
        return max(-3., min(3., (v - mu) / sd)) * coef

    try:
        terms = [term(*v) for v in zip(model["names"], model["mean"], model["std"],
                                       model["coef"], strict=True)]
    except (KeyError, TypeError, ValueError, OverflowError):
        return None
    value = math.fsum(terms) + model["intercept"]
    return max(-1., min(1., value)) if math.isfinite(value) else None


def comparisons(view: View, c_policy, policy, fetch_audio=None):
    """Run pre-specified ablations. Only the FA control may request audio.

    An optional no-argument callable returns statistics of the current audio.
    No access is made if speech was masked or if even a maximal acoustic term
    cannot change this arm's decision.
    """
    f = classify(view, c_policy, policy)
    c, y = f["c"], f["label"]
    result = dict(C=c, F=y, undo=y if c == N else c, add=y if c != N else c,
                  strict=c, relaxed=c, FA=c)
    trace = dict(reason=f["reason"], margin=f.get("margin"), audio="unused", voice=None)
    if "margin" not in f:
        return result, trace
    m, t, step = f["margin"], top(view.teacher), _step(view, c)
    for arm in ("strict", "relaxed"):
        result[arm] = _decide(c, t, step, m, policy["bands"][arm])[0]
    if fetch_audio is None or "audio" not in set(view.teacher_seen) & set(view.light_seen):
        trace["audio"] = "unavailable"
        return result, trace
    model = policy["audio"]
    weight = model["weight"]
    if not 0 <= weight <= 1:
        raise ValueError("Acoustic weight must be bounded")
    def acoustic(value):
        return _decide(c, t, step, m + weight * value, model["band"])[0]

    low, high = acoustic(-1.), acoustic(1.)
    if low == high:
        result["FA"] = low
        trace["audio"] = "invariant"
    else:
        voice = _cue(fetch_audio(), model)
        if voice is None:
            trace["audio"] = "no_cue"
        else:
            trace["voice"] = voice
            trace["audio"] = "read"
            result["FA"] = acoustic(voice)
    return result, trace
