"""Build a local, single-file browser backup from the verified desktop catalog.

Only rendering copies are re-encoded. No inference runs on the browser copies.
The portable copy contains six teaching examples. No web server or build service needed.
"""
from __future__ import annotations

import argparse
from base64 import b64encode
from fractions import Fraction
from hashlib import sha256
from html import escape
from io import BytesIO
import json
from pathlib import Path
import re

import av
import numpy as np

from emotion_assistant import APP_TITLE
from emotion_assistant.c2 import RULE_TEXT
from emotion_assistant.decision_view import demo_decisions
from emotion_assistant.demo_catalog import CONDITIONS, SAMPLES, load_catalog
from emotion_assistant.evaluation import load_benchmark
from emotion_assistant.observation import CHANNELS, direction
from emotion_assistant.paths import ROOT
from emotion_assistant.research_view import document

SRC = ROOT / "regulation/src"
PRESENTATION = ROOT / "presentation"
CACHE = ROOT / ".runtime/offline"
TRACKS = ("meditation-impromptu-02", "windswept", "carefree", "bossa-antigua", "dream-culture")
MODULES = ("activity-intent", "audio", "core", "dialogue", "goals", "guidance", "observation",
           "checkin", "reply-voice", "chat-ui", "practice", "voice-space", "microphone", "walkthrough")


def data_uri(kind, payload):
    return f"data:{kind};base64," + b64encode(payload).decode("ascii")


def webm(clip):
    """Use browser-native VP9 and Opus. Avoid platform H.264/AAC dependencies."""
    cached = CACHE / (clip.sha256 + ".webm")
    if cached.exists():
        with av.open(str(cached)) as f:
            if f.streams.audio and f.streams.video and abs(f.duration/1000 - clip.duration) < 120:
                return cached.read_bytes()
    packets = []
    buf = BytesIO()
    with av.open(str(clip.path)) as source, av.open(buf, "w", format="webm") as dest:
        stream = source.streams.video[0]
        video = dest.add_stream("libvpx-vp9", rate=stream.average_rate)
        video.width = min(stream.width, 960)
        video.height = round(video.width * stream.height / stream.width / 2)*2
        video.pix_fmt = "yuv420p"
        video.bit_rate = 1_100_000
        video.gop_size = 24
        video.thread_count = 5
        video.options = {"deadline":"realtime","cpu-used":"5","crf":"30","row-mt":"1","tile-columns":"1"}
        audio = dest.add_stream("libopus", rate=48000)
        audio.layout = "stereo"
        audio.bit_rate = 96000
        convert = av.AudioResampler(format="flt",layout="stereo",rate=48000)
        origin = (source.start_time or 0)/av.time_base
        for frame in source.decode(video=0,audio=0):
            when = frame.time - origin
            if isinstance(frame, av.VideoFrame):
                frame = frame.reformat(width=video.width,height=video.height,format="yuv420p")
                frame.time_base = Fraction(1,1000000)
                frame.pts = round(when * 1000000)
                packets.extend(video.encode(frame))
            else:
                for chunk in convert.resample(frame):
                    packets.extend(audio.encode(chunk))
        for chunk in convert.resample(None):
            packets.extend(audio.encode(chunk))
        packets.extend(video.encode())
        packets.extend(audio.encode())
        for packet in sorted(packets,key=lambda p:p.dts*p.time_base):
            dest.mux(packet)
    result = buf.getvalue()
    cached.write_bytes(result)
    return result


