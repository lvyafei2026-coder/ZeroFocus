@echo off
chcp 936 >nul
echo 正在停止操作台服务...
set "found="
for /f "tokens=5" %%a in ('netstat -ano ^| findstr "127.0.0.1:3001" ^| findstr "LISTENING"') do (
  taskkill /PID %%a /F >nul 2>&1
  echo 已停止 PID %%a
  set "found=1"
)
if not defined found echo 服务当前没有在运行。
ping -n 2 127.0.0.1 >nul
