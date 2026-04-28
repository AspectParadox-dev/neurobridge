# NeuroBridge

AI-powered assistive app for neurodivergent users using Meta Ray-Ban glasses.

## Tech Stack
- **Input:** Meta DAT SDK (glasses camera + mic via Bluetooth)
- **STT:** OpenAI Whisper API
- **LLM:** Claude (`claude-sonnet-4-6`) — Phase 2
- **TTS:** AVSpeechSynthesizer (iOS) / TextToSpeech (Android) — Phase 3
- **Framework:** React Native (iOS + Android)

## Project Spec
See [`context/neurobridge.md`](../../context/neurobridge.md) for full technical architecture.

---

## Phase 1 — What's Built

| File | Purpose |
|------|---------|
| `src/config.js` | Central config — reads `.env` in app, `process.env` in tests |
| `src/sdk/DATSDKManager.js` | DAT SDK wrapper — switches between MDK (mock) and real SDK |
| `src/sdk/MockDeviceKit.js` | Full MDK simulation — pairing, state sequence, frame capture |
| `src/services/WhisperSTTService.js` | Whisper API STT + mock for testing |
| `src/services/BluetoothAudioManager.js` | Bluetooth audio recording — JS interface + mock |
| `src/pipeline/NeuroBridgePipeline.js` | Phase 1 orchestrator: DAT SDK → STT → `{ frame, transcription }` |
| `src/__tests__/MDKTestHarness.test.js` | Full MDK-based test suite (no hardware needed) |

**Phase 2 input:** `NeuroBridgePipeline.triggerCapture()` returns `{ frame, transcription }` — ready for the LLM builder.

---

## Setup

**One-time setup** — double-click `setup.bat`.

This will:
1. Initialise a React Native project in `NeuroBridgeApp/`
2. Install extra dependencies (`axios`, `react-native-config`, `react-native-fs`)
3. Copy all Phase 1 source files into the project
4. Create `NeuroBridgeApp/.env` from `.env.example`

After setup, edit `NeuroBridgeApp/.env` and add your `OPENAI_API_KEY`.

---

## Running Tests (No Hardware Needed)

```
cd NeuroBridgeApp
npx jest src/__tests__/MDKTestHarness.test.js
```

The MDK test suite covers:
- Device pairing + state sequence (PowerOn → Unfold → Don)
- State order enforcement (throws if out of sequence)
- Connection state event emission
- Frame capture + index incrementing
- Whisper mock transcription
- Bluetooth audio manager (mock)
- Phase 1 end-to-end pipeline

---

## Running the App

**iOS:**
```
cd NeuroBridgeApp
npx react-native run-ios
```

**Android:**
```
cd NeuroBridgeApp
npx react-native run-android
```

Both platforms run in mock mode by default (`USE_MOCK_DEVICE=true` in `.env`).

---

## Native Modules Required for Real Hardware

Two native modules must be implemented before testing on physical glasses:

| Module | Platform | Purpose |
|--------|----------|---------|
| `DATSDKNativeModule` | iOS + Android | Bridges the Meta DAT SDK to React Native |
| `BluetoothAudioNativeModule` | iOS (AVAudioSession) + Android (AudioRecord) | Records audio from Bluetooth glasses mic |

These are stubs in Phase 1. Implement them when hardware is available.

> ⚠️ Android camera feed must be H.265 — Android does not auto-transcode.

---

## Roadmap

- **Phase 1** ✅ — DAT SDK + MDK, STT pipeline, Phase 1 orchestrator, test suite
- **Phase 2** — LLM integration: prompt builder, JSON response parser, streaming
- **Phase 3** — TTS + urgency routing, Bluetooth playback, MDK E2E test
- **Phase 4** — UX, voice tuning, real Ray-Ban Meta hardware testing
