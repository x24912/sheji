@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - agent feedback loop

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] node.exe not found in PATH. Install Node.js 18+ first.
  echo.
  pause
  exit /b 1
)

echo ============================================================
echo   Starting AI feedback loop
echo     watch src/ + tests/  ->  typecheck + unit tests
echo     results: agent-loop\summary.json  and  last-run.log
echo.
echo   Keep this window OPEN while the AI edits the code.
echo   Ctrl+C or closing the window stops it.
echo ============================================================
echo.

node "%~dp0agent_loop.mjs" %*

echo.
echo [agent-loop] stopped.
pause
