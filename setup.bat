@echo off
setlocal EnableDelayedExpansion

echo =============================================
echo   NeuroBridge — Phase 1 Setup
echo =============================================
echo.

REM ── Prerequisites check ──────────────────────────────────────────────────────

node --version >nul 2>&1
if %ERRORLEVEL% neq 0 (
  echo ERROR: Node.js is not installed.
  echo Install it from https://nodejs.org ^(LTS recommended^)
  pause
  exit /b 1
)

echo Node.js found.

REM ── Step 1: Init React Native project ────────────────────────────────────────

echo.
echo [1/4] Initialising React Native project...

if exist "NeuroBridgeApp\" (
  echo NeuroBridgeApp\ already exists — skipping init.
  goto :install_deps
)

call npx @react-native-community/cli@latest init NeuroBridgeApp
if %ERRORLEVEL% neq 0 (
  echo ERROR: React Native init failed. Check your Node version ^(18+ required^).
  pause
  exit /b 1
)

REM ── Step 2: Install extra dependencies ───────────────────────────────────────

:install_deps
echo.
echo [2/4] Installing extra dependencies...

cd NeuroBridgeApp
call npm install axios react-native-config react-native-fs
if %ERRORLEVEL% neq 0 (
  echo ERROR: npm install failed.
  cd ..
  pause
  exit /b 1
)
cd ..

REM ── Step 3: Copy NeuroBridge source files ────────────────────────────────────

echo.
echo [3/4] Copying source files...

if not exist "NeuroBridgeApp\src\sdk"        mkdir "NeuroBridgeApp\src\sdk"
if not exist "NeuroBridgeApp\src\services"   mkdir "NeuroBridgeApp\src\services"
if not exist "NeuroBridgeApp\src\pipeline"   mkdir "NeuroBridgeApp\src\pipeline"
if not exist "NeuroBridgeApp\src\__tests__"  mkdir "NeuroBridgeApp\src\__tests__"

xcopy /Y "src\config.js"              "NeuroBridgeApp\src\"
xcopy /Y "src\sdk\*"                  "NeuroBridgeApp\src\sdk\"
xcopy /Y "src\services\*"             "NeuroBridgeApp\src\services\"
xcopy /Y "src\pipeline\*"             "NeuroBridgeApp\src\pipeline\"
xcopy /Y "src\__tests__\*"            "NeuroBridgeApp\src\__tests__\"

REM ── Step 4: Environment file ──────────────────────────────────────────────────

echo.
echo [4/4] Setting up environment...

if not exist "NeuroBridgeApp\.env" (
  copy ".env.example" "NeuroBridgeApp\.env"
  echo .env created from .env.example
  echo.
  echo *** ACTION REQUIRED: Edit NeuroBridgeApp\.env and add your API keys ***
) else (
  echo .env already exists — skipping.
)

REM ── Done ─────────────────────────────────────────────────────────────────────

echo.
echo =============================================
echo   Setup complete!
echo =============================================
echo.
echo Next steps:
echo   1. Edit NeuroBridgeApp\.env  ^(add OPENAI_API_KEY^)
echo   2. Run tests:
echo         cd NeuroBridgeApp
echo         npx jest src/__tests__/MDKTestHarness.test.js
echo   3. Run on iOS:
echo         cd NeuroBridgeApp ^&^& npx react-native run-ios
echo   4. Run on Android:
echo         cd NeuroBridgeApp ^&^& npx react-native run-android
echo.
pause
