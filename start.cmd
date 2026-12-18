@echo off
chcp 65001 >nul
setlocal EnableExtensions DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "PYTHONPATH="
set "PYTHONHOME="
set "PYTHONDONTWRITEBYTECODE=1"
set "QT_MEDIA_BACKEND=ffmpeg"
set "EMOTION_ASSISTANT_STATE_ROOT=%CD%"
if not exist "%CD%\.venv\Scripts\python.exe" set "EMOTION_ASSISTANT_STATE_ROOT=%CD%\..\人工智能"
set "BIN=%EMOTION_ASSISTANT_STATE_ROOT%\.venv\Scripts"
if not exist "%BIN%\python.exe" goto missing
if "%~1"=="" goto window
if /i "%~1"=="--demo" if "%~2"=="" goto window
"%BIN%\python.exe" -m emotion_assistant %*
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
:window
start "" "%BIN%\pythonw.exe" -m emotion_assistant %*
set "RC=%ERRORLEVEL%"
popd
exit /b %RC%
:missing
echo 找不到 Python 环境。请将「观颜听语」与「人工智能」放在同一目录，或在本项目内配置 .venv。
if "%~1"=="" pause
popd
exit /b 1
