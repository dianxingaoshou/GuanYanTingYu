"""Rebuild the local defense set. Run from the app root with python -m scripts.prepare_demo.

The sealed C2 replay is the authority for whole clips. We only add diagnostics
and time points computed locally. The six classroom examples are in data/demo.
For a clone without the source studies use python -m scripts.check_release.
"""
from __future__ import annotations

import argparse
from hashlib import file_digest, sha256
import json
from pathlib import Path
import shutil
import tempfile
from types import SimpleNamespace
import zipfile

from emotion_assistant.c2 import classify, NAME, POLICY_SHA
from emotion_assistant.demo_catalog import REPLAY_SHA, RAW_SHA, SAMPLES
from emotion_assistant.paths import DATA, ROOT, RUNTIME, configure_environment

SUBDIRS = {"simsv2": "simsv2-process/video_new", "mer2023": "mer2023-dataset-process/video",
           "sims": "sims-process/video"}


def digest(path):
    with path.open("rb") as f:
        return file_digest(f, "sha256").hexdigest()


def checked(path, expected):
    if digest(path) != expected:
        raise ValueError(f"SHA-256 mismatch: {path.name}")
    return path


def json_lines(path):
    with path.open(encoding="utf-8-sig") as f:
        yield from map(json.loads, f)


def resolve_sources(study, media, selected):
    replay = checked(study / "24_C2_封存分数复算/private/five_c2_replay.jsonl", REPLAY_SHA)
    raw = checked(study / "14_AutoDL_全量结果/results_full.zip", RAW_SHA)
    history = {(r["dataset"], r["sha256"]): r["views"] for r in json_lines(replay)}
    rosters = study / "_qa/paper_c_checks/study/datasets"
    with zipfile.ZipFile(raw) as z:
        for dataset, key, title in selected:
            entry = next(r for r in json_lines(rosters / dataset / "roster.jsonl") if r["id"] == key)
            path = checked(media / SUBDIRS[dataset] / Path(entry["media"]).name, entry["sha256"])
            row = json.loads(z.read(f"output/raw/{dataset}/clips/{key}.json"))
            ref = entry["reference"]
            txt_sha = sha256(ref.encode()).hexdigest()
            if (row["id"] != key or row["dataset"] != dataset or row["sha256"] != entry["sha256"]
                    or row["views"]["complete"]["text_sha256"] != txt_sha):
                raise ValueError(f"Unmatched source: {key}")
            sealed = history[dataset, row["sha256"]]
            arms = {}
            for condition in ("complete", "no_text", "no_audio", "no_visual"):
                branch = row["views"][condition]["arms"]
                arms[condition] = {name: branch[name] for name in ("L", "H", "T")}
                check = classify(condition, *arms[condition].values())
                if sealed[condition] != {"C2": check["label"], "rule": check["fusion"]["rule"]}:
                    raise ValueError(f"C2 replay mismatch: {key} / {condition}")
            yield path, {
                "schema": 1, "id": key, "dataset": dataset, "title": title, "media": path.name,
                "sha256": entry["sha256"], "text_sha256": txt_sha, "reference": ref,
                "sealed": sealed, "branches": arms, "model": NAME, "policy_sha256": POLICY_SHA,
                "replay_sha256": REPLAY_SHA, "archive_sha256": RAW_SHA,
            }


