"""Inference-only evidence for an optional Light-MER + legacy teacher router.

Only a single masked view is allowed. Dataset, file identifiers, reference
valence, labels, and other views are deliberately absent from this API.
"""

import math
from dataclasses import dataclass

from .light_mer_head import LABELS

CONDITIONS = ("complete", "no_text", "no_visual", "no_audio")
MODALITIES = frozenset(("audio", "visual", "text"))
ABSTAIN = 3
N = 1
VERSION = "light-mer-directional-v1"


def normalize(scores):
    if scores is None:
        return None
    p = tuple(map(float, scores))
    if len(p) != 3 or not all(math.isfinite(v) and 0 <= v <= 1 for v in p):
        raise ValueError("Invalid three-class scores")
    total = math.fsum(p)
    if abs(total - 1) > 1e-4:
        raise ValueError("Expected probability scores")
    return tuple(v / total for v in p)


def top(p):
    return ABSTAIN if p is None else max(range(3), key=p.__getitem__)


@dataclass(frozen=True)
class View:
    condition: str
    light: tuple | None
    head: tuple | None
    teacher: tuple | None
    light_seen: tuple
    teacher_seen: tuple
    label_mass: float | None = None
    face_fraction: float | None = None

    def __post_init__(self):
        if self.condition not in CONDITIONS:
            raise ValueError("Unknown input condition")
        allowed = MODALITIES - {self.condition.removeprefix("no_")}
        for field in ("light_seen", "teacher_seen"):
            seen = set(getattr(self, field))
            if not seen <= allowed:
                raise ValueError("Evidence includes a withheld or unknown modality")
            object.__setattr__(self, field, tuple(sorted(seen)))
        for field in ("light", "head", "teacher"):
            p = normalize(getattr(self, field))
            if p is not None and not (self.teacher_seen if field == "teacher" else self.light_seen):
                raise ValueError("Probability without any observed evidence")
            object.__setattr__(self, field, p)
        if "visual" not in self.light_seen:
            object.__setattr__(self, "face_fraction", None)
        for v in (self.label_mass, self.face_fraction):
            if v is not None and not 0 <= v <= 1:
                raise ValueError("Invalid evidence quality")

    @property
    def ht(self):
        if self.head is None or self.teacher is None:
            return top(self.head)
        return max(range(3), key=lambda k: (self.head[k] + self.teacher[k], k == top(self.head)))

    @property
    def b(self):
        """Previously frozen B: T by default, HT only on L, H and HT consensus."""
        t, h = top(self.teacher), top(self.head)
        if t != ABSTAIN and h != ABSTAIN and top(self.light) == h == self.ht:
            return h
        return t

    @property
    def eligible(self):
        return top(self.teacher) in (0, 2) and self.b == N


def from_outputs(condition, light, head, teacher, *, mass=None, face_fraction=None):
    """Sanitize native runtime outputs, ignoring unrelated metadata."""
    def read(item):
        if not item or item.get("status") not in (None, "ok", "success") or not item.get("scores"):
            return None, ()
        scores = normalize(item["scores"][name] for name in LABELS)
        if item.get("label") != LABELS[top(scores)]:
            raise ValueError("Score and predicted label disagree")
        return scores, tuple(item["used_modalities"])

    l, seen = read(light)
    h, used = read(head)
    t, evidence = read(teacher)
    if h is not None and set(used) != set(seen):
        raise ValueError("Head and backbone must use the same input")
    return View(condition, l, h, t, seen, evidence, mass, face_fraction)


def _relative(view):
    t = top(view.teacher)
    if t not in (0, 2):
        raise ValueError("The polar-to-neutral model requires a polar teacher")
    return t, 2 - t


def teacher_features(view):
    """Risk of the incumbent class conditional on the actual evidence mask."""
    t, other = _relative(view)
    p = view.teacher
    seen = set(view.teacher_seen)
    missing = [float(m not in seen) for m in ("text", "audio", "visual")]
    ratios = [math.log((p[k] + .01) / (p[t] + .01)) for k in (N, other)]
    return [*ratios, p[t]-p[N], p[t]-p[other], float(t == 2), *missing,
            *(r * flag for r in ratios for flag in missing)]


