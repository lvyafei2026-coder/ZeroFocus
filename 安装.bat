@echo off
chcp 936 >nul
cd /d "%~dp0"
title ZeroFocus Install
setlocal

echo ============================================
echo   ZeroFocus 零镜 - 一键安装
echo ============================================
echo.
echo 安装会下载约 300MB 依赖（Python / ffmpeg），请确保联网。
echo.

rem ---- 定位 PowerShell：用绝对路径，不依赖 PATH ----
set "PS="
if exist "%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS if exist "%SystemRoot%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe" set "PS=%SystemRoot%\SysWOW64\WindowsPowerShell\v1.0\powershell.exe"
if not defined PS if exist "%ProgramFiles%\PowerShell\7\pwsh.exe" set "PS=%ProgramFiles%\PowerShell\7\pwsh.exe"
if not defined PS if exist "%~dp0runtime\pwsh\pwsh.exe" set "PS=%~dp0runtime\pwsh\pwsh.exe"
if not defined PS for /f "delims=" %%i in ('where powershell 2^>nul') do if not defined PS set "PS=%%i"
if not defined PS for /f "delims=" %%i in ('where pwsh 2^>nul') do if not defined PS set "PS=%%i"

rem ---- 安装脚本用 ASCII 文件名，兼容旧包里的中文文件名 ----
set "SCRIPT=%~dp0install.ps1"
if not exist "%SCRIPT%" set "SCRIPT=%~dp0安装.ps1"

if not defined PS goto :NoPS
if not exist "%SCRIPT%" goto :NoScript

echo 使用 PowerShell: %PS%
echo.
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%"
if errorlevel 1 goto :Failed

echo.
echo [安装完成] 以后双击 启动操作台.bat 即可使用。
pause
exit /b 0

:Failed
echo.
echo [安装失败] 请看上面的错误信息，或查看 install.log
pause
exit /b 1

:NoScript
echo.
echo [错误] 未找到安装脚本 install.ps1，请确认下载解压后文件完整。
pause
exit /b 1

:NoPS
echo.
echo [错误] 系统未找到 PowerShell，安装无法继续。
echo.
echo 请任选一种方式修复后重新双击本文件：
echo   1. 控制面板 - 程序 - 启用或关闭 Windows 功能，勾选
echo      Windows PowerShell 2.0（部分精简版 Win10 默认未装）；
echo   2. 安装 PowerShell 7：
echo      https://learn.microsoft.com/powershell/scripting/install/installing-powershell-on-windows
echo   3. 也可以手动打开 PowerShell 窗口后执行：
echo      Set-ExecutionPolicy Bypass -Scope Process -Force
echo      再执行 "%SCRIPT%"
echo.
pause
exit /b 1
