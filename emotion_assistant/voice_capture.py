"""Single-turn, microphone-only helper. Audio leaves this process on a private pipe.

The desktop starts a fresh child for every turn. This refreshes PortAudio's
device cache after hotplug and releases the input even if a driver stalls.
"""
from __future__ import annotations

from base64 import b64encode
from hashlib import sha256
import json
import os
from queue import Empty, Full, Queue
from threading import Event, Thread
from time import monotonic
import sys
import wave

from .paths import RUNTIME


# The replay has a fixed timeline. Live dialogue allows a breath mid-sentence.
PAUSES = {"natural": 1.6, "patient": 2.8, "manual": float("inf")}
SHORT_VOICE_SECONDS = 1.2
LAST_INPUT = RUNTIME / "cache" / "last-voice-input"


def remember_input(key):
    """Keep only the existing opaque id. It never grants permission to record."""
    try:
        LAST_INPUT.parent.mkdir(parents=True, exist_ok=True)
        LAST_INPUT.write_text(key, encoding="ascii")
    except OSError:
        pass


def devices(sd):
    hosts = sd.query_hostapis()
    default = int(sd.default.device[0])
    rows = []
    for index, info in enumerate(sd.query_devices()):
        name = info["name"].strip()
        if info["max_input_channels"] < 1 or any(x in name.lower() for x in
                ("stereo mix", "loopback", "what u hear", "立体声混音", "回环录音")):
            continue
        host = hosts[info["hostapi"]]["name"]
        fingerprint = sha256(f"{index}-{host}-{name}".encode()).hexdigest()[:20]
        rows.append({"id": fingerprint, "name": name, "host": host, "index": index,
                     "default": index == default})
    try:
        preferred = LAST_INPUT.read_text(encoding="ascii").strip()
    except (OSError, UnicodeError):
        preferred = ""
    for row in rows:
        row["recent"] = row["id"] == preferred
    return sorted(rows, key=lambda item: (not item["recent"], not item["default"],
                                          item["host"] != "Windows WASAPI"))


def emit(event, **fields):
    print(json.dumps({"type": event, **fields}, ensure_ascii=True, allow_nan=False), flush=True)


def send_samples(kind, samples, **fields):
    data = b64encode(samples.astype("<f4", copy=False).tobytes()).decode("ascii")
    emit(kind, pcm=data, **fields)


class Endpoint:
    """16 kHz local Silero with a short lookback and rolling recognition views."""
    def __init__(self, vad, publish=send_samples, meter=emit, *, mode="natural"):
        from .capture import SpeechSegmenter
        self.vad, self.publish, self.meter = vad, publish, meter
        self.mode = mode
        self.segment = SpeechSegmenter(silence=.8 if mode == "example" else PAUSES[mode], maximum=25.0)
        self.at = 0
        self.next_preview = 2.0
        self.done = False

    def feed(self, block):
        import numpy as np
        if self.done:
            return
        probability = self.vad(block)
        # A brief opening word followed by a pause is often only the start.
        if self.mode == "natural":
            opening = self.segment.voice_samples < int(16000 * SHORT_VOICE_SECONDS)
            self.segment.silence = 2.4 if opening else PAUSES["natural"]
        result = self.segment.feed(block, self.at/16000, probability)
        self.at += len(block)
        if result is not None:
            self._finish(result)
            return
        elapsed = len(self.segment.blocks)*.032
        if self.at % 1536 == 0:
            level = min(1.,float(np.sqrt(np.mean(block**2)))*12.)
            quiet = self.at/16000 - self.segment.last_voice if self.segment.last_voice is not None else 0
            self.meter("meter", level=round(level,3), elapsed=round(elapsed,2), voiced=probability>=.5,
                       waiting=quiet >= .55)
        if (elapsed >= self.next_preview and self.segment.voice_samples >= 8000
                and (self.mode == "example" or probability >= .5)):
            self.next_preview = elapsed + 2.25
            self.publish("preview", np.concatenate(self.segment.blocks))
        if self.segment.start is None and self.at >= 18*16000:
            self.done = True
            self.meter("error", message="暂时没听到说话声，已关闭麦克风。请检查输入设备或靠近一点再试。")

    def _finish(self, result, force=False):
        import numpy as np
        if result is not None and self.segment.last_metrics["voiced_seconds"] >= .28:
            samples = result[0]
            # Remove the tail of the endpoint silence without trimming words.
            self.done = True
            if len(samples) > 20000:
                nz = np.flatnonzero(abs(samples) > .0025)
                if nz.size:
                    samples = samples[:max(16000,int(nz[-1])+4000)]
            short = (not force and self.mode != "example" and
                     self.segment.last_metrics["voiced_seconds"] < SHORT_VOICE_SECONDS)
            self.publish("final",samples,limit=len(result[0]) >= 25*16000,short=short)
        elif force:
            self.done = True
            self.meter("error", message="这一句没有足够清晰的语音，请重新说一次。")

    def finish(self):
        if not self.done:
            self._finish(self.segment.finish(),True)


