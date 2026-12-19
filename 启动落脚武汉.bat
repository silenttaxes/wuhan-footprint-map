@echo off
chcp 65001>nul
where node >nul 2>nul
if errorlevel 1 (
  echo 未找到 Node.js，请先安装 Node.js 20 或更高版本。
  pause
  exit /b 1
)
cd /d "%~dp0"
node server.mjs --port 4320
pause
