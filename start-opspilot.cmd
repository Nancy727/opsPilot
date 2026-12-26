@echo off
title OpsPilot
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & goto fail)
where pnpm >nul 2>nul || call npm install -g pnpm@10.28.0 || goto fail
echo Checking packages. The first run also downloads Node 22.22.0 for this project only.
call pnpm install --frozen-lockfile || goto fail
set OPSPILOT_OPEN=1
echo Starting OpsPilot at http://localhost:5173 - close this window to stop it.
call pnpm dev || goto fail
exit /b 0
:fail
echo.
echo OpsPilot did not start. The message above says why.
pause
exit /b 1
