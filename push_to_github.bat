@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Push Diagram Studio to GitHub

REM ============================================================
REM  GitHub repository (edit this line if it changes)
REM ============================================================
set "REPO_URL=https://github.com/x24912/sheji.git"
set "BRANCH=main"
set "COMMIT_MSG=feat: v0.5.0 UI beautification, layout polish, stability fixes"

where git >nul 2>nul
if errorlevel 1 (
  echo.
  echo [ERROR] git was not found in PATH.
  echo         Install Git for Windows first, for example:
  echo         %USERPROFILE%\Downloads\Git-2.55.0.3-64-bit.exe
  echo         Then close this window and run this file again.
  echo.
  pause
  exit /b 1
)

echo ============================================================
echo   Repository : %REPO_URL%
echo   Branch     : %BRANCH%
echo ============================================================
git --version
echo.

if not exist ".git" (
  echo --- git init ---
  git init
)

git config user.name >nul 2>nul
if errorlevel 1 git config user.name "MECHREVO"
git config user.email >nul 2>nul
if errorlevel 1 git config user.email "mechrevo@users.noreply.github.com"

echo --- git add -A ---
git add -A
echo --- files to commit ---
git status --short
echo.

git commit -m "%COMMIT_MSG%"
if errorlevel 1 echo [WARN] nothing to commit, or commit failed - see message above
echo.

echo --- remote ---
git remote remove origin >nul 2>nul
git remote add origin "%REPO_URL%"
git remote -v
echo.

git branch -M %BRANCH%

echo --- sync with remote (safe to fail on the very first push) ---
git fetch origin %BRANCH%
if errorlevel 1 echo [INFO] no remote branch %BRANCH% yet
if not errorlevel 1 git rebase origin/%BRANCH%
if errorlevel 1 echo [INFO] rebase skipped - remote history differs, will try a normal push
echo.

echo --- git push ---
git push -u origin %BRANCH%
if errorlevel 1 (
  echo.
  echo [HINT] push failed. Common reasons:
  echo   1. Wrong repo URL, or the repository does not exist yet.
  echo   2. Need to sign in: run again, use GitHub username + Personal Access Token - PAT.
  echo   3. Remote already has commits: run
  echo        git pull --rebase origin %BRANCH%
  echo      then run this file again.
  echo.
) else (
  echo.
  echo [OK] pushed to %REPO_URL%
)

echo.
echo --- recent commits ---
git log --oneline -n 3
echo.
pause
