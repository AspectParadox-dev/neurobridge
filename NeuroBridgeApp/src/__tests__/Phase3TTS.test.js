/**
 * Phase3TTS.test.js — TTS Urgency Routing + Speaker Output Test Suite
 *
 * Tests TTSService (urgency routing, mock mode, followup handling) and the
 * full Phases 1+2+3 pipeline — all in mock mode, no API keys or hardware required.
 *
 * Run: npx jest src/__tests__/Phase3TTS.test.js
 */

// ── Mock react-native ────────────────────────────────────────────────────────

jest.mock('react-native', () => ({
  NativeModules: {},
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
  Platform: { OS: 'ios' },
}));

jest.mock('../config', () => ({
  USE_MOCK_DEVICE: true,
  USE_MOCK_LLM: true,
  USE_REAL_TTS: false,
  OPENAI_API_KEY: 'test-key',
  ANTHROPIC_API_KEY: 'test-key',
  LLM_MODEL: 'claude-sonnet-4-6',
  LATENCY_WARN_MS: 3000,
}));

// ── Imports ───────────────────────────────────────────────────────────────────

import TTSService from '../services/TTSService';
import MockDeviceKit from '../sdk/MockDeviceKit';
import DATSDKManager from '../sdk/DATSDKManager';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';

// ─────────────────────────────────────────────────────────────────────────────
// TTSService — Urgency Routing
// ─────────────────────────────────────────────────────────────────────────────

describe('TTSService — Urgency Routing', () => {
  test('maps low urgency to rate 1.0', async () => {
    const result = await TTSService.speak({
      advice: 'The area is clear.',
      urgency: 'low',
      followup: '',
    });
    expect(result.rate).toBe(1.0);
  });

  test('maps medium urgency to rate 1.15', async () => {
    const result = await TTSService.speak({
      advice: 'There are people nearby.',
      urgency: 'medium',
      followup: '',
    });
    expect(result.rate).toBe(1.15);
  });

  test('maps high urgency to rate 1.3', async () => {
    const result = await TTSService.speak({
      advice: 'The path is blocked.',
      urgency: 'high',
      followup: '',
    });
    expect(result.rate).toBe(1.3);
  });

  test('prepends "Important: " prefix for high urgency', async () => {
    const result = await TTSService.speak({
      advice: 'Stop immediately.',
      urgency: 'high',
      followup: '',
    });
    expect(result.spokenText).toBe('Important: Stop immediately.');
  });

  test('does not prepend prefix for low urgency', async () => {
    const result = await TTSService.speak({
      advice: 'The corridor is quiet.',
      urgency: 'low',
      followup: '',
    });
    expect(result.spokenText).toBe('The corridor is quiet.');
  });

  test('does not prepend prefix for medium urgency', async () => {
    const result = await TTSService.speak({
      advice: 'The room is getting busy.',
      urgency: 'medium',
      followup: '',
    });
    expect(result.spokenText).toBe('The room is getting busy.');
  });

  test('echoes urgency back in result', async () => {
    const result = await TTSService.speak({
      advice: 'Test advice.',
      urgency: 'medium',
      followup: '',
    });
    expect(result.urgency).toBe('medium');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TTSService — Mock Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('TTSService — Mock Mode', () => {
  test('returns required fields in result', async () => {
    const result = await TTSService.speak({
      advice: 'You can move forward.',
      urgency: 'low',
      followup: '',
    });
    expect(result).toHaveProperty('spokenText');
    expect(result).toHaveProperty('urgency');
    expect(result).toHaveProperty('rate');
    expect(result).toHaveProperty('durationMs');
    expect(result).toHaveProperty('followupSpoken');
  });

  test('durationMs is a positive number', async () => {
    const result = await TTSService.speak({
      advice: 'The path ahead is clear.',
      urgency: 'low',
      followup: '',
    });
    expect(typeof result.durationMs).toBe('number');
    expect(result.durationMs).toBeGreaterThan(0);
  });

  test('longer advice produces a larger durationMs', async () => {
    const short = await TTSService.speak({
      advice: 'Clear.',
      urgency: 'low',
      followup: '',
    });
    const long = await TTSService.speak({
      advice: 'The area in front of you looks clear and there are no obstacles in your path.',
      urgency: 'low',
      followup: '',
    });
    expect(long.durationMs).toBeGreaterThan(short.durationMs);
  });

  test('higher rate produces a smaller durationMs for the same text', async () => {
    const advice = 'The corridor ahead is calm and easy to navigate.';
    const low = await TTSService.speak({ advice, urgency: 'low', followup: '' });
    const high = await TTSService.speak({ advice, urgency: 'high', followup: '' });
    expect(high.durationMs).toBeLessThan(low.durationMs);
  });

  test('followupSpoken is true when followup is non-empty', async () => {
    const result = await TTSService.speak({
      advice: 'Look left.',
      urgency: 'low',
      followup: 'Want me to guide you?',
    });
    expect(result.followupSpoken).toBe(true);
    expect(result.followupText).toBe('Want me to guide you?');
  });

  test('followupSpoken is false when followup is empty string', async () => {
    const result = await TTSService.speak({
      advice: 'Look left.',
      urgency: 'low',
      followup: '',
    });
    expect(result.followupSpoken).toBe(false);
  });

  test('followupText key is absent when followup is empty', async () => {
    const result = await TTSService.speak({
      advice: 'Look left.',
      urgency: 'low',
      followup: '',
    });
    expect('followupText' in result).toBe(false);
  });

  test('never throws — returns safe fallback on missing input', async () => {
    const result = await TTSService.speak({});
    expect(result).toHaveProperty('spokenText');
    expect(result).toHaveProperty('rate');
    expect(result).toHaveProperty('durationMs');
    expect(result).toHaveProperty('followupSpoken');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Full Pipeline — Phases 1 + 2 + 3 (Mock)
// ─────────────────────────────────────────────────────────────────────────────

describe('Full Pipeline — Phases 1 + 2 + 3 (Mock)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('run() includes ttsResult in output', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is around me?',
    });
    expect(result).toHaveProperty('ttsResult');
    await NeuroBridgePipeline.stop();
  });

  test('ttsResult has all required fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is ahead?',
    });
    expect(result.ttsResult).toHaveProperty('spokenText');
    expect(result.ttsResult).toHaveProperty('urgency');
    expect(result.ttsResult).toHaveProperty('rate');
    expect(result.ttsResult).toHaveProperty('durationMs');
    expect(result.ttsResult).toHaveProperty('followupSpoken');
    await NeuroBridgePipeline.stop();
  });

  test('ttsResult.urgency matches pipeline urgency', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'Is it safe here?',
    });
    expect(result.ttsResult.urgency).toBe(result.urgency);
    await NeuroBridgePipeline.stop();
  });

  test('ttsResult.spokenText is a non-empty string', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'Guide me forward.',
    });
    expect(typeof result.ttsResult.spokenText).toBe('string');
    expect(result.ttsResult.spokenText.length).toBeGreaterThan(0);
    await NeuroBridgePipeline.stop();
  });

  test('end-to-end latency stays within budget', async () => {
    await NeuroBridgePipeline.start();
    const t0 = Date.now();
    await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What do you see?',
    });
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(3000);
    await NeuroBridgePipeline.stop();
  });
});
