@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Diagram Studio - build and package

echo ============================================================
echo   Diagram Studio v0.9.2 - build and package
echo   ^(please close the running application first^)
echo ============================================================
echo.
echo --- [1/5] typecheck ---
call npm run typecheck
if errorlevel 1 echo [WARN] typecheck reported problems - build continues
echo.
echo --- [2/5] unit tests ---
call npm test
if errorlevel 1 echo [WARN] some tests failed - please read the output above
echo.
echo --- [3/5] real-window smoke test (needs a GUI; window pops up ~40s) ---
call npm run smoke
if errorlevel 1 echo [WARN] smoke test failed - see .review\smoke-result.txt
echo.
echo --- [4/5] build renderer/main ---
call npm run build
if errorlevel 1 echo [FAILED] build
echo.
echo --- [5/5] package Windows exe (nsis + portable) ---
call npm run package:win
if errorlevel 1 echo [FAILED] package
echo.
echo ============================================================
echo   Finished. exe files in the dist folder:
echo ============================================================
dir /b "dist\*.exe"
echo.
echo Next: copy  "Diagram Studio ... 0.9.2.exe"  from dist to the Desktop.
echo.
pause
