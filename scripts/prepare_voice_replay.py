"""Capture the built-in synthetic example through VoiceInput. No device or cloud."""
from fractions import Fraction
from hashlib import sha256
import json
import subprocess
import time

import av
import numpy as np
from PySide6.QtWidgets import QApplication

from emotion_assistant.desktop_teacher import close_light_mer_workers
from emotion_assistant.microphone import SAMPLE, VoiceInput
from emotion_assistant.paths import ROOT, configure_environment

TARGET = ROOT / "presentation" / "voice-example.json"


def collect(app):
    voice = VoiceInput()
    events = []
    voice.emitted.connect(lambda data: events.append(json.loads(data)))
    try:
        voice.control({"action": "start", "turn": 1, "device": "example", "allowMic": False})
        deadline = time.monotonic()+210
        while not events or events[-1]["type"] not in ("final", "error"):
            if time.monotonic() > deadline:
                raise TimeoutError("C2 语音样例超时")
            app.processEvents()
            time.sleep(.008)
        last = events[-1]
        if last["type"] != "final" or not voice.decision or not last["packet"]:
            raise ValueError("语音样例未获得整句分支输出")
        if last["packet"]["combined"] != "negative":
            raise ValueError("样例最终标签发生变化，请先检查本机模型")
        # Anchor each returned partial to the last actual audio clock event.
        timeline = []
        elapsed = 0
        for event in events:
            if event["type"] == "meter":
                elapsed = event["elapsed"]
                timeline.append([elapsed, round(event["level"], 4)])
            if event["type"] == "preview":
                timeline.append([elapsed, event["text"], event["packet"]])
        if not any(len(entry) == 3 for entry in timeline):
            raise ValueError("未采集到句中暂判")
        return {"sha256": sha256(SAMPLE.read_bytes()).hexdigest(), "events": timeline,
                "final": {key: last[key] for key in ("seconds", "text", "packet")},
                "decision": voice.decision[1]}
    finally:
        voice.shutdown()
        close_light_mer_workers()


def encode(name, data, rate):
    path = SAMPLE.parent / f"sample-{name}.ogg"
    with av.open(str(path.with_suffix(".part")), "w", format="ogg") as out:
        audio = out.add_stream("libopus", rate=48000)
        audio.layout = "mono"
        audio.bit_rate = 56000
        frame = av.AudioFrame.from_ndarray(np.ascontiguousarray(data[None, :], dtype="float32"),
                                           format="flt", layout="mono")
        frame.pts, frame.sample_rate, frame.time_base = 0, rate, Fraction(1, rate)
        convert = av.AudioResampler(format="flt", layout="mono", rate=48000)
        for chunk in convert.resample(frame)+convert.resample(None):
            out.mux(audio.encode(chunk))
        out.mux(audio.encode())
    path.with_suffix(".part").replace(path)


def main():
    configure_environment()
    app = QApplication([])
    data = collect(app)
    print("Verified C2 preview and decision", len(data["events"]), flush=True)
    from .record_features import CACHE, RATE, voices
    query = "import {sampleLines} from './regulation/src/dialogue.js'; console.log(JSON.stringify(sampleLines))"
    lines = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", query], cwd=ROOT))
    if set(lines) != {"open", "listen", "ideas"}:
        raise ValueError("样例引导配置不正确")
    replies = voices(CACHE, lines)
    for name, samples in replies.items():
        encode(name, samples, RATE)
    data["replies"] = {name: sha256((SAMPLE.parent / f"sample-{name}.ogg").read_bytes()).hexdigest()
                       for name in lines}
    TARGET.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False)+"\n",
                      encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
