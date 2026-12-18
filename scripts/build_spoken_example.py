"""Package an actual scripts.check_mic --live replay with its local Serena WAV.

The fictional student's utterance is the built-in sample. No recordings from
physical devices, unrelated windows, credentials or provider logs are read.
"""
import argparse
from bisect import bisect_right
from fractions import Fraction
import json
from math import ceil
import os
from pathlib import Path
import wave

import av
import numpy as np
import soxr
from PySide6.QtCore import QPointF, QRect, Qt
from PySide6.QtGui import QColor, QFont, QFontDatabase, QGuiApplication, QImage, QPainter, QPen

from emotion_assistant.paths import ROOT
from emotion_assistant.microphone import SAMPLE

FPS, RATE = 25, 48000
FOLDER = ROOT / "答辩材料"
TITLE = "观颜听语-DeepSeek语音实测"
MINT, SAND, WHITE = "#91d8bd", "#f4d296", "#f1fcf7"


def speech(path):
    with wave.open(str(path)) as src:
        assert src.getsampwidth()==2 and src.getnchannels()==1
        pcm=np.frombuffer(src.readframes(src.getnframes()),dtype="<i2").astype(np.float32)/32768.
        pcm=soxr.resample(pcm,src.getframerate(),RATE)
    rms=float(np.sqrt(np.mean(pcm**2)))
    if rms < .002 or not RATE < len(pcm) < 45*RATE:
        raise ValueError("需要一段清晰、简短的语音")
    # Match perceived levels without hard clipping or changing pitch/timing.
    pcm *= min(.097/rms, .91/np.max(np.abs(pcm)))
    fade=np.linspace(0,1,360)
    pcm[:360]*=fade
    pcm[-360:]*=fade[::-1]
    return pcm


def compose(screen, phase, caption, who, bars, progress, elapsed):
    img=QImage(1920,1080,QImage.Format.Format_RGBA8888)
    img.fill(QColor("#102f2b"))
    p=QPainter(img)
    p.setRenderHint(QPainter.RenderHint.Antialiasing)

    def label(x,y,text,size=24,color=WHITE,bold=False,limit=None):
        font=QFont("Microsoft YaHei UI")
        font.setPixelSize(size)
        font.setBold(bold)
        p.setFont(font)
        if limit:
            width=p.fontMetrics().horizontalAdvance(text)
            if width>limit:
                font.setPixelSize(max(18,int(size*limit/width)))
                p.setFont(font)
        p.setPen(QColor(color))
        p.drawText(QPointF(x,y),text)

    try:
        p.drawImage(QRect(24,24,1440,900),screen)
        label(1510,92,"观颜听语    /    语音对话",23,MINT,True)
        label(1508,174,"和小观聊聊",48,WHITE,True)
        label(1510,227,"答辩场景   ·   实测回放",24,MINT)
        steps=[
            ("听你说",["本机边听边转写。","右侧显示 C2 暂判。"]),
            ("结合整句理解",["声音和文字一起判断。","本人说的感受优先。"]),
            ("小观轻声回应",["DeepSeek 生成回复。","Serena 在本机朗读。"]),
        ]
        for i,(title,lines) in enumerate(steps):
            y=343+i*184
            active=phase==i
            label(1510,y,f"0{i+1}",24,SAND if active else MINT,True)
            label(1565,y,title,29,SAND if active else WHITE,True)
            for j,line in enumerate(lines):
                label(1565,y+48+j*37,line,22,WHITE if active else "#b2d2c7")
        label(1510,887,"发言为合成样例，等待时间已缩短",19,MINT)
        p.fillRect(24,950,1872,1,QColor("#3e6358"))
        label(40,1023,who,27,SAND,True)
        label(189,1023,caption,29,WHITE,False,1248)
        for i,value in enumerate(bars):
            pen=QPen(QColor(MINT if i/len(bars)<progress else "#507469"),4)
            pen.setCapStyle(Qt.PenCapStyle.RoundCap)
            p.setPen(pen)
            height=2+float(value)*26
            x=1512+i*6
            p.drawLine(QPointF(x,1013-height),QPointF(x,1013+height))
        p.fillRect(0,1074,int(elapsed*1920),6,QColor(MINT))
    finally:
        p.end()
    return np.frombuffer(img.constBits(),dtype=np.uint8).reshape(1080,1920,4).copy()


