"""Opt-in, billable desktop integration check using only a fictional case.

Run interactively with --live. Never supply a key as a command-line argument.
Never reads the clipboard, recordings, profile, saved activity or real C2 input.
Optional evidence is restricted to the synthetic chat view and its reply.
"""
from __future__ import annotations

import argparse
from getpass import getpass
from pathlib import Path
import sys
from time import monotonic

from .check_chat import ChatProbe
from .check_presentation import QApplication, Controller, MainWindow, StudioStore, configure_environment, wait, wait_for

EXAMPLE = {"kind": "regulation-observation", "schemaVersion": 1, "source": "file",
           "start": 0, "end": 3, "audio": "negative", "visual": "neutral",
           "combined": "negative", "conflict": True,
           "recognition": {"model": "C2", "modalities": ["audio", "visual", "text"], "text": "negative"}}
PROMPT = "明天我要上台做课程答辩。请先回应我刚才选的感受，再给一个简单的开场建议。"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", required=True, help="Allow this synthetic test to incur API usage.")
    parser.add_argument("--voice", action="store_true", help="Also verify native Chinese speech, stop and replay.")
    parser.add_argument("--example", type=Path, help="Save just the fictional reply and app-only images to this directory.")
    args=parser.parse_args()
    if args.example:
        args.example.mkdir(parents=True,exist_ok=True)
    if not sys.stdin.isatty():
        raise SystemExit("Use a private interactive terminal. Do not pipe or log your credential.")
    if args.voice:
        # This particular probe explicitly exercises browser-native voices.
        import os
        os.environ["GUANYAN_SYSTEM_VOICE"]="1"
    configure_environment()
    app = QApplication([])
    w = MainWindow(Controller(database=":memory:"))
    w.studio.store = StudioStore()
    w.resize(1440,900)
    w.show()
    wait(150)
    try:
        check = ChatProbe(w, None, args.example)
        w._open_studio(EXAMPLE)
        w.studio.page.setAudioMuted(True)
        w.studio.page.failed.connect(check.errors.append)
        direct = w.studio.bridge.gateway.direct
        secret = getpass("DeepSeek API Key (one synthetic turn, memory only): ").strip()
        if not secret:
            raise SystemExit("No key supplied")
        try:
            direct.start(key=secret)
        finally:
            del secret
        wait_for(lambda: w.studio.online)
        wait_for(lambda: check.text("#walk-state") == "待确认")
        assert "DeepSeek · 已启用" in check.text("#talk-status")
        assert check.selected() == "break"
        check.click("#walk-modify")
        check.click("#mood-grid [value=anxious]")
        check.click("#mood-apply")
        assert check.text("#walk-label") == "紧张" and check.selected() == "grounding"
        assert not w.studio.store.records and not w.studio.bridge.card.card
        if args.voice:
            from .check_reply_voice import LATEST, READING, completed, events, monitor, started
            # Finish the local acknowledgement before measuring the model turn.
            wait_for(lambda: not check.shown(READING))
            monitor(check)
            assert check.text("#talk-auto-label") == "自动朗读"
            assert not events(check)
        check.shot("confirmed")
        print("Sending a fictional text turn and a corrected mood via", direct.model, flush=True)
        start = monotonic()
        check.say(PROMPT + ("请在三十五个字以内回答。" if args.voice else ""))
        wait_for(lambda: not check.shown("#talk-typing"), seconds=55)
        source = check.text("#talk-log li:last-child small")
        if "DeepSeek" not in source or "失败" in check.text("#talk-status"):
            note = check.text('#talk-log li[data-kind=note]:last-of-type') or check.text('#talk-log li[data-kind=note]')
            raise SystemExit("Live request failed. "+note[:180])
        reply = check.text("#talk-log li:last-child p")
        assert reply and not w.studio.bridge.gateway.pending
        print("Live DeepSeek response", f"{monotonic()-start:.2f}s", reply, flush=True)
        if args.example:
            (args.example/"reply.txt").write_text(reply,encoding="utf8")
        assert "随附感受「紧张」" in source
        if args.voice:
            started(check,0)
            check.shot("speaking")
            completed(check,0,reply)
            check.shot("finished")
            offset=len(events(check))
            check.click(LATEST)
            started(check,offset)
            check.click(LATEST)
            wait_for(lambda: not check.js("speechSynthesis.speaking"))
            assert not w.studio.bridge.gateway.pending
            print("PASS · native speech, per-message replay and interruption", flush=True)
        check.click("#talk-connect")
        check.click("#chat-off")
        wait_for(lambda: not direct.active)
        assert not direct.token and not w._device_check_started and not w.studio.store.records
        print("PASS · credential discarded, no recording or profile retained.", flush=True)
    finally:
        w.close()
        wait(200)
        app.processEvents()


if __name__ == "__main__":
    main()
