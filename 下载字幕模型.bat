@echo off
chcp 936 >nul
cd /d "%~dp0"

rem ============================================================
rem   预下载字幕识别模型（约 500MB）
rem   网络好时先运行这个，之后识别字幕完全离线、再不看镜像脸色
rem   下载源自动探测：官方 huggingface.co 优先，失败切国内镜像
rem ============================================================

set "PY=%~dp0.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=%~dp0runtime\python\python.exe"
if not exist "%PY%" set "PY=python.exe"

echo 正在准备字幕模型（首次约 500MB，请保持联网）...
"%PY%" "%~dp0gen_subtitles.py" --prepare
echo.
pause