def thirty_seconds(name):
    """The demo only uses the first 30 s of a credited instrumental track."""
    buf = BytesIO()
    with av.open(str(SRC / "media" / (name+".ogg"))) as src, av.open(buf,"w",format="ogg") as out:
        audio = out.add_stream("libopus",rate=48000)
        audio.layout = "stereo"
        audio.bit_rate = 80000
        convert = av.AudioResampler(format="flt",layout="stereo",rate=48000)
        count = 0
        for frame in src.decode(audio=0):
            for chunk in convert.resample(frame):
                samples = chunk.to_ndarray()[:, :2*(30*48000-count)]
                t = np.arange(samples.size//2) + count
                samples *= np.minimum(1., (30*48000-t)/24000).repeat(2)
                part = av.AudioFrame.from_ndarray(samples,format="flt",layout="stereo")
                part.pts, part.sample_rate, part.time_base = count,48000,Fraction(1,48000)
                count += part.samples
                out.mux(audio.encode(part))
            if count >= 30*48000:
                break
        out.mux(audio.encode())
    return buf.getvalue()


def serialize(clip):
    steps = []
    for step in clip.steps:
        channels = step["per_modality_scores"]
        steps.append({"ms":step["at_ms"],"text":step["transcript"],"label":step["label"],
                      "teacher":step["fusion"]["teacher_label"],"branch":step["score_source"],
                      "value":step["scores"][step["label"]],
                      "channels":[[direction(channels.get(key)),max(channels[key].values()) if key in channels else None]
                                  for key in CHANNELS]})
    comparison = []
    for key, row in clip.comparisons.items():
        fusion = row["fusion"]
        comparison.append([CONDITIONS[key],fusion["light_label"],fusion["head_label"],fusion["teacher_label"],
                           row["label"],RULE_TEXT[fusion["rule"]]])
    return {"title":clip.title,"corpus":clip.corpus,"id":clip.path.stem,"hash":clip.sha256,
            "duration":clip.duration,"steps":steps,"packet":clip.packet,"wave":clip.waveform,
            "decisionDoc":document("decision",demo_decisions(clip)),
            "comparison":comparison,"media":data_uri("video/webm", webm(clip))}


def read(path):
    return path.read_text(encoding="utf8")


def safe_json(value):
    return json.dumps(value,ensure_ascii=False,allow_nan=False,separators=(",",":")).replace("<",r"\u003c")


def build(target, media_only=False):
    clips, errors = load_catalog()
    if errors or len(clips) != len(SAMPLES):
        raise ValueError("Missing or mismatched demo sample")
    CACHE.mkdir(exist_ok=True,parents=True)
    items = []
    for clip in clips:
        items.append(serialize(clip))
        print("Prepared", clip.path.stem, flush=True)
    sounds = {name+".ogg":data_uri("audio/ogg",thirty_seconds(name)) for name in TRACKS}
    for name in ("guide-look","guide-feel","guide-return","dialogue-opening","dialogue-review","dialogue-helpful"):
        sounds[name+".ogg"] = data_uri("audio/ogg",(SRC / "media" / (name+".ogg")).read_bytes())
    if media_only:
        return
    replay = json.loads((PRESENTATION / "voice-example.json").read_bytes())
    for name, digest in [("voice-example.wav", replay["sha256"]), *(
            (f"sample-{kind}.ogg", replay["replies"][kind]) for kind in ("listen", "open", "ideas"))]:
        raw = (SRC / "media" / name).read_bytes()
        if sha256(raw).hexdigest() != digest:
            raise ValueError(f"Offline voice data mismatch: {name}")
        sounds[name] = data_uri("audio/wav" if name.endswith(".wav") else "audio/ogg", raw)
    utterance = {"events": replay["events"], "final": replay["final"],
                 "decisionDoc": document("decision", replay["decision"])}
    # A local import map keeps the unmodified studio ES modules isolated.
    modules = {}
    for name in MODULES:
        script = read(SRC / (name+".js"))
        script = re.sub(r"(from\s+['" + '"' + r"])\./",r"\1studio/",script)
        modules["studio/"+name+".js"] = data_uri("text/javascript",script.encode())
    studio = read(SRC/"index.html")
    start = studio.index('<section id="walkthrough"')
    section = studio[start:studio.index('<section id="home"',start)]
    template = read(PRESENTATION/"player.html")
    values = {"TITLE":escape(APP_TITLE), "STUDIO":section, "IMPORTS":safe_json({"imports":modules}),
              "STYLE":"\n".join(read(p) for p in (SRC/"studio.css", SRC/"walkthrough.css",
                                                  SRC/"voice-space.css", PRESENTATION/"player.css")),
              "DATA":safe_json({"items":items,"sounds":sounds,"utterance":utterance,
                                "labDoc":document("lab", load_benchmark(), desktop=False)}),
              "SCRIPT":read(PRESENTATION/"player.js")}
    html = re.sub(r"@@([A-Z]+)@@",lambda m:values[m[1]],template)
    target.parent.mkdir(exist_ok=True,parents=True)
    tmp = target.with_suffix(".tmp")
    tmp.write_text(html,encoding="utf8")
    tmp.replace(target)
    print(f"Created {target.name}, {target.stat().st_size/1e6:.1f} MB")


if __name__=="__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=ROOT/"答辩材料/观颜听语-离线互动演示.html")
    parser.add_argument("--media-only",action="store_true")
    args=parser.parse_args()
    build(args.out,args.media_only)
