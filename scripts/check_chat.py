"""Verify the real Qt ↔ JS ↔ authenticated gateway path with a local fake provider.

All dialogs and activity history use a temporary profile. Only dummy input and a
throwaway key reach the test process. The gateway's fetch is replaced before import.
"""
from __future__ import annotations

import argparse
import gc
import json
import os
from pathlib import Path
from time import monotonic
from tempfile import TemporaryDirectory
from unittest.mock import patch

from .check_presentation import QApplication, Controller, MainWindow, StudioStore, configure_environment, wait, wait_for
from emotion_assistant import deepseek_service
from emotion_assistant.demo_catalog import load_catalog
from emotion_assistant.observation import EMOJI, TONE
from emotion_assistant.studio_profile import StudioProfile


class ChatProbe:
    def __init__(self, window, log, pictures=None):
        self.w, self.studio = window, window.studio
        self.log = log
        self.pictures = pictures
        self.errors = []

    def js(self, expression):
        result = []
        self.studio.page.runJavaScript(expression, 0, result.append)
        wait_for(lambda: result)
        assert not self.errors, self.errors
        return result[0]

    def text(self, element):
        return self.js(f"document.querySelector({json.dumps(element)})?.textContent") or ""

    def shown(self, element):
        return self.js(f"!!document.querySelector({json.dumps(element)})?.getClientRects().length")

    def click(self, selector):
        wait_for(lambda: self.shown(selector))
        target = f"document.querySelector({json.dumps(selector)})"
        assert not self.js(f"{target}.disabled"), selector
        self.js(f"{target}.click()")
        wait(45)

    def fill(self, selector, value):
        self.js("(()=>{const e=document.querySelector("+json.dumps(selector)+");e.value="+json.dumps(value)+
                ";e.dispatchEvent(new Event('input',{bubbles:true}));})()")

    def say(self, text, *, expect_reply=False, keyboard=False):
        self.fill("#talk-input", text)
        if keyboard:
            self.js("document.querySelector('#talk-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true}))")
            assert self.js("document.querySelector('#talk-input').value") == text
            self.js("document.querySelector('#talk-input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))")
        else:
            self.click("#talk-send")
        if expect_reply:
            wait_for(lambda: not self.shown("#talk-typing"))
        assert self.js("document.querySelector('#talk-input').value") == ""
        assert text in self.text("#talk-log")

    def shot(self, name):
        if self.pictures:
            wait(160)
            assert self.w.grab().save(str(self.pictures / (name+".png")))

    @property
    def requests(self):
        if not self.log.exists():
            return []
        return [json.loads(s) for s in self.log.read_text(encoding="utf8").splitlines()]

    def last(self):
        wait_for(lambda: bool(self.requests))
        req = self.requests[-1]
        assert req["model"] == "deepseek-flash" and req["thinking"]["type"] == "disabled"
        assert req["response_format"] == {"type": "json_object"}
        return req["input"]

    def selected(self):
        return self.js("document.querySelector('#walk-options button[aria-pressed=true]').value")

    def connect(self, *, shared_context=True, reuse=False):
        self.click("#talk-connect")
        assert self.shown("#talk-connect-panel")
        assert self.js("document.querySelector('#chat-env').disabled")
        assert self.js("document.querySelector('#chat-key').disabled")
        if reuse:
            assert self.text("#chat-env") == "复用网关"
        self.click("#chat-consent")
        if self.js("document.querySelector('#chat-use-feeling').checked") != shared_context:
            self.click("#chat-use-feeling")
        self.click("#chat-env")
        wait_for(lambda: not self.shown("#talk-dialog") or self.shown("#talk-error"))
        assert not self.shown("#talk-error"), self.text("#talk-error")
        assert "DeepSeek · 已启用" in self.text("#talk-status")
        assert not self.studio.store.settings["cloud"], "Chat must not authorize the planning gateway"

    def local(self):
        w = self.w
        w.resize(1440, 900)
        w.quick_chat.click()
        self.studio.page.setAudioMuted(True)
        w.tabs.currentChanged.connect(lambda _: self.studio.page.setAudioMuted(True))
        self.studio.page.failed.connect(self.errors.append)
        wait_for(lambda: self.studio.online)
        wait_for(lambda: self.shown("#talk-form"))
        assert "本地引导" in self.text("#talk-status")
        assert self.text("#walk-state") == "自由对话"
        assert self.text("#talk-auto-label") == "自动朗读"
        self.shot("free-chat")
        self.say("我明天要答辩，其实很紧张", keyboard=True)
        assert self.text("#walk-label") == "紧张" and self.selected() == "grounding"
        assert "开场" in self.text("#talk-log")
        self.shot("typed-mood")
        self.click("#talk-mood")
        self.fill("#mood-custom", "sk-" + "x"*32)
        self.click("#mood-apply")
        assert self.shown("#talk-dialog") and "密钥" in self.text("#talk-error")
        assert not self.js("document.querySelector('#mood-custom').value")
        self.fill("#mood-custom", "我其实有点累")
        self.click("#mood-apply")
        assert self.text("#walk-label") == "疲惫" and self.selected() == "break"
        self.click("#walk-modify")
        self.click("#mood-grid [value=angry]")
        self.click("#mood-apply")
        assert self.text("#walk-face") == "😠"
        self.click("#talk-mood")
        self.click("#mood-clear")
        assert self.text("#walk-state") == "自由对话"
        w.return_to_source.click()
        wait(70)
        assert w.tabs.currentIndex() == 5
        w.local_media_page.recognition.custom_mood.click()
        wait_for(lambda: self.shown("#mood-form"))
        self.shot("moods")
        self.fill("#mood-custom", "<img src=x>复杂感受")
        self.click("#mood-apply")
        assert self.text("#walk-label") == "<img src=x>复杂感受"
        assert not self.js("!!document.querySelector('#talk-log img,#walk-label img')")
        w.return_to_source.click()
        wait(60)
        w.profile_button.click()
        wait_for(lambda: self.shown("#profile-form"))
        self.fill("#profile-name", "小蓝")
        self.fill("#profile-scene", "presentation")
        self.fill("#profile-interests", "MODEL_API_KEY=placeholder")
        self.click("#profile-apply")
        assert self.shown("#talk-dialog") and "密钥" in self.text("#talk-error")
        assert not self.js("document.querySelector('#profile-interests').value")
        self.fill("#profile-interests", "画画、长跑")
        self.click("#profile-style [value=listen]")
        self.fill("#profile-activity", "break")
        self.fill("#profile-duration", "120")
        self.fill("#profile-music", "quiet")
        self.click("#profile-save")
        self.shot("profile")
        self.click("#profile-apply")
        wait_for(lambda: not self.shown("#talk-dialog"))
        card = self.studio.bridge.card
        assert card.saved and card.path.is_file()
        assert self.text("#talk-auto-label") == "仅文字"
        assert StudioProfile(card.path).card == card.card
        assert "小蓝" in self.text("#talk-log") and "2 分钟" in self.text("#walk-start")
        assert self.selected() == "break"
        self.say("6分")
        self.say("开始")
        assert self.shown("#walk-active") and "保持安静" in self.text("#walk-audio")
        assert self.js("document.getElementById('walk-clock').max") == 120
        self.say("换一首")
        wait_for(lambda: "正在播放" in self.text("#walk-audio"))
        self.say("关闭声音")
        assert "关闭声音" in self.text("#walk-audio")
        self.say("结束并复测")
        self.say("三分")
        self.say("有帮助")
        assert self.text("#walk-delta") == "困扰自评下降 3 分"
        wait_for(lambda: self.studio.store.records)
        assert len(self.studio.store.records) == 1
        assert not self.studio.store.path.exists()
        data = json.dumps(self.studio.store.export(), ensure_ascii=False)
        assert all(s not in data for s in ["复杂感受", "小蓝", "画画", "长跑", "答辩", "provider", "MODEL_API_KEY"])
        assert not self.requests
        self.click("#talk-more")
        self.click("#talk-extra .menu-link:nth-child(5)")
        assert self.shown("#history") and "活动前自评 6" in self.text("#history")
        self.click("#chat-return")
        assert self.text("#walk-delta") == "困扰自评下降 3 分"
        self.click("#talk-profile")
        self.fill("#profile-activity", "auto")
        self.fill("#profile-music", "guitar")
        self.click("#profile-apply")
        wait_for(lambda: not self.shown("#talk-dialog"))
        assert self.text("#talk-auto-label") == "自动朗读"
        self.click("#talk-reset")
        self.click("#talk-extra .primary")
        assert "小蓝" in self.text("#talk-log") and "复杂感受" not in self.text("#talk-log")
        assert self.shown("#walk-ready")
        assert not w._device_check_started and not w.controller.session_id
        print("PASS · home, chat, check-in, emoji, local profile, commands, audio, assessment, history and reset", flush=True)

    def missing_audio_hint(self):
        """The cue card and the original evidence must name the same channels."""
        self.w._open_studio({
            "kind": "regulation-observation", "schemaVersion": 1, "source": "session",
            "start": 0, "end": 8, "combined": "negative", "conflict": True,
            "audio": "missing", "visual": "positive",
            "recognition": {"model": "C2", "modalities": ["visual", "text"], "text": "negative"},
        })
        wait_for(lambda: self.text("#walk-state") == "待确认")
        assert self.text("#walk-hint") == "画面与文字有分歧，优先听你怎么说。"
        assert "声音" not in self.text("#walk-channels") and self.selected() == "break"
        self.say("我其实很紧张")
        assert "分歧" not in self.text("#walk-hint") and self.selected() == "grounding"
        self.click("#walk-why")
        assert "画面偏正向，文字偏负向。画面与文字有分歧。" in self.text("#talk-extra")
        self.click("#talk-dlg-close")
        print("PASS · visual/text conflict, user correction and original evidence", flush=True)

    def cloud(self, packet):
        w = self.w
        w._open_studio({**packet, "source": "file"})
        self.studio.page.setAudioMuted(True)
        wait_for(lambda: self.text("#walk-state") == "待确认")
        assert self.selected() == "break"
        self.shot("file")
        self.say("测试之前的离线内容")
        self.connect()
        assert not self.requests, "No model access before the first authorized turn"
        self.say("我在准备答辩", expect_reply=True)
        request = self.last()
        assert request["situation"] == "" and request["recent"] == []
        assert request["preference"] == "listen"
        assert "DeepSeek" in self.text("#talk-log li:last-child .talk-entry small")
        assert "未附情绪标签" in self.text("#talk-log li:last-child small")
        self.click("#walk-accept")
        self.say("我想先说说开场", expect_reply=True)
        assert "偏负向" in self.last()["situation"]
        assert "随附感受「偏负向」" in self.text("#talk-log li:last-child small")
        self.say("识别错了，我其实很紧张", expect_reply=True)
        request = self.last()
        assert "紧张" in request["situation"] and "偏负向" not in request["situation"]
        assert "随附感受「紧张」" in self.text("#talk-log li:last-child small")
        assert not request["recent"]
        assert self.text("#walk-label") == "紧张" and self.selected() == "grounding"
        self.click("#walk-why")
        assert "偏负向" in self.text("#talk-extra") and "紧张" in self.text("#talk-extra")
        self.click("#talk-dlg-close")
        self.say("我担心的是提问环节", expect_reply=True)
        assert any("识别错了" in r["text"] for r in self.last()["recent"])
        self.say("给点建议", expect_reply=True)
        assert self.last()["preference"] == "ideas"
        self.say("我想试一种别的办法", expect_reply=True)
        assert "试试声音休息" in self.text("#talk-chips")
        assert self.shown("#walk-ready") and self.selected() == "grounding"
        self.click("#talk-chips button:first-child")
        assert self.selected() == "break" and self.shown("#walk-ready")
        self.say("模拟超时")
        wait_for(lambda: self.shown("#talk-cancel"))
        self.click("#talk-cancel")
        assert not self.shown("#talk-typing")
        assert "已停止等待" in self.text("#talk-log")
        self.say("模拟接口故障", expect_reply=True)
        assert "没有收到有效" in self.text("#talk-log")
        assert "失败" in self.text("#talk-status")
        self.say("接着刚才的事情说", expect_reply=True)
        assert "失败" not in self.text("#talk-status")
        self.click("#talk-connect")
        self.click("#chat-use-feeling")
        self.click("#chat-env")
        wait_for(lambda: not self.shown("#talk-dialog"))
        self.say("还有一件事", expect_reply=True)
        assert self.last()["situation"] == "" and self.last()["preference"] == "open"
        assert "未附情绪标签" in self.text("#talk-log li:last-child small")
        assert not self.last()["recent"]
        assert not any(t in self.log.read_text(encoding="utf8") for t in [
            "小蓝", "画画", "长跑", "测试之前的离线内容", "regulation-observation",
            "recognition", "transcript", "偏正向", "modalities", "offline-test-value"])
        wait_for(lambda: not self.studio.bridge.gateway.pending)
        assert "这条迟到的结果" not in self.text("#talk-log")
        print("PASS · Qt → original gateway → mock provider, consent, mood precedence, suggestions, cancellation and fallback", flush=True)

    def sample(self, packet):
        w = self.w
        g = self.studio.bridge.gateway
        before = len(self.requests)
        records = len(self.studio.store.records)
        w._open_studio(packet)
        self.studio.page.setAudioMuted(True)
        wait_for(lambda: "样例" in self.text("#walk-source"))
        assert not self.shown("#chat-gateway") and "小蓝" not in self.text("#talk-log")
        self.say("这是模拟现场输入")
        assert before == len(self.requests) and not g.reuse_for_sample
        self.click("#talk-profile")
        assert not self.shown("#profile-save")
        assert self.js("document.getElementById('profile-name').value") == ""
        self.fill("#profile-name", "临时演示者")
        self.click("#profile-apply")
        assert self.studio.bridge.card.card["name"] == "小蓝"
        self.connect(reuse=True)
        assert g.reuse_for_sample
        self.say("说说刚才的感受", expect_reply=True)
        r = self.last()
        assert "虚构" in r["situation"] and "偏负向" in r["situation"] and not r["recent"]
        assert "样例情境「偏负向」" in self.text("#talk-log li:last-child small")
        assert "临时演示者" not in json.dumps(r, ensure_ascii=False)
        self.say("识别错了，我其实有点紧张", expect_reply=True)
        assert "紧张" in self.last()["situation"] and self.selected() == "grounding"
        assert "样例情境「紧张」" in self.text("#talk-log li:last-child small")
        self.click("#walk-start")
        self.say("继续聊聊答辩的事", expect_reply=True)
        assert self.last()["phase"] == "running" and self.last()["step"]
        self.say("下一步")
        assert self.text("#walk-step-name").startswith("2 /")
        self.say("结束并复测")
        self.say("跳过")
        assert "跳过" in self.text("#walk-complete")
        assert len(self.studio.store.records) == records
        w.return_to_source.click()
        wait_for(lambda: not g.reuse_for_sample)
        assert w.tabs.currentIndex() == 7
        assert g.direct.active and not g.sample.active
        w._navigate(5)
        w.quick_chat.click()
        wait_for(lambda: self.text("#walk-state") == "自由对话")
        assert "小蓝" in self.text("#talk-log") and "临时演示者" not in self.text("#talk-log")
        self.click("#talk-connect")
        self.click("#chat-off")
        wait_for(lambda: not g.direct.active)
        w._open_studio(packet)
        wait_for(lambda: "样例" in self.text("#walk-source"))
        self.connect()
        assert g.sample.active and not g.direct.active
        self.say("换个思路", expect_reply=True)
        assert "虚构" in self.last()["situation"]
        w.return_to_source.click()
        wait_for(lambda: not g.sample.active)
        w._navigate(5)
        w.quick_chat.click()
        wait_for(lambda: self.text("#walk-state") == "自由对话")
        assert "本地引导" in self.text("#talk-status")
        self.click("#talk-profile")
        self.click("#profile-remove")
        self.click("#talk-extra .confirm")
        wait_for(lambda: not self.studio.bridge.card.path.exists())
        assert self.studio.bridge.card.card is None and not self.studio.bridge.gateway.pending
        assert not w.controller.session_id and not w._device_check_started
        print("PASS · demo is isolated by default, one-sample consent, personal connection and temporary profiles remain separate", flush=True)

    def inference(self):
        """Opt-in real C2/ASR run on the first packaged recording, never a live device."""
        w, page = self.w, self.w.local_media_page
        panel = page.recognition
        w._navigate(7)
        wait_for(lambda: w.demo.transport._ready)
        name = w.demo.clip.title
        start = monotonic()
        print("Starting local C2 recheck", name, flush=True)
        w.demo.recheck.click()
        wait_for(lambda: w.tabs.currentIndex() == 5 and panel.busy)
        wait_for(lambda: page._worker is None and not panel.busy, seconds=660)
        cue = panel.data
        assert cue and cue["source"] == "demo", page.status.text()[:160]
        assert cue["recognition"]["model"] == "C2"
        assert set(cue["recognition"]["modalities"]) == {"audio", "visual", "text"}
        assert panel.face.text() == EMOJI[cue["combined"]]
        assert not {"path", "transcript", "distressEstimate", "scores"}.intersection(cue)
        self.shot("c2-inference")
        prior = len(self.requests)
        panel.continue_button.click()
        w.studio.page.setAudioMuted(True)
        wait_for(lambda: w.tabs.currentIndex() == 6 and "样例" in self.text("#walk-source"))
        assert self.text("#walk-label") == TONE[cue["combined"]]
        assert self.text("#walk-face") == panel.face.text()
        for index, direction in enumerate([cue["audio"], cue["visual"], cue["recognition"]["text"]], 1):
            if direction in TONE:
                assert TONE[direction] in self.text(f"#walk-channels div:nth-child({index}) dd")
        assert self.selected() == {"negative":"break", "neutral":"grounding", "positive":"task_split"}[cue["combined"]]
        self.shot("c2-chat")
        assert prior == len(self.requests)
        self.connect()
        self.say("请陪我聊一会儿", expect_reply=True)
        assert TONE[cue["combined"]] in self.last()["situation"]
        assert "transcript" not in json.dumps(self.last())
        assert self.last()["recent"] == []
        self.say("识别错了，我其实有点紧张", expect_reply=True)
        assert self.text("#walk-label") == "紧张" and "紧张" in self.last()["situation"]
        self.say("6分")
        self.say("开始")
        self.say("结束并复测")
        self.say("4分")
        self.say("有帮助")
        assert self.text("#walk-delta") == "困扰自评下降 2 分"
        print("PASS · local inference → JS check-in → isolated fake DeepSeek → correction → immediate assessment",
              name, cue["combined"], f"{monotonic()-start:.1f}s", flush=True)

    def shared_gateway(self):
        gateway = deepseek_service.DeepSeekService()
        try:
            gateway.start(key="offline-test-value")
            self.click("#talk-connect")
            self.click("#chat-gateway")
            self.fill("#gateway", gateway.address)
            self.fill("#token", gateway.token)
            self.click("#cloud")
            self.click("#save-settings")
            wait_for(lambda: self.studio.store.settings["cloud"])
            wait_for(lambda: self.js("document.querySelector('#token').value") == "")
            self.click("#chat-return")
            assert "共享网关" in self.text("#talk-status")
            self.click("#talk-mood")
            self.click("#mood-grid [value=anxious]")
            self.click("#mood-apply")
            self.say("我在准备自己的开场白", expect_reply=True)
            assert self.last()["situation"] == ""
            self.click("#talk-connect")
            assert self.text("#chat-env") == "应用偏好"
            assert not self.js("document.querySelector('#chat-use-feeling').checked")
            self.click("#chat-use-feeling")
            self.click("#chat-env")
            wait_for(lambda: not self.shown("#talk-dialog"))
            self.say("你可以听听我的想法吗", expect_reply=True)
            assert "紧张" in self.last()["situation"]
            assert not self.last()["recent"]
            assert not self.studio.bridge.gateway.direct.active
            self.click("#talk-connect")
            self.click("#chat-off")
            wait_for(lambda: not self.studio.store.settings["cloud"])
            assert not self.studio.store.token
            print("PASS · existing gateway connection and separate permission for sharing the current feeling", flush=True)
        finally:
            gateway.stop()

    def repeat_turns(self, count):
        """Simulate fast send/cancel/retry sequences without any real provider access."""
        if not count:
            return
        self.connect()
        gateway = self.studio.bridge.gateway
        start = len(self.requests)
        def state(n):
            return (n, self.text("#talk-status"), self.js("document.getElementById('talk-log').innerText.slice(-280)"),
                    self.last()["text"], len(gateway.pending), gateway.direct.active)
        for n in range(count):
            if n % 9 == 0:
                self.say("模拟超时")
                assert self.shown("#talk-cancel"), state(n)
                self.click("#talk-cancel")
            if n % 13 == 0:
                self.say("模拟接口故障", expect_reply=True)
                assert "失败" in self.text("#talk-status"), state(n)
            self.say(f"第{n+1}轮，想聊聊表达", expect_reply=True, keyboard=True)
            assert "DeepSeek" in self.text("#talk-log li:last-child small"), state(n)
            assert not gateway.pending and not gateway.deadlines.isActive()
            if n % 4 == 0:
                gc.collect()
        self.click("#talk-connect")
        self.click("#chat-off")
        wait_for(lambda: not gateway.direct.active)
        assert "迟到的结果" not in self.text("#talk-log")
        delivered = [r["input"]["text"] for r in self.requests[start:]]
        assert [s for s in delivered if s.startswith("第")] == [
            f"第{n+1}轮，想聊聊表达" for n in range(count)
        ], "A normal turn was dropped or sent more than once"
        assert delivered.count("模拟接口故障") == len(range(0, count, 13))
        assert delivered.count("模拟超时") <= len(range(0, count, 9))
        print(f"PASS · {count} sequential replies with interleaved cancellations, gateway errors and garbage collection", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--screens", type=Path)
    parser.add_argument("--stress", type=int, default=0, help="Extra synthetic desktop chat turns with deliberate cancellations and retries.")
    parser.add_argument("--inference", action="store_true", help="Also run the original C2 models and speech transcription on a local sample.")
    args = parser.parse_args()
    if args.screens:
        args.screens.mkdir(parents=True, exist_ok=True)
    configure_environment()
    app = QApplication([])
    with TemporaryDirectory(prefix="chat-check-") as folder:
        root = Path(folder)
        config, log = root / ".env", root / "requests.jsonl"
        config.write_text("MODEL_API_KEY=offline-test-value\nMODEL_NAME=deepseek-flash\n", encoding="utf8")
        stub = Path(__file__).with_name("_mock_provider.mjs").resolve()
        with (patch.object(deepseek_service, "SERVICE", stub),
              patch.object(deepseek_service, "CONFIG", config),
              patch.dict(os.environ, {"STUDIO_TEST_FILE": str(log), "GUANYAN_SYSTEM_VOICE":"1"})):
            w = MainWindow(Controller(database=":memory:"))
            w.studio.store = StudioStore(root / "records.json")
            w.demo.transport.mute.setChecked(True)
            w.show()
            wait(200)
            try:
                check = ChatProbe(w, log, args.screens)
                check.local()
                check.missing_audio_hint()
                clips, failures = load_catalog()
                assert not failures
                packet = clips[0].packet
                assert packet["source"] == "demo" and packet["combined"] == "negative"
                check.cloud(packet)
                check.sample(packet)
                check.shared_gateway()
                check.repeat_turns(args.stress)
                if args.inference:
                    check.inference()
                assert not check.errors
            finally:
                w.close()
                wait(250)
                app.processEvents()


if __name__ == "__main__":
    main()
