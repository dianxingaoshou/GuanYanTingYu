"""Only the C2 decision. No batch, IDs, labels, other views or past predictions."""
from dataclasses import dataclass
from math import isfinite
from .frozen.light_mer_directional import (
    ABSTAIN, N, VERSION, LABELS, from_outputs, top, review, outcome_probabilities,
)

NAME = "C2-audio-robust-negative-positive-v1"
NEG, POS = 0, 2
if tuple(LABELS) != ("negative", "neutral", "positive") or N != 1:
    raise RuntimeError("Frozen label order has changed")


@dataclass(frozen=True)
class Choice:
    index: int
    rule: str

    @property
    def label(self):
        return None if self.index == ABSTAIN else LABELS[self.index]


def robust_without_audio(v, candidate):
    """Retain the strict winner for every convex mix of L and H at half teacher weight.

    Each pairwise difference is affine in the mixing coordinate. Checking
    both endpoints suffices. This is not an independence assumption.
    """
    if any(p is None for p in (v.teacher, v.light, v.head)) or candidate == ABSTAIN:
        return False
    return all(
        v.teacher[candidate] + branch[candidate] > v.teacher[k] + branch[k]
        for branch in (v.light, v.head)
        for k in range(3) if k != candidate
    )


def negative_to_positive_gains(v, policy):
    """Frozen training outcomes for a negative teacher are P(neg), P(neutral), P(pos)."""
    if top(v.teacher) != NEG or v.b != POS:
        raise ValueError("Wrong direction")
    pn, _, pp = outcome_probabilities(v, policy, variant="conflict")
    # Same training reference and units as C's marginal three-class Macro-F1.
    m = policy["moments"][v.condition]
    def marginal(k, prob):
        support = m["support_plus_predicted"][k]
        f1 = m["class_f1"][k]
        if not (isfinite(support) and support > 0 and 0 <= f1 <= 1 and 0 <= prob <= 1):
            raise ValueError("Invalid training reference")
        return (2.0 * prob - f1) / (3.0 * support)
    return pp - pn, marginal(POS, pp) - marginal(NEG, pn)


def choose(v, policy):
    if policy.get("version") != VERSION:
        raise ValueError("Frozen risk model mismatch")
    t = top(v.teacher)
    if t == ABSTAIN:
        return Choice(ABSTAIN, "abstain")
    candidate = v.b
    if candidate == t:
        return Choice(t, "unchanged")
    if v.eligible:
        # Preserve the existing protection for polar-to-neutral edits.
        if review(v, policy, variant="conflict", guard="protected")["label"] == t:
            return Choice(t, "keep_neutral_review")
    # Use actual availability as well as the explicit mask. No imputed audio.
    audio_missing = (v.condition == "no_audio" or "audio" not in v.light_seen
                     or "audio" not in v.teacher_seen)
    crossing = t == NEG and candidate == POS
    if audio_missing and not robust_without_audio(v, candidate):
        return Choice(t, "keep_no_audio_polarity" if crossing else "keep_no_audio")
    if crossing:
        acc, macro = negative_to_positive_gains(v, policy)
        if not (acc > 0.0 and macro > 0.0):
            return Choice(t, "keep_polarity")
        return Choice(POS, "accept_polarity")
    return Choice(candidate, "accept_consensus")


def decide(condition, light, head, teacher, policy):
    return choose(from_outputs(condition, light, head, teacher), policy)
