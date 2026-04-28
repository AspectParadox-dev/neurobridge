@echo off
echo.
echo   NeuroBridge -- Live Demo (Real Claude + Real Speech)
echo   ============================================================
echo   Mock hardware. Real Claude API. Real Windows TTS.
echo   You will hear Claude's responses spoken aloud.
echo.
echo   Scene mode -- 4 questions about the environment:
echo     1. "What is happening around me right now?"
echo     2. "Is this area safe for me to walk through?"
echo     3. "Can you read that sign for me?"
echo     4. "What should I do next?"
echo.
echo   Social mode -- 4 questions about the person in view:
echo     5. "How does this person seem to you?"
echo     6. "Is this person upset or frustrated?"
echo     7. "How should I talk to this person right now?"
echo     8. "What is this person feeling?"
echo.
echo   Running... (takes 60-120 seconds for API calls + speech)
echo   ============================================================
echo.

cd /d "%~dp0NeuroBridgeApp"
call npx jest src/__tests__/PipelineDemo.test.js --no-coverage --verbose 2>&1

echo.
pause
