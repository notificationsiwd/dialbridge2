@echo off
title DialBridge First-Run Setup & Launcher
setlocal enabledelayedexpansion

set "CONFIG_DIR=%APPDATA%\DialBridge"
set "CONFIG_FILE=%CONFIG_DIR%\config.env"

if not exist "%CONFIG_DIR%" mkdir "%CONFIG_DIR%"

if not exist "%CONFIG_FILE%" (
  echo ============================================
  echo   DialBridge First-Run Setup (Windows)
  echo ============================================
  echo Your keys stay strictly on this PC.
  echo.
  set /p "LICENSE_KEY=Enter your DialBridge License Key: "
  set /p "LICENSE_SERVER_URL=License Server URL [https://dialbridge.ai.studio]: "
  if "!LICENSE_SERVER_URL!"=="" set "LICENSE_SERVER_URL=https://dialbridge.ai.studio"
  set /p "OPENROUTER_API_KEY=Enter your OpenRouter API Key (optional for AI Voice): "
  set /p "MASTER_ADMIN_EMAIL=Create Admin Email: "
  set /p "MASTER_ADMIN_PASSWORD=Create Admin Password: "

  (
    echo NODE_ENV=production
    echo PORT=3000
    echo COMMERCIAL_MODE=true
    echo LICENSE_KEY=!LICENSE_KEY!
    echo LICENSE_SERVER_URL=!LICENSE_SERVER_URL!
    echo OPENROUTER_API_KEY=!OPENROUTER_API_KEY!
    echo MASTER_ADMIN_EMAIL=!MASTER_ADMIN_EMAIL!
    echo MASTER_ADMIN_PASSWORD=!MASTER_ADMIN_PASSWORD!
  ) > "%CONFIG_FILE%"

  echo.
  echo Saved securely to %CONFIG_FILE%
)

echo Starting DialBridge on http://localhost:3000 ...
for /f "usebackq tokens=1,* delims==" %%A in ("%CONFIG_FILE%") do (
  set "%%A=%%B"
)

start "" "http://localhost:3000"
if exist "DialBridge.exe" (
  "DialBridge.exe"
) else (
  node "dialbridge-server.cjs"
)
pause
