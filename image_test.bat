@echo off
setlocal

echo ============================================================
echo  NeuroBridge -- Real Image Test
echo ============================================================
echo.
echo  Sends real photos to Claude's vision API and speaks the
echo  response aloud -- exactly as the glasses would in real use.
echo.
echo  Images in test_images\:
echo    scene_cafeteria.jpg   -- indoor cafeteria (scene mode)
echo    scene_market.jpg      -- busy indoor market hall (scene mode)
echo      Question: "What is happening around me right now?"
echo.
echo    social_smiling.jpg    -- smiling person    [low urgency]
echo    social_frustrated.jpg -- grimacing person  [medium urgency]
echo    social_anxious.jpg    -- anxious person    [high urgency]
echo      Question: "How does this person seem to you?"
echo.
echo  Claude looks at each real photo and gives guidance as if it
echo  were the live glasses camera feed. TTS speaks every result.
echo.
echo  Uses real API credits. Allow ~15-30 seconds per image.
echo  5 images total: ~2-3 minutes end to end.
echo ============================================================
echo.

cd /d "%~dp0NeuroBridgeApp"
npx jest RealImageTest --testTimeout=120000 --verbose --no-coverage

echo.
echo Results saved to: outputs\neurobridge\image_test_output.json
echo.
pause
