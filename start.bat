@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 for /d %%D in ("%LOCALAPPDATA%\Programs\mk-family-node\node-*") do set "PATH=%%D;%PATH%"
echo === MK Family WhatsApp AI Bot: http://localhost:3000  (Ctrl+C = stop) ===
if not exist "node_modules" call npm.cmd install --no-audit --no-fund
call npm.cmd start
pause