def decode(path):
    """Audio aligned to the media clock. Retain a 4 fps camera stream for the live encoder."""
    import av
    import numpy as np

    with av.open(str(path)) as src:
        origin = (src.start_time or 0) / av.time_base
        duration = src.duration / av.time_base
        frames = []
        for frame in src.decode(video=0):
            stamp = round(max(0., frame.time - origin), 4)
            if stamp >= len(frames) / 4:
                if frame.width > 960:
                    frame = frame.reformat(width=960, height=2 * round(480 * frame.height / frame.width))
                frames.append((stamp, frame.to_ndarray(format="bgr24")))
    pcm = np.zeros(round(duration * 16000), dtype=np.float32)
    with av.open(str(path)) as src:
        resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
        for frame in (*src.decode(audio=0), None):
            for chunk in resampler.resample(frame):
                pos = round((chunk.time - origin) * 16000)
                data = chunk.to_ndarray()[0]
                left, right = max(pos, 0), min(pos + data.size, pcm.size)
                if right > left:
                    pcm[left:right] = data[left - pos:right - pos]
    if not frames or not pcm.any():
        raise ValueError(f"Empty input: {path.name}")
    rms = np.asarray([np.sqrt(np.mean(x ** 2)) for x in np.array_split(pcm, 160)])
    wave = np.rint(100 * np.sqrt(rms / rms.max())).astype(int).tolist()
    return round(duration * 1000), frames, pcm, wave


def compute(path, record):
    from emotion_assistant.desktop_teacher import analyze_light_mer_media, write_live_media

    duration, frames, pcm, wave = decode(path)
    points = []
    with tempfile.TemporaryDirectory(dir=RUNTIME / "tmp", prefix="c2-demo-") as temp:
        ref = Path(temp) / "reference.txt"
        ref.write_text(record["reference"], encoding="utf-8")
        # Never pad the transcript, reveal future words or interpolate model scores.
        for ms in [*range(1250, duration - 700, 1250), duration]:
            final = ms == duration
            sample = path if final else Path(temp) / f"{ms}.mkv"
            if not final:
                write_live_media(sample, SimpleNamespace(
                    start=0., frames=[f for f in frames if f[0] < ms / 1000],
                    samples=pcm[:ms * 16],
                ))
            result = analyze_light_mer_media(sample, combined=True, transcribe=True,
                                             transcript_file=ref if final else None)
            if result.get("status") not in ("ok", "insufficient_evidence"):
                raise RuntimeError(f'{record["id"]} / {ms}: {result.get("reasons")}')
            observation = {k: result.get(k) for k in (
                "status", "condition", "label", "scores", "score_source", "used_modalities",
                "route", "per_modality_scores", "transcript", "decision_inputs",
            )}
            observation["fusion"] = {k: v for k, v in result.get("fusion", {}).items() if k != "teacher_timing"}
            observation["at_ms"] = ms
            if final and (observation["transcript"] != record["reference"] or
                          set(observation["per_modality_scores"] or {}) != {"visual", "audio", "text"}):
                raise ValueError(f"Failed to verify reference or masked diagnostics for {path.name}")
            points.append(observation)
            print(path.stem, ms, result.get("label"), observation["fusion"].get("rule"),
                  "archived=" + record["sealed"]["complete"]["C2"] if final else "", flush=True)
    return {**record, "duration_ms": duration, "waveform": wave, "steps": points}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--study", type=Path, default=ROOT.parent / "AutoDL_MER_Study")
    parser.add_argument("--media", type=Path, default=Path("D:/情感数据2/MER-UniBench"))
    parser.add_argument("--out", type=Path, default=DATA / "demo")
    parser.add_argument("--only", nargs="+", choices=[s[1] for s in SAMPLES])
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    selected = [s for s in SAMPLES if not args.only or s[1] in args.only]
    sources = list(resolve_sources(args.study, args.media, selected))
    print(f"Verified {len(sources)} originals and {len(sources) * 4} sealed C2 views.", flush=True)
    if args.verify_only:
        return
    configure_environment()
    from emotion_assistant.desktop_teacher import close_light_mer_workers
    args.out.mkdir(exist_ok=True, parents=True)
    try:
        for path, record in sources:
            result = compute(path, record)
            dst = args.out / path.name
            tmp = dst.with_suffix(".json.tmp")
            tmp.write_text(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2), encoding="utf8")
            if not dst.exists() or digest(dst) != result["sha256"]:
                shutil.copyfile(path, dst.with_suffix(".media.tmp"))
                checked(dst.with_suffix(".media.tmp"), result["sha256"]).replace(dst)
            tmp.replace(dst.with_suffix(".json"))
    finally:
        close_light_mer_workers()


if __name__ == "__main__":
    main()
