"""Yield to the real Qt event loop, including media and WebEngine workers."""
from PySide6.QtCore import QEventLoop, QTimer


def wait(milliseconds):
    loop = QEventLoop()
    QTimer.singleShot(milliseconds, loop.quit)
    loop.exec()
