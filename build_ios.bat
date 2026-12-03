@echo off
title NeuroBridge - iPhone build
cd /d "%~dp0"

echo ============================================================
echo  NeuroBridge iPhone build
echo ============================================================
echo.
echo  What this does:
echo    1. Pushes the latest committed code to GitHub
echo    2. Builds the iPhone app on GitHub's Mac computers (free)
echo    3. If Apple signing is set up: uploads it to TestFlight,
echo       so you can install it on your iPhone from the TestFlight app
echo       If not yet: runs the tests and checks the app compiles
echo.
echo  Takes about 15-30 minutes. Progress is shown below.
echo.
echo  Options: build_ios.bat compile    - tests + compile check only
echo           build_ios.bat testflight - force a TestFlight upload
echo ============================================================
echo.

set MODE=%1
if "%MODE%"=="" set MODE=auto

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\build_ios.ps1" -Mode %MODE%

echo.
pause