def residual_features(view, variant):
    """Light-MER evidence conditional on the teacher, then conflict and quality."""
    t, other = _relative(view)
    l, h = view.light, view.head
    if l is None or h is None:
        raise ValueError("The directional model needs L and H")
    features = [p[k] - p[t] for p in (l, h) for k in (N, other)]
    if variant == "scores":
        return features
    # Agreement between L and H is correlated evidence from one frozen backbone.
    # Use it as a feature; never multiply the two distributions as independent.
    conflict = [min(l[N], h[N]), abs(l[N]-h[N]),
                sum(abs(a-b) for a, b in zip(l, h, strict=True)) / 2,
                float(top(l) == top(h) == N), float(view.ht == N),
                view.teacher[t] - max(l[t], h[t])]
    support = (l[N] + h[N] - l[t] - h[t]) / 2
    conflict.extend(support * (m not in view.light_seen) for m in ("text", "audio", "visual"))
    features.extend(conflict)
    if variant == "conflict":
        return features
    if variant != "quality":
        raise ValueError("Unknown evidence variant")
    # Quality is defined only for present modalities. If not logged, use the
    # centered reference value, not a manufactured face or transcript.
    mass = 0. if view.label_mass is None else view.label_mass - .5
    face = 0. if view.face_fraction is None else view.face_fraction - .75
    quality = [mass, face, mass * (l[N]-l[t]), face * support,
               float(set(view.light_seen) != set(view.teacher_seen))]
    return features + quality


def _predict(model, x):
    if any(not math.isfinite(a) for a in x):
        raise ValueError("Nonfinite predictors")
    values = [b + math.fsum(w * a for w, a in zip(row, x, strict=True))
              for b, row in zip(model["bias"], model["weights"], strict=True)]
    if len(values) != 3 or not all(math.isfinite(v) for v in values):
        raise ValueError("Invalid risk model")
    return values


def outcome_probabilities(view, policy, variant="quality"):
    """Return P(T right), P(neutral right), P(both wrong), in that order."""
    if policy["version"] != VERSION:
        raise ValueError("Unknown directional policy")
    values = _predict(policy["teacher_model"], teacher_features(view))
    if variant != "prior":
        adj = _predict(policy["residuals"][variant], residual_features(view, variant))
        values = [x+y for x, y in zip(values, adj, strict=True)]
    exp = [math.exp(x-max(values)) for x in values]
    return tuple(x / math.fsum(exp) for x in exp)


def expected_change(view, policy, outcomes):
    """First-order change of accuracy and three-class Macro-F1 per decision.

    The reference confusion terms are frozen from out-of-fold train scores.
    They are fractions of the training population, not test-set statistics.
    """
    t, _ = _relative(view)
    stats = policy["moments"][view.condition]
    def marginal(k, correct):
        return (2 * correct - stats["class_f1"][k]) / (3 * stats["support_plus_predicted"][k])
    keep, rescue, _ = outcomes
    return rescue - keep, marginal(N, rescue) - marginal(t, keep)


def review(view, policy, variant="quality", *, guard="protected"):
    """Reconsider just B's polar-to-neutral edits. No threshold on a raw LLM logit."""
    if not view.eligible:
        return {"label": view.b, "reason": "unchanged_B"}
    if policy is None:
        return {"label": view.b, "reason": "unfitted_B"}
    q = outcome_probabilities(view, policy, variant)
    delta_acc, delta_f1 = expected_change(view, policy, q)
    w = policy["macro_weight"]
    if not 0 <= w <= 1:
        raise ValueError("Invalid utility mixture")
    score = (1 - w) * delta_acc + w * delta_f1
    # A negative neutral utility can mean the third class, not evidence
    # that T was correct. Keep the original B decision unless we also have
    # positive evidence for T beyond the training rescue envelope.
    limit = 0. if guard == "none" else policy["limits"][guard][variant]
    if not 0 <= limit <= 1:
        raise ValueError("Invalid risk boundary")
    use = score > 0 or q[0] <= limit
    return {"label": N if use else top(view.teacher), "reason": "accept_neutral" if use else "keep_polar",
            "p_teacher_right": q[0], "p_rescue": q[1], "p_both_wrong": q[2],
            "delta_acc": delta_acc, "delta_macro": delta_f1, "utility": score, "limit": limit}

