@echo off
setlocal EnableDelayedExpansion

if not exist "NeuroBridgeApp\" (
  echo ERROR: NeuroBridgeApp not found. Run setup.bat first.
  pause
  exit /b 1
)

cd NeuroBridgeApp

echo.
echo =================================================================
echo   NeuroBridge Test Suite
echo =================================================================
echo.
echo   What this app does:
echo   The user wears Meta glasses. They look at something and ask a
echo   question out loud. The glasses take a photo of what they see
echo   and record their voice. Both get sent to Claude, which replies
echo   with a calm spoken response through the glasses speaker --
echo   like someone whispering guidance in their ear in real time.
echo.
echo   Suites 1-3 are fully offline -- no glasses or API keys needed:
echo   - The "photo" is a synthetic JPEG (stands in for the real camera)
echo   - The "question" is a hardcoded string (stands in for real speech)
echo   - The "Claude response" is a preset mock answer (no real API call)
echo   Suite 4 is the live demo -- calls the real Claude API and speaks:
echo   - Same mock hardware and mock audio as Suites 1-3
echo   - Real Claude API call with your ANTHROPIC_API_KEY
echo   - Real Windows TTS -- the pipeline output is spoken aloud
echo =================================================================

echo.
echo -----------------------------------------------------------------
echo   SUITE 1 of 5 -- Glasses Hardware (Phase 1)
echo -----------------------------------------------------------------
echo   Simulates the Meta glasses connecting and capturing input.
echo   INPUT:  nothing yet -- just the device turning on
echo   OUTPUT: a photo (synthetic JPEG) + the user's spoken question
echo           converted to text, e.g. "What is happening around me?"
echo.
echo   Tests:
echo   [Pairing]
echo     - Glasses pair successfully when powered on
echo     - Pairing is required before anything else works
echo   [State sequence]
echo     - Glasses must go PowerOn then Unfold then Don, in that order
echo     - Skipping a step throws an error
echo     - Each state change fires a connection event
echo   [Frame capture]
echo     - A photo frame is returned with the right data (base64 JPEG,
echo       timestamp, frame number)
echo     - Frame number goes up by 1 on each capture
echo   [Voice transcription]
echo     - Mock STT returns the expected question text
echo   [Audio]
echo     - Recording starts and returns a file path
echo     - Recording stops and clears correctly
echo     - Calling stop when not recording returns nothing safely
echo   [Full Phase 1 pipeline]
echo     - start() pairs device, runs state sequence, starts video
echo     - run() returns a photo + transcription together
echo     - run() before start() throws a clear error
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/MDKTestHarness.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 2 of 5 -- Claude LLM Integration (Phase 2)
echo -----------------------------------------------------------------
echo   Takes the photo + question from Phase 1 and gets Claude's reply.
echo   INPUT:  photo (base64 JPEG) + question text
echo   OUTPUT: three fields returned by Claude --
echo     advice   = the words spoken aloud through the glasses speaker
echo                e.g. "The area ahead is clear. You can move forward."
echo     urgency  = how urgent the voice sounds:
echo                low    -- calm, normal pace
echo                medium -- slightly faster, still calm
echo                high   -- says "Important:" first, elevated pace
echo     followup = a suggested next question read aloud after the advice
echo                e.g. "Do you want me to find a quieter route?"
echo.
echo   Tests:
echo   [Building the request]
echo     - Request to Claude contains both the photo and the question
echo     - Photo is attached as a base64 image block
echo     - Question text is trimmed of whitespace before sending
echo     - System prompt tells Claude to return JSON only, no prose
echo     - Throws clearly if photo or question is missing
echo   [Parsing Claude's response]
echo     - Correctly reads advice, urgency, and followup from JSON
echo     - Accepts all three urgency values: low, medium, high
echo     - Strips markdown fences if Claude wraps JSON in code blocks
echo     - followup defaults to empty string if Claude omits it
echo     - Returns a safe fallback message if JSON is invalid
echo       (so the glasses speaker always has something to say)
echo     - Returns a safe fallback if urgency value is unrecognised
echo     - Returns a safe fallback if advice field is missing
echo   [Mock Claude responses]
echo     - Returns a valid advice object with all three fields
echo     - Cycles through different realistic responses across calls
echo   [Full Phases 1+2 pipeline]
echo     - run() returns photo, question, advice, urgency, and followup
echo     - Photo (base64) is included so Phase 3 can reference the scene
echo     - run() before start() throws a clear error
echo     - triggerCapture() works as an alias for run() (backwards compat)
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/Phase2LLM.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 3 of 5 -- TTS Speaker Output (Phase 3)
echo -----------------------------------------------------------------
echo   Takes the advice object from Phase 2 and speaks it aloud through
echo   the glasses speaker. Urgency controls the delivery -- how fast
echo   the voice speaks and whether it adds a warning prefix.
echo   INPUT:  advice text + urgency level + optional followup question
echo   OUTPUT: spoken audio routed to the glasses speaker. Examples:
echo.
echo     urgency=low    rate=1.0   no prefix
echo       "The area in front of you looks clear. You can move forward safely."
echo.
echo     urgency=medium rate=1.15  no prefix (slightly faster)
echo       "There are several people nearby. The space feels busy but manageable."
echo.
echo     urgency=high   rate=1.3   prefix added
echo       "Important: The path ahead is blocked. You may need to turn around."
echo.
echo     followup (if present, spoken after advice):
echo       "Do you want directions to go around?"
echo.
echo   Tests:
echo   [Urgency routing]
echo     - low urgency  maps to rate 1.0  (calm, no prefix)
echo     - medium urgency maps to rate 1.15 (slightly faster, no prefix)
echo     - high urgency maps to rate 1.3 ("Important:" prefix added)
echo     - Prefix is only added for high, never for low or medium
echo     - Urgency value is echoed back in the result for traceability
echo   [Mock TTS output]
echo     - Result always contains spokenText, urgency, rate, durationMs, followupSpoken
echo     - durationMs is a positive number (proportional to text length)
echo     - Longer advice text produces a larger durationMs value
echo     - Higher speech rate produces a smaller durationMs for the same text
echo     - followupSpoken is true and followupText is set when followup is non-empty
echo     - followupSpoken is false and followupText key is absent when followup is empty
echo     - speak() never throws -- returns a safe fallback even on bad input
echo   [Full Phases 1+2+3 pipeline]
echo     - run() now returns ttsResult alongside frame, transcription, advice, urgency
echo     - ttsResult contains all required TTS output fields
echo     - ttsResult.urgency matches the urgency returned by Claude
echo     - spokenText is a non-empty string in all mock cycles
echo     - End-to-end latency stays within the 3000 ms budget
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/Phase3TTS.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 4 of 5 -- Live Demo: Real Claude + Real Speech
echo -----------------------------------------------------------------
echo   This suite calls the actual Claude API and speaks the responses
echo   aloud through your PC speakers using Windows TTS.
echo.
echo   What runs:
echo   - Mock glasses hardware (no physical device needed)
echo   - Mock audio recording (no microphone needed)
echo   - Real Claude API call for each of 4 questions
echo   - Real Windows TTS -- you will hear the responses spoken aloud
echo.
echo   The 4 questions asked:
echo     1. "What is happening around me right now?"
echo     2. "Is this area safe for me to walk through?"
echo     3. "Can you read that sign for me?"
echo     4. "What should I do next?"
echo.
echo   For each question, Claude returns:
echo     advice   = the words spoken aloud (real Claude response)
echo     urgency  = low / medium / high (controls voice pace + prefix)
echo     followup = a suggested next question, also spoken aloud
echo.
echo   NOTE: This suite takes 30-60 seconds (real API + speech time).
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/PipelineDemo.test.js --no-coverage --verbose 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 5 of 5 -- Facial Expression Reading (Social Mode)
echo -----------------------------------------------------------------
echo   Tests the 'social' pipeline mode, which reads the facial
echo   expression and body language of the person the user is looking
echo   at, then gives calm real-time social guidance through the speaker.
echo.
echo   What social mode adds:
echo   - A different system prompt tells Claude to focus on the person's
echo     face and body language instead of the general environment.
echo   - A different mock scene description describes a person standing
echo     nearby (so real Claude API calls receive the right context).
echo   - Five expression-specific mock responses cycle through realistic
echo     social scenarios:
echo.
echo     Friendly / relaxed   (urgency=low):
echo       "The person in front of you looks relaxed and friendly.
echo        Their expression is open and their posture is calm."
echo       followup: "Would you like me to help you start the conversation?"
echo.
echo     Confused             (urgency=medium):
echo       "The person looks a little confused right now. They may need
echo        a moment, or they might welcome a gentle question."
echo       followup: "Do you want me to suggest what to say?"
echo.
echo     Frustrated / tense   (urgency=medium):
echo       "The person appears tense -- their jaw is tight and their
echo        brow is furrowed. It may be worth giving them some space."
echo       followup: "Should I help you find a calm way to check in?"
echo.
echo     Sad / withdrawn      (urgency=low):
echo       "The person seems quiet and withdrawn. They may be feeling
echo        sad or tired. A gentle, soft tone would suit this moment."
echo       followup: "Would you like me to suggest something kind to say?"
echo.
echo     Stressed / overwhelmed (urgency=high):
echo       "Important: The person looks quite stressed or overwhelmed.
echo        Their expression is strained and they may need support."
echo       followup: "Do you want me to help you ask if they are okay?"
echo.
echo   Tests (21 total):
echo   [PromptBuilder -- Social Mode]
echo     - Builds a valid request body in social mode
echo     - Social system prompt mentions facial expressions / body language
echo     - Social system prompt still requires JSON-only output
echo     - Social mode mock frame describes a person (not just a corridor)
echo     - Scene mode mock frame still describes environment (backwards compat)
echo     - Mode defaults to scene when not specified
echo   [ClaudeService -- Expression Mocks]
echo     - Returns a valid advice object in social mode (right shape + fields)
echo     - Every expression mock response mentions emotional / social context
echo     - Cycles through different expression responses across calls
echo     - Social mode and scene mode return different mock responses
echo   [Urgency Coverage]
echo     - At least one scenario has low urgency (friendly / calm)
echo     - At least one scenario has medium urgency (confused / tense)
echo     - At least one scenario has high urgency (stressed / overwhelmed)
echo     - All 5 expression responses have valid shape
echo     - All 5 expression followups are non-empty
echo   [Full Pipeline -- Social Mode]
echo     - run() with mode='social' returns all required pipeline fields
echo     - run() without mode defaults to scene (backwards compatible)
echo     - Social mode ttsResult has all required TTS output fields
echo     - Social mode advice is a non-empty string
echo     - ttsResult.urgency matches pipeline urgency in social mode
echo     - Social mode pipeline completes within 3000 ms budget
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/FacialExpression.test.js --no-coverage --verbose --silent 2>&1

echo.
echo =================================================================
echo   All suites complete.
echo =================================================================
echo.
pause
