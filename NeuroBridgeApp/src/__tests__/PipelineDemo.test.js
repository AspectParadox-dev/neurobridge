/**
 * PipelineDemo.test.js
 *
 * Runs the full Phases 1+2+3 pipeline 8 times using:
 *   - Mock hardware (no glasses needed)
 *   - Real Claude API (actual LLM call, not preset responses)
 *   - Real Windows TTS (speaks the output aloud via PowerShell)
 *
 * Runs 4 scene-mode cycles then 4 social-mode cycles.
 *
 * Run via: tts_demo.bat (or directly: npx jest PipelineDemo)
 */

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock('react-native', () => ({
  NativeModules: {},
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
  Platform: { OS: 'ios' },
}));

jest.mock('../config', () => ({
  USE_MOCK_DEVICE: true,                                   // hardware stays mocked
  USE_MOCK_LLM: false,                                      // real Claude API
  USE_REAL_TTS: true,                                       // real Windows TTS (speaks aloud)
  OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
  ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
  LLM_MODEL: process.env.LLM_MODEL || 'claude-sonnet-4-6',
  LATENCY_WARN_MS: 3000,
}));

// ── Imports ───────────────────────────────────────────────────────────────────

const fs   = require('fs');
const path = require('path');

import MockDeviceKit       from '../sdk/MockDeviceKit';
import DATSDKManager       from '../sdk/DATSDKManager';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';

// ── Config ────────────────────────────────────────────────────────────────────

const OUTPUT_PATH  = path.resolve(__dirname, '../../../pipeline_output.json');
const RECORDING_MS = 50;  // skip the 5 s recording window

// ── Questions that simulate real user input ───────────────────────────────────

const SCENE_QUESTIONS = [
  'What is happening around me right now?',
  'Is this area safe for me to walk through?',
  'Can you read that sign for me?',
  'What should I do next?',
];

const SOCIAL_QUESTIONS = [
  'How does this person seem to you?',
  'Is this person upset or frustrated?',
  'How should I talk to this person right now?',
  'What is this person feeling?',
];

// ─────────────────────────────────────────────────────────────────────────────

describe('Pipeline Demo Run', () => {
  beforeAll(async () => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;

    await NeuroBridgePipeline.start();
  });

  afterAll(async () => {
    await NeuroBridgePipeline.stop();
  });

  it(`runs ${SCENE_QUESTIONS.length} scene-mode cycles and ${SOCIAL_QUESTIONS.length} social-mode cycles, writes results to pipeline_output.json`, async () => {
    const results = [];

    const runCycle = async (question, mode, index) => {
      BluetoothAudioManager._isRecording = false;
      BluetoothAudioManager._currentPath = null;

      const output = await NeuroBridgePipeline.run({
        recordingDuration: RECORDING_MS,
        mockTranscription: question,
        mode,
      });

      results.push({
        run:            index + 1,
        mode,
        question,
        transcription:  output.transcription,
        advice:         output.advice,
        urgency:        output.urgency,
        followup:       output.followup,
        spokenText:     output.ttsResult.spokenText,
        rate:           output.ttsResult.rate,
        durationMs:     output.ttsResult.durationMs,
        followupSpoken: output.ttsResult.followupSpoken,
        followupText:   output.ttsResult.followupText || '',
      });
    };

    for (let i = 0; i < SCENE_QUESTIONS.length; i++) {
      await runCycle(SCENE_QUESTIONS[i], 'scene', i);
    }

    for (let i = 0; i < SOCIAL_QUESTIONS.length; i++) {
      await runCycle(SOCIAL_QUESTIONS[i], 'social', SCENE_QUESTIONS.length + i);
    }

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(results, null, 2));

    // Sanity assertions
    expect(results).toHaveLength(SCENE_QUESTIONS.length + SOCIAL_QUESTIONS.length);
    results.forEach(r => {
      expect(['low', 'medium', 'high']).toContain(r.urgency);
      expect(r.spokenText.length).toBeGreaterThan(0);
      expect(r.transcription.length).toBeGreaterThan(0);
    });
  }, 120_000);
});
