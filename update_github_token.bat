@echo off
title NeuroBridge - update GitHub token
cd /d "%~dp0"

echo ============================================================
echo  Update the GitHub token NeuroBridge uses to push code
echo ============================================================
echo.
echo  1. Open: https://github.com/settings/tokens/new
echo  2. Note: "NeuroBridge builds"   Expiration: your choice
echo  3. Tick these two boxes:  [x] repo   [x] workflow
echo  4. Click "Generate token" and copy it (starts with ghp_)
echo  5. Paste it below
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\update_github_token.ps1"

echo.
pause
