"""Record the three research and companion features with the actual desktop.

Only the synthetic sample is played. No microphone, user profile, remote model
or stored chat credentials are used. Waits for local model loading are cut.
"""
from __future__ import annotations

import argparse
import base64
from hashlib import sha256
import json
from math import ceil
from pathlib import Path
import time
from unittest.mock import patch

from .record_defense import (
    QApplication, Capture, FPS, RATE, ROOT, Qt, QFrame, QVBoxLayout, configure_environment,
    np, until, wait,
)
from .build_spoken_example import speech
from .check_mic import joined_audio
from emotion_assistant.decision_view import DecisionDialog, demo_decisions
from emotion_assistant.microphone import SAMPLE
from emotion_assistant.warm_voice import WarmVoice

CACHE = ROOT/".runtime"/"feature-talk"
FOLDER = ROOT/"答辩材料"
NARRATION = {
    "intro":"观颜听语，怎样从一段发言，走到一次有针对性的陪伴？",
    "compare":"先看算法评估。这里用同一批片段，比较五种方案，还能查看每一类的误判。",
    "pair":"回到原来的融合方案。我们逐个打开保护规则，看哪些判断被纠正，哪些又被改错。",
    "gains":"五百条样本，每条测四次。两项保护一起用，纠正了三十八次，改错了七次。",
    "loss":"再看另外五个数据集。负向召回率提高了，整体准确率却略有下降。",
    "hold":"同样是从负向改到正向，为什么这次没通过？这里两个预期增量都小于零，保留原来的负向。",
    "accept":"换一段，两项增量同时为正。模型采用新的候选，最终判断就变成了偏正向。",
    "voice":"现在进入沉浸式语音陪伴。我们用一段合成发言，现场识别声音和文字。",
    "review":"发送之前，可以核对转写，也可以取消这句的情绪线索。",
    "finish":"回到聊天，还能告诉小观你的真实感受，选一个练习，再做复测。",
}


def voices(cache, lines=NARRATION):
    cache.mkdir(exist_ok=True,parents=True)
    renderer=WarmVoice(None)
    rendered={}
    result=[]
    renderer.done.connect(lambda key, obj, error:result.append((obj,error)))
    try:
        for code, text in lines.items():
            path=cache/(code+"-"+sha256(text.encode()).hexdigest()[:10]+".wav")
            if not path.is_file():
                result.clear()
                renderer.render(code,{"text":text})
                until(lambda:bool(result),120)
                value,error=result[0]
                if error or not value:
                    raise RuntimeError(error)
                path.write_bytes(base64.b64decode(value["audio"],validate=True))
            data=speech(path)
            print("Serena",code,round(len(data)/RATE,2),flush=True)
            rendered[code]=data
    finally:
        renderer.shutdown()
    return rendered


def evaluate(view, code):
    result=[]
    view.page().runJavaScript(code,0,result.append)
    until(lambda:result)
    return result[0]


