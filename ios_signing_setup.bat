@echo off
title NeuroBridge - one-time Apple signing setup
cd /d "%~dp0"

echo ============================================================
echo  NeuroBridge - one-time Apple signing setup
echo ============================================================
echo.
echo  Run this once, after your Apple Developer membership is approved.
echo  It creates the certificate and profile Apple requires to install
echo  the app on your iPhone, and stores them as encrypted GitHub
echo  secrets so build_ios.bat can upload to TestFlight.
echo.
echo  You need an App Store Connect API key (.p8 file, Admin role).
echo  The steps to get one are printed below.
echo ============================================================
echo.

where node >nul 2>nul || (echo Node.js is not installed. Install it from nodejs.org and run this again. & pause & exit /b 1)

echo Installing helper package...
call npm install --prefix "%~dp0scripts" --silent --no-audit --no-fund >nul 2>nul
if errorlevel 1 (echo Could not install the helper package. Check your internet connection. & pause & exit /b 1)

node "%~dp0scripts\ios-signing-setup.js" %*

echo.
pause
