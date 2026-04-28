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
| **Total** | | **82 tests, 0 failures** |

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
| Phase 4 — Hardware | 🔜 Pending | Real Ray-Ban Meta glasses, physical Bluetooth audio, user testing |

---

## Native Modules (Required for Phase 4)

Two native modules must be implemented before testing on physical glasses:

| Module | Platform | Purpose |
|--------|----------|---------|
| `DATSDKNativeModule` | iOS + Android | Bridges the Meta DAT SDK to React Native |
| `BluetoothAudioNativeModule` | iOS (AVAudioSession) + Android (AudioRecord) | Records audio from Bluetooth glasses mic |

Both are stubs in the current build. Implement when hardware is available.

> Android camera feed must be H.265 — Android does not auto-transcode.
