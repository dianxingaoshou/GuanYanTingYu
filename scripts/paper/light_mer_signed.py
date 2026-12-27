"""Risk-limited extension of C, evaluated after discovering over-correction in F.

The per-view method needs only L/H/T. The optional batch method has a strict
count budget by predicted polarity. It receives proposals, never outcomes.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from itertools import groupby

from emotion_assistant.c2.frozen.light_mer_directional import N, top
from .light_mer_textless import classify

VERSION = "light-mer-signed-v1"


@dataclass(frozen=True)
class Proposal:
    c: int
    base: int
    single: int
    reason: str
    priority: float = 0.

    @property
    def restored(self):
        return self.c == N and self.base in (0, 2)

    @property
    def request(self):
        return self.single == N and self.base in (0, 2)


def propose(view, c_policy, f_policy, signed_policy):
    """F2. Preserve C for every other mask and every unrelated polarity change."""
    first = classify(view, c_policy, f_policy)
    c, p = first["c"], top(view.teacher)
    if (signed_policy is None or f_policy is None or view.condition != "no_text"
            or p not in (0, 2) or c not in (p, N) or view.light is None or view.head is None):
        return Proposal(c, c, c, "unchanged")
    if signed_policy["version"] != VERSION:
        raise ValueError("Unexpected polarity calibration")
    limits = signed_policy["by_polarity"][str(p)]
    lo, ls = limits["neutral_gap"], limits["signed_gap"]
    if not all(math.isfinite(x) and 0 <= x <= 1 for x in (lo, ls)):
        raise ValueError("Invalid signed-class reference")
    t = view.teacher
    sign_split = t[p] - t[2-p] < ls
    if c == N:
        if first["reason"] == "restore_polar" and not sign_split:
            return Proposal(c, p, p, "restore_polar")
        return Proposal(c, c, c, "sign_split_hold" if sign_split else "keep_C_neutral")
    votes = (top(view.light), top(view.head)).count(N)
    if not votes:
        return Proposal(c, c, c, "no_neutral_vote")
    # An uncertain sign alone is not evidence of a neutral attitude. In
    # this case require agreement of both readouts of the frozen encoder.
    near_neutral = t[p] - t[N] < lo and t[N] > t[2-p]
    if near_neutral or (sign_split and votes == 2):
        support = (view.light[N] + view.head[N]) / 2
        return Proposal(c, c, N, "close_neutral" if near_neutral else "split_consensus",
                        t[N] / t[p] * (1. + support))
    return Proposal(c, c, c, "retain_polar")


def rank_blocks(proposals, polarity):
    """Rank by current-view support only. Never break ties using IDs or order."""
    candidates = [i for i, r in enumerate(proposals) if r.request and r.base == polarity]
    def priority(i):
        return proposals[i].priority
    candidates.sort(key=priority, reverse=True)
    return [list(block) for _, block in groupby(candidates, key=priority)]


def allocate(proposals):
    """F2B. Use at most half the restored predictions of each sign per batch.

    A batch contains a single input condition. This is an offline alternative,
    not a claim of equivalent streaming behavior. A boundary tie is withheld.
    """
    result = [r.base for r in proposals]
    for p in (0, 2):
        grant = sum(r.restored and r.base == p for r in proposals)//2
        for block in rank_blocks(proposals, p):
            if len(block) > grant:
                break
            for i in block:
                result[i] = N
            grant -= len(block)
    return result
