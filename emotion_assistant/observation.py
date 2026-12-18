"""One-way, allow-listed packets for the regulation studio.

Only an expression direction, available modalities, source and time interval
cross this boundary. Neither ASR nor the profile/filename belongs in a packet.
"""
from math import isfinite

from .c2 import LABELS, NAME, ROUTE

EMOJI = {"negative": "😔", "neutral": "😐", "positive": "🙂", "uncertain": "🤔"}
TONE = {"negative": "偏负向", "neutral": "中性", "positive": "偏正向",
        "missing": "暂无证据", "uncertain": "暂缓判断"}
CHANNELS = ("audio", "visual", "text")
CHANNEL_NAMES = {"audio": "声音", "visual": "画面", "text": "文字"}


def _time(value):
    return type(value) in (float, int) and isfinite(value) and value >= 0


def direction(scores):
    """The studio's 0.10 margin applies to channel diagnostics, never C2's decision."""
    if not isinstance(scores, dict):
        return "missing"
    values = {key: scores.get(key) for key in LABELS}
    values["uncertain"] = scores.get("uncertain", 0.)
    if not all(type(v) in (int, float) and isfinite(v) and 0 <= v <= 1 for v in values.values()):
        return "uncertain"
    first, second, *_ = sorted(values, key=values.get, reverse=True)
    return first if values[first] - values[second] >= 0.10 else "uncertain"


def _packet(source, start, end, combined, channels, conflict):
    if source not in ("file", "session", "demo") or not (_time(start) and _time(end) and end > start):
        return None
    return {
        "kind": "regulation-observation", "schemaVersion": 1, "source": source,
        "start": start, "end": end, "audio": channels.get("audio", "missing"),
        "visual": channels.get("visual", "missing"), "combined": combined, "conflict": conflict,
    }


def c2_packet(clip, *, source="file", start=0, end=None):
    if not isinstance(clip, dict) or clip.get("route") != ROUTE or clip.get("status") != "ok":
        return None
    label = clip.get("label")
    if label not in LABELS or (clip.get("fusion") or {}).get("profile") != NAME:
        return None
    used = [k for k in CHANNELS if k in (clip.get("used_modalities") or ())]
    if not used:
        return None
    scores = clip.get("per_modality_scores") or {}
    cues = {k: direction(scores.get(k)) for k in used}
    conflict = len({value for value in cues.values() if value in LABELS}) > 1
    if end is None and _time(start) and _time(clip.get("duration_s")):
        end = start + clip["duration_s"]
    packet = _packet(source, start, end, label, cues, conflict)
    if packet:
        packet["recognition"] = {"model": "C2", "modalities": used, "text": cues.get("text", "missing")}
    return packet


def interval_packet(row, *, source):
    """Compatibility path for explicitly selected basic/demonstration observations."""
    if not isinstance(row, dict) or row.get("valid") is False or row.get("decision") == "abstain":
        return None
    available = row.get("available_modalities")
    if available is None:
        available = {"joint": ("visual", "audio"), "visual_only": ("visual",),
                     "audio_only": ("audio",)}.get(row.get("status"), ())
    scores = row.get("per_modality_output_scores") or row.get("per_modality_scores") or {}
    cues = {key: direction(scores.get(key)) for key in ("audio", "visual") if key in available}
    joint = direction(row.get("scores") or row.get("fused_scores"))
    conflict = row.get("conflict") is True
    if not cues or joint == "missing":
        return None
    return _packet(source, row.get("t_start"), row.get("t_end"),
                   "uncertain" if conflict else joint, cues, conflict)