def render(source):
    if "Microsoft YaHei UI" not in QFontDatabase.families():
        for file in ("msyh.ttc","msyhbd.ttc"):
            QFontDatabase.addApplicationFont(str(Path(os.environ["SystemRoot"])/"Fonts"/file))
    if "Microsoft YaHei UI" not in QFontDatabase.families():
        raise RuntimeError("需要安装微软雅黑以显示中文字幕")
    data=json.loads((source/"example.json").read_text(encoding="utf8"))
    if data.get("live") is not True or not data.get("model","").startswith("deepseek"):
        raise ValueError("发布视频要求实测回复。请先运行 scripts.check_mic --live")
    reply=(source/"reply.txt").read_text(encoding="utf8").strip()
    if not 0<len(reply)<=180:
        raise ValueError("回复不适合这段简短演示。")
    question=speech(SAMPLE)
    answer=speech(source/"serena.wav")
    frames=data["frames"]
    if not frames:
        raise ValueError("缺少实时识别画面")
    times=[t for t,_ in frames]
    assert times==sorted(times) and all(Path(f).name==f for _,f in frames)
    last_path=None
    last_image=None

    def screen(filename):
        nonlocal last_path,last_image
        if filename!=last_path:
            last_path=filename
            last_image=QImage(str(source/filename))
            if last_image.isNull() or last_image.width()*5 != last_image.height()*8:
                raise ValueError("缺少 16:10 的桌面测试画面")
        return last_image

    begin=2.
    check=begin+len(question)/RATE+.40
    respond=check+2.35
    end=respond+len(answer)/RATE
    count=ceil((end+1.9)*FPS)
    sound=np.zeros((2,count*RATE//FPS),np.float32)
    for start,clip in [(begin,question),(respond,answer)]:
        at=round(start*RATE)
        sound[:,at:at+len(clip)]=clip
    bars=np.array([np.max(np.abs(a)) for a in np.array_split(sound[0],60)])
    bars=np.sqrt(bars/bars.max())
    target=FOLDER/(TITLE+".mp4")
    tmp=target.with_suffix(".recording.mp4")
    with av.open(str(tmp),"w",format="mp4",options={"movflags":"+faststart"}) as mux:
        video=mux.add_stream("libx264",rate=FPS)
        video.width,video.height,video.pix_fmt=1920,1080,"yuv420p"
        video.options={"crf":"16","preset":"veryfast","tune":"stillimage"}
        audio=mux.add_stream("aac",rate=RATE)
        audio.layout,audio.bit_rate="stereo",160000
        packets=[]
        for n in range(count):
            t=n/FPS
            if t<begin:
                filename="panel.png"
                phase,who,caption=0,"语音对话","用一段虚构的答辩发言，试试和小观聊一句。"
            elif t<check:
                filename=frames[max(0,bisect_right(times,t-begin)-1)][1]
                phase,who,caption=0,"同学",data["text"]
            elif t<respond:
                filename="confirmed.png"
                phase,who,caption=1,"本句线索","确认转写后，小观会收到这句话和本句情绪提示。"
            elif t<end+.25:
                filename="speaking.png"
                phase,who,caption=2,"小观",reply
                if len(reply)>43:
                    boundary=min(range(len(reply)//3,len(reply)*2//3+1),
                                 key=lambda i:(reply[i-1] not in "，。！？",abs(i-len(reply)/2)))
                    caption=reply[:boundary] if (t-respond)/(end-respond)<boundary/len(reply) else reply[boundary:]
            else:
                filename="finished.png"
                phase,who,caption=2,"接下来","可以重听这句回复，继续聊聊，或者选一项练习。"
            pixels=compose(screen(filename),phase,caption,who,bars,(n+1)/count,(n+1)/count)
            frame=av.VideoFrame.from_ndarray(pixels,format="rgba").reformat(format="yuv420p")
            frame.pts=n
            packets.extend(video.encode(frame))
        packets.extend(video.encode())
        for i in range(0,sound.shape[1],1024):
            chunk=av.AudioFrame.from_ndarray(np.ascontiguousarray(sound[:,i:i+1024]),format="fltp",layout="stereo")
            chunk.sample_rate,chunk.pts,chunk.time_base=RATE,i,Fraction(1,RATE)
            packets.extend(audio.encode(chunk))
        packets.extend(audio.encode())
        for packet in sorted(packets,key=lambda p:p.dts*p.time_base):
            mux.mux(packet)
    tmp.replace(target)
    # Keep only the actual assistant reply in the separate listening sample.
    with wave.open(str(FOLDER/(TITLE+".wav")),"wb") as out:
        out.setparams((1,2,24000,0,"NONE","not compressed"))
        out.writeframes(np.rint(soxr.resample(answer,RATE,24000)*32767).astype("<i2").tobytes())
    print(f"{target.name} · {count/FPS:.2f}s · {len(answer)/RATE:.2f}s of Serena audio")


if __name__=="__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source",type=Path,default=ROOT/".runtime/voice-live-ideas")
    args=parser.parse_args()
    app=QGuiApplication([])
    render(args.source)
