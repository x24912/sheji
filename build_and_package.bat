@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - build and package

echo ============================================================
echo   Diagram Studio v0.5.0 - build and package
echo   ^(please close the running application first^)
echo ============================================================
echo.
echo --- [1/4] typecheck ---
call npm run typecheck
if errorlevel 1 echo [WARN] typecheck reported problems - build continues
echo.
echo --- [2/4] unit tests ---
call npm test
if errorlevel 1 echo [WARN] some tests failed - please read the output above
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
echo   Finished. exe files in the dist folder:
echo ============================================================
dir /b "dist\*.exe"
echo.
echo Next: copy  "Diagram Studio ... 0.5.0.exe"  from dist to the Desktop.
echo.
pause
