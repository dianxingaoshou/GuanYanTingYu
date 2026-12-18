"""Raise this project's existing window from either Windows launcher.

Each user-local pipe has one fixed purpose. No paths, application data or
commands are accepted from a client. The database lock remains authoritative.
"""
from hashlib import sha256

from PySide6.QtCore import Qt
from PySide6.QtNetwork import QLocalServer, QLocalSocket
from PySide6.QtWidgets import QApplication

from .paths import DATA


def _name(demo):
    project = sha256(str(DATA.resolve()).casefold().encode()).hexdigest()[:16]
    return "guanyan-" + project + ("-demo" if demo else "-home")


def raise_existing(demo):
    socket = QLocalSocket()
    socket.connectToServer(_name(demo))
    if not socket.waitForConnected(1200):
        return False
    socket.disconnectFromServer()
    return True


def listen(window):
    def launch(server, demo):
        while server.hasPendingConnections():
            client = server.nextPendingConnection()
            client.disconnectFromServer()
            client.deleteLater()
        modal = QApplication.activeModalWidget()
        target = modal if modal is not None else window
        if target.isMinimized():
            target.setWindowState(target.windowState() & ~Qt.WindowState.WindowMinimized)
        # Never interrupt a personal session, activity, file job or dialog.
        if (modal is None and window.session_state in ("idle", "stopped")
                and window.tabs.currentIndex() in (5, 7) and not window.local_media_page.recognition.busy):
            if not demo and window._presenting:
                window._toggle_presentation()
            window._navigate(7 if demo else 5)
        target.raise_()
        target.activateWindow()

    for demo in (False, True):
        server = QLocalServer(window)
        server.setSocketOptions(QLocalServer.SocketOption.UserAccessOption)
        server.newConnection.connect(lambda s=server, d=demo: launch(s, d))
        server.listen(_name(demo))
