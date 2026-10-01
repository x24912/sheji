@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - typecheck / test / package
echo.
echo ============================================================
echo   Diagram Studio v0.9.0 - rebuild and test
echo   (close the running application first!)
echo ============================================================
echo.
echo --- [1/4] typecheck ---
call npm run typecheck
if errorlevel 1 echo [FAILED] typecheck
echo.
echo --- [2/4] unit tests ---
call npm test
if errorlevel 1 echo [FAILED] unit tests
echo.
echo --- [3/4] build renderer/main ---
call npm run build
if errorlevel 1 echo [FAILED] build
echo.
echo --- [4/4] package Windows exe (nsis + portable) ---
call npm run package:win
if errorlevel 1 echo [FAILED] package
echo.
echo ============================================================
echo   Finished. Files in the dist folder:
echo ============================================================
dir /b "dist\*.exe"
echo.
echo Copy the portable exe (version 0.9.0) from dist to the Desktop
echo to replace the old desktop copy of the application.
echo.
pause
