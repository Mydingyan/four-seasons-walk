@echo off
setlocal
cd /d "%~dp0"
set "WALK_NODE=node.exe"
where node.exe >nul 2>&1
if errorlevel 1 (
  if exist node-path.local (
    set /p WALK_NODE=<node-path.local
  ) else (
    echo Please install Node.js 22 or newer, or open the standalone HTML.
    pause
    exit /b 1
  )
)
"%WALK_NODE%" tools/start.mjs
if errorlevel 1 pause
