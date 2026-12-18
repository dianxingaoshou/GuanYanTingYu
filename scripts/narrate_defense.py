"""Mix the approved local Serena takes into the captioned demo's quiet sections.

Run after scripts.record_defense. The camera, microphone, model gateway and
speech synthesizer are not needed to reproduce the mix from these takes.
"""
from fractions import Fraction
from pathlib import Path

import av
import numpy as np

from emotion_assistant.paths import DATA, ROOT
from .build_spoken_example import speech
from .record_defense import RATE, pcm


FOLDER = ROOT / "答辩材料"
SOURCE = FOLDER / "观颜听语-答辩演示.mp4"
TARGET = FOLDER / "观颜听语-小观讲解版.mp4"
TAKES = DATA / "presentation_voice"
DURATION = 55.84
# No narration over the original C2 utterance or the piano break.
SCENES = (
    ("welcome", 0.49, 5.25),
    ("evidence", 13.68, 23.08),
    ("correction", 23.54, 30.65),
    ("choice", 31.05, 36.28),
    ("reflection", 43.16, 55.52),
)


def soundtrack(source: Path):
    mix = pcm(source, DURATION)
    for name, start, end in SCENES:
        take = speech(TAKES / f"{name}.wav")
        pos = round(start * RATE)
        finish = pos + len(take)
        if finish > round(end * RATE) or np.max(np.abs(mix[:, pos:finish])) > .001:
            raise ValueError(f"{name} 与原声重叠或超过当前镜头，需重新核对时间")
        # The program is stereo. Pan the mono voice to the center and leave
        # a little headroom for peaks introduced by the final AAC encode.
        mix[:, pos:finish] = take * .88
        print(f"{name}  {start:.2f} – {finish/RATE:.2f} s")
    return mix


def write_movie(source: Path, target: Path):
    samples = soundtrack(source)
    with av.open(str(source)) as src, av.open(str(target), "w", options={"movflags": "+faststart"}) as dest:
        original = src.streams.video[0]
        if abs(original.duration * original.time_base - DURATION) > .02:
            raise ValueError("录屏时间已变化，需要重新核对讲解位置")
        dest.metadata["title"] = "观颜听语 · 小观讲解版"
        dest.metadata["comment"] = "小观讲解由本机 Serena 合成。原片和钢琴练习保留各自声音。"
        # Copy the AVC parameter sets too. Reopening libx264 would give
        # MP4 length-prefixed packets a mismatched Annex B configuration.
        video = dest.add_stream_from_template(original, opaque=True)
        audio = dest.add_stream("aac", rate=RATE)
        audio.layout = "stereo"
        audio.bit_rate = 192000
        audio.metadata["language"] = "zho"
        packets = []
        for packet in src.demux(original):
            if packet.dts is not None:
                packet.stream = video
                packets.append(packet)
        for pos in range(0, samples.shape[1], 1024):
            chunk = av.AudioFrame.from_ndarray(np.ascontiguousarray(samples[:, pos:pos + 1024]),
                                               format="fltp", layout="stereo")
            chunk.sample_rate = RATE
            chunk.pts = pos
            chunk.time_base = Fraction(1, RATE)
            packets.extend(audio.encode(chunk))
        packets.extend(audio.encode())
        for packet in sorted(packets, key=lambda item: item.dts * item.time_base):
            dest.mux(packet)


if __name__ == "__main__":
    temporary = TARGET.with_suffix(".recording.mp4")
    try:
        write_movie(SOURCE, temporary)
        with av.open(str(temporary)) as result:
            count = sum(1 for _ in result.decode(video=0))
            if count != round(DURATION * 25):
                raise ValueError("讲解版视频帧数不匹配")
        temporary.replace(TARGET)
    finally:
        temporary.unlink(missing_ok=True)
    print(TARGET.name)
