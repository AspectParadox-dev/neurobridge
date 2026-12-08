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
echo   question out loud -- or the glasses proactively notice something
echo   important and speak without being asked. The glasses take a photo
echo   and (when in Q^&A mode) record the voice. Both go to Claude, which
echo   replies with a calm spoken response through the glasses speaker --
echo   like someone whispering guidance in their ear in real time.
echo.
echo   Suites 1-3 and 5-9 are fully offline -- no glasses or API keys needed:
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
echo   SUITE 1 of 9 -- Glasses Hardware (Phase 1)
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
echo   SUITE 2 of 9 -- Claude LLM Integration (Phase 2)
echo -----------------------------------------------------------------
echo   Takes the photo + question from Phase 1 and gets Claude's reply.
echo   INPUT:  photo (base64 JPEG) + question text
echo   OUTPUT: three fields returned by Claude --
echo     advice   = the words spoken aloud through the glasses speaker
echo                e.g. "The area ahead is clear. Move forward safely."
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
echo     - Throws clearly if photo is missing
echo     - When no question is provided (proactive mode), omits the
echo       transcription block so Claude infers from the scene alone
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
echo   SUITE 3 of 9 -- TTS Speaker Output (Phase 3)
echo -----------------------------------------------------------------
echo   Takes the advice object from Phase 2 and speaks it aloud through
echo   the glasses speaker. Urgency controls the delivery -- how fast
echo   the voice speaks and whether it adds a warning prefix.
echo   INPUT:  advice text + urgency level + optional followup question
echo   OUTPUT: spoken audio routed to the glasses speaker. Examples:
echo.
echo     urgency=low    rate=1.0   no prefix
echo       "The area ahead is clear. Move forward safely."
echo.
echo     urgency=medium rate=1.15  no prefix (slightly faster)
echo       "The space is busy but manageable."
echo.
echo     urgency=high   rate=1.3   prefix added
echo       "Important: The path ahead is blocked."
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
echo   SUITE 4 of 9 -- Live Demo: Real Claude + Real Speech
echo -----------------------------------------------------------------
echo   This suite calls the actual Claude API and speaks the responses
echo   aloud through your PC speakers using Windows TTS.
echo.
echo   What runs:
echo   - Mock glasses hardware (no physical device needed)
echo   - Mock audio recording (no microphone needed)
echo   - Real Claude API call for each of 8 questions
echo   - Real Windows TTS -- you will hear the responses spoken aloud
echo.
echo   Scene mode questions (Claude describes the environment):
echo     1. "What is happening around me right now?"
echo     2. "Is this area safe for me to walk through?"
echo     3. "Can you read that sign for me?"
echo     4. "What should I do next?"
echo.
echo   Social mode questions (Claude reads the person's expression):
echo     5. "How does this person seem to you?"
echo     6. "Is this person upset or frustrated?"
echo     7. "How should I talk to this person right now?"
echo     8. "What is this person feeling?"
echo.
echo   For each question, Claude returns:
echo     advice   = the words spoken aloud (real Claude response)
echo     urgency  = low / medium / high (controls voice pace + prefix)
echo     followup = a suggested next question, also spoken aloud
echo.
echo   NOTE: This suite takes 60-120 seconds (real API + speech time).
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/PipelineDemo.test.js --no-coverage --verbose 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 5 of 9 -- Facial Expression Reading (Social Mode)
echo -----------------------------------------------------------------
echo   Tests the 'social' pipeline mode, which reads the facial
echo   expression and body language of the person the user is looking
echo   at, then gives calm real-time social guidance through the speaker.
echo.
echo   Five expression scenarios cycle through mock responses:
echo.
echo     Friendly / relaxed   (urgency=low):
echo       "The person looks relaxed and friendly."
echo       followup: "Would you like help starting the conversation?"
echo.
echo     Confused             (urgency=medium):
echo       "The person looks a little confused."
echo       followup: "Do you want me to suggest what to say?"
echo.
echo     Frustrated / tense   (urgency=medium):
echo       "The person appears tense. Give them some space."
echo       followup: "Should I help you check in with them?"
echo.
echo     Sad / withdrawn      (urgency=low):
echo       "The person seems sad and withdrawn."
echo       followup: "Would you like me to suggest something kind to say?"
echo.
echo     Stressed / overwhelmed (urgency=high):
echo       "Important: The person looks quite stressed and overwhelmed."
echo       followup: "Should I help you check if they are okay?"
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
echo -----------------------------------------------------------------
echo   SUITE 6 of 9 -- Proactive Inference + Concise Responses
echo -----------------------------------------------------------------
echo   Tests two features added together:
echo.
echo   1. PROACTIVE INFERENCE
echo      The pipeline can now run without the user asking a question.
echo      When proactive=true, audio recording is skipped entirely.
echo      Only the photo is sent to Claude, and the system prompt tells
echo      it to identify the most useful thing to say right now.
echo.
echo      Real-world example:
echo        The user walks into a crowded room. The glasses detect the
echo        scene automatically and speak: "The space is busy but
echo        manageable." No wake word or question was needed.
echo.
echo      In Q^&A mode (default):
echo        transcription = "What is around me?"  (recorded from voice)
echo      In proactive mode:
echo        transcription = null  (no audio recorded, Claude infers)
echo.
echo   2. CONCISE RESPONSES
echo      System prompts now enforce 1 sentence / under 15 words for
echo      advice, and under 10 words for followup. All mock responses
echo      were shortened to model this constraint.
echo.
echo      Before: "The area in front of you looks clear.
echo               You can move forward safely."  (14 words)
echo      After:  "The area ahead is clear. Move forward safely."  (8 words)
echo.
echo   Tests (17 total):
echo   [PromptBuilder -- Proactive Mode]
echo     - No transcription provided: content has only the visual block
echo     - Whitespace-only transcription: same as no transcription
echo     - Visual block is still present in proactive mode
echo     - System prompt includes proactive instruction ("proactively")
echo     - With a valid question, both visual + transcription blocks present
echo     - Social mode proactive prompt also includes proactive instruction
echo   [Pipeline -- Proactive Mode]
echo     - run({ proactive: true }) returns all required pipeline fields
echo     - Proactive run sets transcription to null (no audio recorded)
echo     - Q^&A run still sets transcription to the spoken question string
echo     - Proactive mode returns valid advice shape (advice + urgency + followup)
echo     - Proactive social mode returns valid advice
echo     - Proactive mode completes within the 3000 ms latency budget
echo   [Conciseness -- Mock Response Word Counts]
echo     - All scene mock advice strings are under 15 words
echo     - All social mock advice strings are under 15 words
echo     - All mock followup strings are under 12 words
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/ProactiveInference.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 7 of 9 -- Agentic Workflow
echo -----------------------------------------------------------------
echo   Tests the three-component agentic layer that replaces manual
echo   mode selection with AI-driven routing and adds a quality check.
echo.
echo   1. ROUTERAGENT -- Auto Mode Detection
echo      Instead of the caller picking 'scene' or 'social', the agent
echo      reads the user's question and routes automatically.
echo.
echo      "What is happening around me?"      -- scene
echo        (environment question -- no person mentioned)
echo.
echo      "How does this person seem to you?" -- social
echo        (person-focused question -- routes to expression reading)
echo.
echo      null (proactive, no question asked)  -- scene
echo        (default when nothing is spoken)
echo.
echo   2. NEUROTYPICALITYMETRIC -- Response Quality Check
echo      After Claude generates advice, scores how appropriate it is
echo      from a social standpoint (0-100). High = calm and suitable.
echo      Below 60 = flagged as potentially too blunt or alarming.
echo.
echo      "The area ahead is clear." (urgency=low)  -- score 85
echo      "Important: Path blocked." (urgency=high) -- score 72
echo.
echo   3. NEUROBRIDGEAGENT -- Full Agentic Pipeline
echo      Chains: RouterAgent -- Claude -- NeurotypicalityMetric -- TTS
echo      Caller passes only frame + transcription. The agent decides
echo      mode, generates advice, scores it, and speaks it -- returning:
echo        mode           = auto-detected ('scene' or 'social')
echo        neurotypicality = { score, reason, flagged }
echo        (plus all standard pipeline fields: advice, urgency, etc.)
echo.
echo   4. PIPELINE INTEGRATION
echo      run({ agentMode: true }) delegates to NeuroBridgeAgent.
echo      run() without agentMode is unchanged -- no regression.
echo.
echo   Tests (23 total):
echo   [RouterAgent -- Mock Routing]
echo     - "person" in question routes to social
echo     - "expression" in question routes to social
echo     - Environment question routes to scene
echo     - Null transcription (proactive) routes to scene
echo     - Mode is always 'scene' or 'social'
echo     - Returns a reason string explaining the decision
echo   [NeurotypicalityMetric -- Mock Scoring]
echo     - Score is between 0 and 100
echo     - Returns a non-empty reason string
echo     - Returns a boolean flagged field
echo     - Low urgency scores 80 or above (calm)
echo     - High urgency scores lower than low urgency (assertive)
echo   [NeuroBridgeAgent -- Full Agentic Pipeline]
echo     - Returns all required fields including mode and neurotypicality
echo     - Mode is auto-detected and is 'scene' or 'social'
echo     - Social transcription auto-routes to social mode
echo     - Scene transcription auto-routes to scene mode
echo     - Null transcription (proactive) returns transcription=null
echo     - neurotypicality has score, reason, and flagged fields
echo     - Advice is a non-empty string
echo     - Full cycle completes within 3000 ms budget
echo   [NeuroBridgePipeline -- Agent Mode Integration]
echo     - run({ agentMode: true }) adds mode and neurotypicality fields
echo     - run() without agentMode unchanged (backwards compatible)
echo     - agentMode + proactive returns transcription=null
echo     - agentMode ttsResult has all required TTS output fields
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/AgentOrchestrator.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 8 of 9 -- iPhone Bridge (real glasses, Swift parts stubbed)
echo -----------------------------------------------------------------
echo   The Swift code that talks to the real glasses only runs on an
echo   iPhone. This suite swaps it for stand-ins that behave the same
echo   way, so everything the app does with real glasses is checked here
echo   on Windows before a cloud build.
echo.
echo   Example: tapping Proactive with real glasses
echo     glasses photo (JPEG, 504x896) -- sent to Claude as a real image
echo     Claude: "The person looks confused."  (urgency=medium)
echo     iPhone voice speaks it, then calmly: "Want to offer help?"
echo.
echo   Tests (25 total):
echo   [Glasses SDK bridge]  connect, stream, capture, status, live
echo     connection events, launch log backlog, missing-module message
echo   [Pipeline on real glasses]  real photo used, mic skipped in
echo     proactive mode, question recorded and sent to Whisper, timings
echo     written to the in-app diagnostics log
echo   [iPhone speech]  advice + follow-up spoken in order, urgency rate
echo   [Whisper files]  iPhone file paths, .m4a / .wav labelling
echo   [Diagnostics log]  300-entry limit, duplicates, share-as-text
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/NativeBridge.test.js --no-coverage --verbose --silent 2>&1

echo.
echo -----------------------------------------------------------------
echo   SUITE 9 of 9 -- When Things Go Wrong
echo -----------------------------------------------------------------
echo   Example: you tap Disconnect while Claude is still thinking
echo     Expected: nothing is spoken, the screen says Disconnected
echo.
echo   Tests (13 total):
echo   [Microphone]  always turned off, recordings always deleted
echo   [Speech]  a voice failure never freezes the app
echo   [Claude replies]  "High" counts as high, real errors are logged
echo   [App screen]  double taps, disconnecting, folding the glasses
echo -----------------------------------------------------------------
echo.

call npx jest src/__tests__/Resilience.test.js --no-coverage --verbose --silent 2>&1

echo.
echo =================================================================
echo   All suites complete.
echo =================================================================
echo.
pause
