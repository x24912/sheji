@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - run checks once

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] node.exe not found in PATH. Install Node.js 18+ first.
  echo.
  pause
  exit /b 1
)

echo ============================================================
echo   Running typecheck + unit tests once
echo   results -> agent-loop\summary.json
echo ============================================================
echo.

node "%~dp0agent_loop.mjs" --once

echo.
echo [done] see agent-loop\summary.json and agent-loop\last-run.log
pause
