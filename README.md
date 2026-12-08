# NeuroBridge

AI-powered assistive app for neurodivergent users. The user wears Meta Ray-Ban glasses, looks at something, and asks a question out loud. The glasses capture a photo and record their voice. Both are sent to Claude, which replies with calm, spoken guidance through the glasses speaker — hands-free, in real time.

## Tech Stack

| Layer | Technology |
|-------|-----------|
| Hardware | Meta DAT SDK (camera + mic via Bluetooth) |
| STT | OpenAI Whisper API |
| LLM | Claude (`claude-sonnet-4-6`) |
| TTS | AVSpeechSynthesizer (iOS) / TextToSpeech (Android) / Windows PowerShell (dev) |
| Framework | React Native (iOS + Android) |

---

## Setup

**One-time setup** — double-click `setup.bat`.

This will:
1. Initialise a React Native project in `NeuroBridgeApp/`
2. Install all dependencies
3. Copy all source files into the project
4. Create `NeuroBridgeApp/.env` from `.env.example`

After setup, open `NeuroBridgeApp/.env` and fill in your values (see [Environment Variables](#environment-variables) below).

---

## Environment Variables

Copy `.env.example` to `NeuroBridgeApp/.env` and configure the following:

```
USE_MOCK_DEVICE=true
USE_MOCK_LLM=true
USE_REAL_TTS=false

OPENAI_API_KEY=your_openai_api_key_here
ANTHROPIC_API_KEY=your_anthropic_api_key_here
LLM_MODEL=claude-sonnet-4-6
LATENCY_WARN_MS=3000
```

### Flag reference

| Variable | Values | What it controls |
|----------|--------|-----------------|
| `USE_MOCK_DEVICE` | `true` / `false` | `true` = simulate Meta glasses (no hardware needed). `false` = real Ray-Ban Meta glasses via DAT SDK native module. |
| `USE_MOCK_LLM` | `true` / `false` | `true` = preset rotating Claude responses (no API key needed). `false` = real Anthropic API call. |
| `USE_REAL_TTS` | `true` / `false` | `false` = compute timing only, no audio (safe for unit tests). `true` = real speech — Windows PowerShell in Node/Jest, AVSpeechSynthesizer/TextToSpeech in React Native. |
| `OPENAI_API_KEY` | string | Whisper API key for speech-to-text. Only required when `USE_MOCK_DEVICE=false`. |
| `ANTHROPIC_API_KEY` | string | Claude API key. Required when `USE_MOCK_LLM=false`. Get one at [console.anthropic.com](https://console.anthropic.com). |
| `LLM_MODEL` | string | Claude model to use. `claude-sonnet-4-6` (fast, recommended) or `claude-opus-4-6` (highest quality). |
| `LATENCY_WARN_MS` | number | End-to-end latency budget in milliseconds. Pipeline logs a warning if exceeded. Default: `3000`. |

### Common configurations

**Fully offline (unit tests, no API keys needed):**
```
USE_MOCK_DEVICE=true
USE_MOCK_LLM=true
USE_REAL_TTS=false
```

**Real Claude + spoken output, mock hardware (live demo, API key required):**
```
USE_MOCK_DEVICE=true
USE_MOCK_LLM=false
USE_REAL_TTS=true
ANTHROPIC_API_KEY=your_key_here
```

**Full real hardware (physical Ray-Ban Meta glasses):**
```
USE_MOCK_DEVICE=false
USE_MOCK_LLM=false
USE_REAL_TTS=true
OPENAI_API_KEY=your_key_here
ANTHROPIC_API_KEY=your_key_here
```

---

## Running Tests

**Double-click `test.bat`** — no terminal, API keys, or hardware needed for Suites 1–4.

| Suite | Command | What it tests |
|-------|---------|---------------|
| 1 — Hardware (Phase 1) | `npx jest src/__tests__/MDKTestHarness.test.js` | Mock glasses pairing, state sequence, frame capture, STT, Bluetooth audio |
| 2 — LLM (Phase 2) | `npx jest src/__tests__/Phase2LLM.test.js` | PromptBuilder, ResponseParser, ClaudeService mock, full Phase 1+2 pipeline |
| 3 — TTS (Phase 3) | `npx jest src/__tests__/Phase3TTS.test.js` | Urgency routing, spoken text output, full Phase 1+2+3 pipeline |
| 4 — Social Mode | `npx jest src/__tests__/FacialExpression.test.js` | Social prompt, expression mock responses, urgency coverage, full pipeline in social mode |
| 5 — Proactive | `npx jest src/__tests__/ProactiveInference.test.js` | No-question mode, concise-response word limits |
| 6 — Agents | `npx jest src/__tests__/AgentOrchestrator.test.js` | RouterAgent, NeurotypicalityMetric, NeuroBridgeAgent, agent-mode pipeline |
| 7 — iPhone bridge | `npx jest src/__tests__/NativeBridge.test.js` | Real-device JS path with the Swift modules stubbed: glasses SDK calls, on-device speech, Whisper file handling, diagnostics log |
| 8 — Resilience | `npx jest src/__tests__/Resilience.test.js` | Failures and disconnects: microphone always off, recordings deleted, speech timeouts, screen state |
| **Total** | | **158 tests, 0 failures** |

**Live demo (real Claude + real speech):** double-click `tts_demo.bat`.

Runs 8 pipeline cycles — 4 scene-mode questions followed by 4 social-mode questions — calls the real Claude API, and speaks each response aloud through your PC speakers. Requires `ANTHROPIC_API_KEY` in `.env` and `USE_MOCK_LLM=false`, `USE_REAL_TTS=true`.

---

## Pipeline Modes

### Scene mode (default)

Reads the environment around the user and provides spatial guidance.

> *"The area ahead is clear. You can move forward safely."*

```js
NeuroBridgePipeline.run({ mode: 'scene', mockTranscription: 'What is around me?' })
```

### Social mode

Reads the facial expression and body language of a person in view and advises on their emotional state.

> *"The person in front of you looks relaxed and friendly. Their expression is open and their posture is calm."*

```js
NeuroBridgePipeline.run({ mode: 'social', mockTranscription: 'How does this person seem?' })
```

---

## Pipeline Output

Every `run()` call returns:

```js
{
  frame,          // captured image frame from glasses camera
  transcription,  // user's spoken question converted to text
  advice,         // the words spoken aloud through the glasses speaker
  urgency,        // 'low' | 'medium' | 'high' — controls voice tone and pace
  followup,       // suggested next question read aloud after the advice
  ttsResult: {
    spokenText,   // final spoken string (includes 'Important:' prefix if urgency=high)
    urgency,
    rate,         // TTS speech rate (1.0 / 1.15 / 1.3)
    durationMs,   // estimated spoken duration in milliseconds
    followupSpoken, // true if followup was spoken
    followupText,   // the followup string (only present when followupSpoken=true)
  }
}
```

---

## Build Status

| Phase | Status | What was built |
|-------|--------|---------------|
| Phase 1 — Hardware | ✅ Done | Mock Device Kit, DAT SDK wrapper, Whisper STT, Bluetooth audio, pipeline orchestrator |
| Phase 2 — LLM | ✅ Done | PromptBuilder, ResponseParser, ClaudeService with retry logic |
| Phase 3 — TTS | ✅ Done | TTSService with urgency routing, Windows TTS for dev, native TTS stubs |
| Phase 4 — Hardware | 🚧 In progress | iOS native modules on Meta's SDK 1.1.0, cloud iPhone build + TestFlight pipeline. Next: first test on Ray-Ban Meta Gen 2, then user testing |

### Phase 1 — Hardware (`NeuroBridgeApp/src/`)

| File | Purpose |
|------|---------|
| `src/config.js` | Central config — reads `.env` in app, `process.env` in Jest |
| `src/sdk/MockDeviceKit.js` | Simulates Meta glasses — pairing, PowerOn → Unfold → Don state sequence, frame capture, connection events |
| `src/sdk/DATSDKManager.js` | DAT SDK wrapper — routes to MDK (mock) or real native module based on `USE_MOCK_DEVICE` |
| `src/services/WhisperSTTService.js` | Whisper API speech-to-text + mock transcription |
| `src/services/BluetoothAudioManager.js` | Bluetooth audio recording — JS interface + mock |
| `src/pipeline/NeuroBridgePipeline.js` | Pipeline orchestrator — `start()` / `run()` / `stop()` |
| `src/__tests__/MDKTestHarness.test.js` | 20 tests — device pairing, state sequence, frame capture, STT, audio, Phase 1 pipeline |

### Phase 2 — LLM (`NeuroBridgeApp/src/llm/`)

| File | Purpose |
|------|---------|
| `src/llm/PromptBuilder.js` | Assembles multimodal Claude request — base64 image block + transcription text + system prompt. Routes to text scene description when using mock hardware (real glasses send actual camera frame). Supports `scene` and `social` modes with separate system prompts. |
| `src/llm/ResponseParser.js` | Parses and validates `{ advice, urgency, followup }` JSON — strips markdown fences, returns a safe fallback on any failure so TTS always has something to say |
| `src/llm/ClaudeService.js` | Sends request to Claude with retry logic (2 retries, exponential backoff on 529/5xx). Mock cycles 4 scene responses and 5 social/expression responses. |
| `src/__tests__/Phase2LLM.test.js` | 21 tests — request building, response parsing, mock responses, full Phase 1+2 pipeline |

### Phase 3 — TTS (`NeuroBridgeApp/src/services/`)

| File | Purpose |
|------|---------|
| `src/services/TTSService.js` | Takes `{ advice, urgency, followup }` and routes to TTS. `low` → rate 1.0, `medium` → rate 1.15, `high` → rate 1.3 + "Important:" prefix. Real mode: `TTSNativeModule` (React Native) or Windows PowerShell `System.Speech` (Node/Jest). Never throws. |
| `src/__tests__/Phase3TTS.test.js` | 20 tests — urgency routing, spoken text output, mock TTS timing, full Phase 1+2+3 pipeline |
| `src/__tests__/FacialExpression.test.js` | 21 tests — social mode prompt, expression mock responses, urgency coverage across all 5 scenarios, full pipeline in social mode |
| `src/__tests__/PipelineDemo.test.js` | Live demo — calls real Claude API, speaks output via Windows TTS. 4 scene + 4 social cycles. |

---

## iPhone App (Phase 4)

The iPhone app is built on GitHub's Mac runners and installed through TestFlight, so no Mac is needed.

### One-time setup

1. **GitHub token:** double-click `update_github_token.bat`. The token needs the `repo` and `workflow` permissions.
2. **Apple Developer Program** ($99/year), approved.
3. **Glasses:** in the Meta AI app, Settings > your glasses > turn on **Developer Mode**.
4. **Apple signing:** double-click `ios_signing_setup.bat`. It needs an App Store Connect API key (Admin role). It registers the app ID, creates the distribution certificate and profile through Apple's API, and stores them as encrypted GitHub secrets.
5. **App record:** create the app once in App Store Connect with bundle ID `com.aspectparadox.neurobridge`. The setup script prints the exact values.

### Each build

Double-click `build_ios.bat`. It pushes the code, builds on GitHub, and uploads to TestFlight, which takes about 15–30 minutes. Then open TestFlight on the iPhone and tap Install. Until signing is set up, it runs the tests and an unsigned compile check instead.

### First hardware test

1. Open NeuroBridge and tap **Connect Glasses**. The first time, the Meta AI app opens twice: once to approve NeuroBridge and once to allow the camera.
2. Tap **📷 Test camera**. A photo from the glasses should appear on screen.
3. Then try **Ask** and **Proactive**. Open **Diagnostics** at the bottom and tap **Share logs** to send the step-by-step log with timings.

### Native modules (`NeuroBridgeApp/ios/NeuroBridgeApp/`)

| File | Purpose |
|------|---------|
| `GlassesSession.swift` | Meta Wearables Device Access Toolkit 1.1.0: Meta AI registration, device session, camera permission, camera stream (Wi-Fi), next-frame capture as JPEG, diagnostics log |
| `DATSDKNativeModule.swift` | React Native bridge for `GlassesSession` (`src/sdk/DATSDKManager.js`) |
| `BluetoothAudioNativeModule.swift` | Records the question from the glasses mic (Bluetooth HFP), falling back to the phone mic |
| `TTSNativeModule.swift` | Speaks advice with `AVSpeechSynthesizer` through the glasses speakers |
| `NeuroBridgeNativeModules.m` | Registers the three Swift modules with React Native |

The Meta SDK is in developer preview, so Developer Mode replaces a Meta app ID while testing (`MetaAppID` stays a placeholder in `Info.plist`). Android isn't built yet; its native modules would be the Kotlin equivalents.
