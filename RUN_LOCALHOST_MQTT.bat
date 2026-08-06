@echo off
setlocal

set "APP_DIR=C:\Users\Lenovo\Documents\Codex\2026-06-30\apa\tuya light control simulasi"
set "NODE_EXE=C:\Users\Lenovo\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
set "PORT=4177"

echo Starting OpenBeken MQTT Light Control local server...
echo Folder: %APP_DIR%
echo URL:    http://localhost:%PORT%
echo.

for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":%PORT% " ^| findstr "LISTENING"') do (
  echo Stopping existing process on port %PORT%: %%p
  taskkill /PID %%p /F >nul 2>nul
)

cd /d "%APP_DIR%"

if not exist "%NODE_EXE%" (
  echo Node runtime not found:
  echo %NODE_EXE%
  pause
  exit /b 1
)

echo Server is running. Keep this window open.
echo Open http://localhost:%PORT% in your browser.
echo.
"%NODE_EXE%" server.js

echo.
echo Server stopped.
pause