class FeatureCapture(Capture):
    def voiceover(self, name, step, label, parts=None, live=False):
        self.say(step,label)
        sound=self.takes[name]
        start=self.frame
        self.sounds.append((start+5,sound[None,:]*.87))
        duration=ceil(len(sound)*FPS/RATE)+16
        for fraction,action in (parts or []):
            target=start+round(fraction*duration)
            if target>self.frame:
                self.take((target-self.frame)/FPS,live=live)
            action()
            wait(220)
        self.take((start+duration-self.frame)/FPS,live=live)

    def analysis(self):
        self.voiceover("intro","观颜听语","从识别依据到对话调节，看看真实的模型输出怎样进入陪伴。")
        self.w.nav_buttons[8].click()
        until(lambda:self.w.lab.loaded)
        view=self.w.lab.view

        def press(selector):
            evaluate(view,f"document.querySelector({json.dumps(selector)}).click()")
            wait(120)

        def cohort(value):
            evaluate(view,"document.querySelector('#scope').value='"+value+"';"+
                     "document.querySelector('#scope').dispatchEvent(new Event('change',{bubbles:true}))")
            wait(180)

        wait(260)
        self.voiceover("compare","01  算法评估","五种方案使用相同样本。点开混淆矩阵，查看按类别统计的误判。",[
            (.51,lambda:press("[data-key=tab][data-value=matrix]")),
            (.76,lambda:press('[data-cell="1-0"]'))])
        cohort("emotiontalk")
        press("[data-key=tab][data-value=rules]")
        press('[data-trial-id="0"]')
        self.voiceover("pair","01  规则实验","固定原 C 为对照，逐个启用保护规则，复算同一批片段的结果。",[
            (.34,lambda:press('[data-guard="1"]')),
            (.66,lambda:press('[data-guard="2"]'))])
        assert evaluate(view,"lab.experiment()[3].net") == 31
        self.voiceover("gains","01  原片复测","EmotionTalk 探索性复测   /   500 条 × 4 种输入条件，完整 C2 比原 C 多命中 31 次。",[
            (.38,lambda:evaluate(view,"window.scrollTo(0,document.body.scrollHeight)"))])
        cohort("history")
        evaluate(view,"window.scrollTo(0,0)")
        wait(180)
        assert evaluate(view,"lab.experiment()[3].net")==-128
        self.voiceover("loss","01  历史回放","7,247 条历史样本   /   对照原 C，负向召回提高 0.93 个百分点，准确率下降 0.32 个百分点。")

    def decision(self,index,name,caption):
        demo=self.w.demo
        demo.select(index)
        until(lambda:demo.transport._ready)
        demo.transport.audio.setVolume(0)
        self.say("02  决策过程","演示中心   /   "+demo.clip.title+"　·　查看本条样例的整段判断")
        wait(180)
        self.take(1.3)
        layer=QFrame(self.w)
        layer.setGeometry(self.w.rect())
        layer.setObjectName("traceLayer")
        layer.setStyleSheet("QFrame#traceLayer{background:rgba(13,38,33,0.48);}")
        box=QVBoxLayout(layer)
        dlg=DecisionDialog(demo_decisions(demo.clip),layer)
        dlg.setParent(layer,Qt.WindowType.Widget)
        dlg.setAutoFillBackground(True)
        dlg.setStyleSheet("QDialog{background:white;border-radius:14px;}")
        dlg.setFixedSize(1200,778)
        box.addWidget(dlg,0,Qt.AlignmentFlag.AlignCenter)
        layer.show()
        dlg.show()
        until(lambda:evaluate(dlg.view,"!!window.routeView"))

        def choose(i):
            evaluate(dlg.view,f"document.querySelectorAll('[data-step]')[{i}].click()")
            wait(180)

        choose(0)
        self.voiceover(name,"02  决策过程",caption,[
            (.19,lambda:choose(1)),(.41,lambda:choose(2)),(.81,lambda:choose(3))])
        layer.hide()
        layer.deleteLater()
        wait(100)

    def spoken(self):
        self.w._open_studio()
        studio=self.w.studio
        studio.page.setAudioMuted(True)
        until(lambda:studio.online and self.js("!!document.querySelector('#talk-immerse').getClientRects().length"))
        bridge=studio.bridge
        assert bridge.speaker.available and not bridge.gateway.direct.active and not studio.store.settings["cloud"]
        assert "本地引导" in self.js("document.querySelector('#talk-status').textContent")
        voice_events=[]
        reply=[]
        bridge.voice.emitted.connect(lambda raw:voice_events.append(json.loads(raw)["type"]))
        bridge.speaker.done.connect(lambda key,value,error:reply.append(base64.b64decode(value["audio"])) if value else None)

        def stage():
            return self.js("document.querySelector('#mic-room').dataset.phase")

        def configure():
            self.click("#talk-immerse")
            self.click("#mic-ideas")
            self.click("#mic-review")

        # No device enumeration. Only the built-in synthetic file can start.
        def examples_only(key):
            bridge.voice.listed.emit(key,{"example":True,"devices":[]},"")

        original=bridge.voice.control

        def sample_input(data):
            if data.get("action")=="start":
                assert data["device"]=="example" and not data["allowMic"]
            return original(data)

        with patch.object(bridge.voice,"devices",examples_only),patch.object(bridge.voice,"control",sample_input):
            wait(350)
            self.voiceover("voice","03  沉浸陪伴","本机真实识别，使用内置合成发言。全程不开麦，不请求在线模型。",[(.26,configure)])
            self.click("#mic-example")
            until(lambda:stage() in ("prepare","listen"),10)
            assert self.js("document.getElementById('voice-space').open")
            self.say("03  语音准备","首次加载模型需要一些时间，已略去等待。此时还没有开麦。")
            if stage()=="prepare":
                wait(250)
                self.take(.85,live=True)
            until(lambda:"listening" in voice_events,125)
            example=speech(SAMPLE)
            start=self.frame
            self.sounds.append((start,example[None,:]*.91))
            self.say("03  实时暂判","音量和转写随语音更新。句中暂判仅供参考，停顿后再核对整句。")
            self.take(len(example)/RATE+.25,live=True)
            until(lambda:stage()=="review",35)
            assert "preview" in voice_events and "final" in voice_events
            assert not bridge.voice.turn and self.js("!document.querySelector('#mic-trace').hidden")
            wait(160)
            assert self.w.grab().save(str(CACHE/"companion.png"))
            self.voiceover("review","03  核对整句","识别为偏负向。可以修改转写、查看决策，或取消采用本句线索。",live=True)
            self.click("#mic-next")
            until(lambda:bool(reply),80)
            until(lambda:self.js("document.querySelector('#voice-space').dataset.speaking==='true'"))
            assert not bridge.voice.turn
            assert "本地样例引导" in self.js("document.querySelector('#space-route').textContent")
            filename=CACHE/"guide.wav"
            filename.write_bytes(joined_audio(reply))
            say=speech(filename)
            self.say("03  小观回应","本段为本地样例引导，使用本机 Serena 朗读。联网对话需单独授权。")
            self.sounds.append((self.frame,say[None,:]*.91))
            self.take(len(say)/RATE+.42,live=True)
            assert len(reply)==1, "The sample voice changed, check sentence timing before mixing"
            until(lambda:stage()=="done")
            self.take(1.1,live=True)
            self.click("#mic-end")
            wait(400)
            assert not bridge.voice.turn and not bridge.voice.decision
            self.voiceover("finish","03  回到聊天","保留本轮聊天，随时可以表达真实感受，再选练习和复测。",[
                (.40,lambda:self.click("#talk-mood")),
                (.76,lambda:self.click("#talk-dlg-close"))])

    def record(self):
        self.brand.setText("观颜听语   /   研究与陪伴")
        self.analysis()
        self.w.nav_buttons[7].click()
        until(lambda:self.w.demo.transport._ready)
        self.decision(3,"hold","「一次选择」   /   两项预期增量均为负，C2 保留教师初判。")
        self.decision(5,"accept","「微笑的眼睛」   /   两项预期增量均为正，C2 采用偏正向候选。")
        self.spoken()
        print("duration",self.frame/FPS,flush=True)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out",type=Path,default=FOLDER/"观颜听语-研究与陪伴.mp4")
    args=parser.parse_args()
    configure_environment()
    app=QApplication([])
    takes=voices(CACHE)
    args.out.parent.mkdir(parents=True,exist_ok=True)
    draft=args.out.with_suffix(".recording.mp4")
    capture=FeatureCapture(draft)
    capture.takes=takes
    try:
        capture.record()
        capture.save()
    finally:
        capture.close()
        app.processEvents()
    draft.replace(args.out)


if __name__=="__main__":
    main()