def stream_mic(sd, key, endpoint, finish):
    import numpy as np
    import soxr
    from .capture import input_capture_format
    choice = next((d for d in devices(sd) if d["id"]==key),None)
    if not choice:
        emit("error",message="麦克风已变更，请刷新设备后重新选择。")
        return
    info = sd.query_devices(choice["index"],"input")
    rate = int(info["default_samplerate"])
    channels, dtype, scale = input_capture_format(info,choice["host"])
    fifo = Queue(maxsize=72)
    overflow = Event()

    def receive(data, frames, timing, status):
        if finish.is_set():
            return
        if status and status.input_overflow:
            overflow.set()
        try:
            fifo.put_nowait(data.copy())
        except Full:
            overflow.set()

    convert = soxr.ResampleStream(rate,16000,1,dtype="float32",quality="HQ")
    tail = np.empty(0,np.float32)
    with sd.InputStream(device=choice["index"], samplerate=rate,channels=channels,dtype=dtype,
                        blocksize=round(rate*.032), callback=receive) as stream:
        emit("listening", name=choice["name"])
        last = monotonic()
        while not endpoint.done:
            try:
                data = fifo.get_nowait() if finish.is_set() else fifo.get(timeout=.1)
            except Empty:
                if finish.is_set():
                    # Finish samples already accepted by the driver/resampler
                    # before the button press, including a partial last block.
                    tail = np.concatenate((tail,convert.resample_chunk(np.empty(0,np.float32),last=True)))
                    for start in range(0,len(tail),512):
                        block=tail[start:start+512]
                        endpoint.feed(np.pad(block,(0,512-len(block))))
                    break
                if not stream.active or monotonic()-last>3:
                    raise RuntimeError("No input signal")
                continue
            if overflow.is_set():
                emit("error",message="录音中断，这一句没有发送。请稍后再试。")
                return
            last = monotonic()
            # Some stereo microphone interfaces carry speech on just one channel.
            channel = np.argmax(np.mean(data.astype(np.float32)**2,axis=0))
            samples = np.ascontiguousarray(data[:,channel],dtype=np.float32)/scale
            tail = np.concatenate((tail,convert.resample_chunk(samples)))
            while len(tail)>=512 and not endpoint.done:
                endpoint.feed(tail[:512])
                tail = tail[512:]
        endpoint.finish()


def stream_sample(path, endpoint, finish):
    """Use the same endpoint and sample clock, without opening any device."""
    import numpy as np
    with wave.open(str(path),"rb") as source:
        if (source.getsampwidth(),source.getframerate(),source.getnchannels()) != (2,16000,1):
            raise ValueError("Invalid bundled sample")
        data = np.frombuffer(source.readframes(16000*25),dtype="<i2").astype(np.float32)/32768.
    emit("listening",name="内置语音样例")
    start=monotonic()
    for i in range(0,len(data),512):
        if finish.wait(max(0,start+(i+512)/16000-monotonic())) or endpoint.done:
            break
        block=data[i:i+512]
        endpoint.feed(np.pad(block,(0,512-len(block))))
    endpoint.finish()


def main():
    if sys.argv[1:] == ["--list"]:
        import sounddevice as sd
        emit("devices",items=[{k:v for k,v in d.items() if k!="index"} for d in devices(sd)])
        return
    from .paths import MODELS,ROOT
    from .capture import SileroVAD
    vad=SileroVAD(MODELS/"vad/silero_vad.onnx")
    example=sys.argv[1:] == ["--sample"]
    mode=sys.argv[3] if len(sys.argv)==4 else "natural"
    endpoint=Endpoint(vad, mode="example" if example else mode)
    finish=Event()

    def listen_control():
        try:
            os.read(sys.stdin.fileno(),1)
        finally:
            finish.set()
    Thread(target=listen_control,daemon=True).start()
    if example:
        stream_sample(ROOT/"regulation/src/media/voice-example.wav",endpoint,finish)
    elif len(sys.argv) in (3,4) and sys.argv[1] == "--listen" and mode in PAUSES:
        import sounddevice as sd
        try:
            stream_mic(sd,sys.argv[2],endpoint,finish)
        except sd.PortAudioError:
            choice=next((d for d in devices(sd) if d["id"]==sys.argv[2]), None)
            alternative=choice and choice["host"]!="Windows WDM-KS" and any(
                d["name"]==choice["name"] and d["host"]=="Windows WDM-KS" for d in devices(sd))
            emit("error",message="当前录音接口不可用。请在输入设备中选择同一麦克风的 Windows WDM-KS 接口，再勾选允许。" if alternative
                 else "麦克风未能打开。请检查设备、录音权限或其他程序是否正在使用它。")
    else:
        raise ValueError("Unknown input mode")


if __name__=="__main__":
    try:
        main()
    except Exception:
        emit("error",message="未能获取麦克风声音。请检查设备连接和 Windows 麦克风权限，也可以切换设备或用样例试聊。")
