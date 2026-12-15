@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 零镜 ZeroFocus - 安装

echo ============================================
echo   零镜 ZeroFocus · 一键安装
echo ============================================
echo.
echo 安装会下载约 300MB 依赖（Python / ffmpeg），请确保联网。
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0安装.ps1"
if errorlevel 1 (
  echo.
  echo [安装失败] 请看上面的错误信息，或查看 install.log
  pause
  exit /b 1
)

echo.
echo [安装完成] 以后双击「启动操作台.bat」即可使用。
pause
