@echo off
chcp 936 >nul
cd /d "%~dp0"

rem ============================================================
rem   开发操作台 启动脚本（独立进程，不依赖 WorkBuddy / IDE）
rem   双击运行；已在运行则只打开页面，不会起第二个实例。
rem ============================================================

set "PYW=%~dp0.venv\Scripts\pythonw.exe"
if not exist "%PYW%" set "PYW=%~dp0runtime\python\pythonw.exe"
if not exist "%PYW%" set "PYW=pythonw.exe"
if "%PYW%"=="pythonw.exe" (
  echo [ERROR] Python not found. Please run "安装.bat" first.
  pause
  exit /b 1
)

if not exist "out" mkdir "out"

netstat -ano | findstr /c:"127.0.0.1:3001" | findstr /c:"LISTENING" >nul 2>&1
if not errorlevel 1 goto open

echo 正在启动操作台服务...
start "" /b "%PYW%" "%~dp0console\server.py" >nul 2>&1

set /a n=0
:wait
set /a n+=1
netstat -ano | findstr /c:"127.0.0.1:3001" | findstr /c:"LISTENING" >nul 2>&1
if not errorlevel 1 goto open
if %n% geq 20 goto fail
ping -n 2 127.0.0.1 >nul
goto wait

:fail
echo.
echo [失败] 服务没起来，看看 out\server.log 最后几行。
echo 常见原因：端口 3001 被别的程序占用。
pause
exit /b 1

:open
start "" http://localhost:3001
exit /b 0
