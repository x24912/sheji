@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - one click package and upload

echo ============================================================
echo   Diagram Studio v0.8.0
echo   Step 1/2 : build + package exe
echo   Step 2/2 : git commit + push to GitHub
echo ============================================================
echo.

call "%~dp0build_and_package.bat"

echo.
echo ============================================================
echo   Step 2/2 : git commit + push to GitHub
echo ============================================================
echo.

call "%~dp0push_to_github.bat"
