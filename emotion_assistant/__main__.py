from __future__ import annotations

import argparse
import multiprocessing
import os
import sys

from . import APP_TITLE
from .paths import configure_environment, DATA, REPORTS


def main():
    configure_environment()
    parser = argparse.ArgumentParser(description=APP_TITLE)
    parser.add_argument("--demo", action="store_true", help="直接打开实测演示中心")
    parser.add_argument("--smoke", action="store_true", help="离屏界面启动验证，不打开设备")
    parser.add_argument("--screenshot", action="store_true", help="离屏模拟截图，不打开设备")
    args = parser.parse_args()
    if args.smoke or args.screenshot:
        os.environ["QT_QPA_PLATFORM"] = "offscreen"
    os.environ.setdefault("QT_MEDIA_BACKEND", "ffmpeg")
    from PySide6.QtCore import QLockFile, QTimer
    from PySide6.QtWidgets import QApplication, QMessageBox
    from .controller import Controller
    from .desktop_entry import listen, raise_existing
    from .ui import MainWindow
    app = QApplication(sys.argv[:1])
    app.setApplicationName(APP_TITLE)
    app.setApplicationDisplayName(APP_TITLE)
    guard = QLockFile(str(DATA / "desktop.lock"))
    guard.setStaleLockTime(0)
    interactive = not (args.smoke or args.screenshot)
    if interactive and not guard.tryLock(50):
        if not raise_existing(args.demo):
            QMessageBox.information(None, "观颜听语", "已有窗口正在使用本机记录，请回到已打开的观颜听语。")
        return 0
    controller = Controller(database=":memory:" if args.smoke or args.screenshot else None)
    window = MainWindow(controller)
    if args.demo:
        window.tabs.setCurrentWidget(window.demo)
    if interactive:
        listen(window)
    window.show()
    if args.screenshot:
        QTimer.singleShot(1000, lambda: window.grab().save(str(REPORTS / "desktop-preview.png")))
    if args.smoke or args.screenshot:
        QTimer.singleShot(1500 if args.screenshot else 500, window.close)
    app.aboutToQuit.connect(controller.shutdown)
    return app.exec()


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
