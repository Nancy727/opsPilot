@echo off
title Deploy OpsPilot
cd /d "%~dp0"
call pnpm install --frozen-lockfile || goto end
call pnpm run deploy:live
:end
echo.
pause
