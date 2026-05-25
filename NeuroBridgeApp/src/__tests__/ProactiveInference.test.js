/**
 * ProactiveInference.test.js — Proactive Mode + Conciseness Test Suite
 *
 * Tests two related features added together:
 *
 * 1. PROACTIVE INFERENCE
 *    The pipeline can now run without a user question. When proactive=true,
 *    audio recording is skipped entirely. Only the camera frame is sent to
 *    Claude, and the system prompt instructs it to proactively identify the
 *    most useful thing to tell the user right now — no question required.
 *
 *    Real-world example:
 *      The user walks into a crowded room. The glasses detect the scene
 *      automatically and speak: "The space is busy but manageable."
 *      No wake word or question was needed.
 *
 * 2. CONCISE RESPONSES
 *    System prompts now enforce 1 sentence / under 15 words for advice,
 *    and under 10 words for followup. Mock responses model this constraint
 *    so offline tests reflect what real Claude is instructed to produce.
 *
 * All tests run in mock mode — no API keys, hardware, or network required.
 *
 * Run: npx jest src/__tests__/ProactiveInference.test.js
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

import PromptBuilder from '../llm/PromptBuilder';
import ClaudeService from '../llm/ClaudeService';
import MockDeviceKit from '../sdk/MockDeviceKit';
import DATSDKManager from '../sdk/DATSDKManager';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';

const MOCK_FRAME = {
  base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQoFBQQEBQoLCgYGDAsM',
  timestamp: Date.now(),
  frameIndex: 1,
  isMock: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// PromptBuilder — Proactive Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('PromptBuilder — Proactive Mode', () => {
  test('omits transcription block when no transcription is provided', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME });
    // Only the visual block — no transcription text appended
    expect(body.messages[0].content).toHaveLength(1);
  });

  test('omits transcription block when transcription is whitespace-only', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME, transcription: '   ' });
    expect(body.messages[0].content).toHaveLength(1);
  });

  test('visual block is still present in proactive mode', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME });
    const content = body.messages[0].content;
    const hasVisual = content.some(b =>
      b.type === 'image' || (b.type === 'text' && b.text.includes('[Scene:'))
    );
    expect(hasVisual).toBe(true);
  });

  test('system prompt includes proactive instruction', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME });
    expect(body.system).toMatch(/proactively/i);
  });

  test('with a valid transcription, both visual and transcription blocks are present', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What is around me?',
    });
    expect(body.messages[0].content).toHaveLength(2);
    const sceneBlock = body.messages[0].content.find(b => b.text?.includes('[Scene:'));
    const textBlock = body.messages[0].content.find(b => b.text === 'What is around me?');
    expect(sceneBlock).toBeDefined();
    expect(textBlock).toBeDefined();
  });

  test('social mode proactive prompt includes proactive instruction', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME, mode: 'social' });
    expect(body.system).toMatch(/proactively/i);
    expect(body.messages[0].content).toHaveLength(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Pipeline — Proactive Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('Pipeline — Proactive Mode (Mock)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('run({ proactive: true }) returns all required pipeline fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ proactive: true });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription');
    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('urgency');
    expect(result).toHaveProperty('followup');
    expect(result).toHaveProperty('ttsResult');

    await NeuroBridgePipeline.stop();
  });

  test('proactive run sets transcription to null (no audio recorded)', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ proactive: true });
    expect(result.transcription).toBeNull();
    await NeuroBridgePipeline.stop();
  });

  test('Q&A run still sets transcription to a string', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is around me?',
    });
    expect(typeof result.transcription).toBe('string');
    expect(result.transcription).toBe('What is around me?');
    await NeuroBridgePipeline.stop();
  });

  test('proactive mode returns valid advice shape', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ proactive: true });
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    expect(['low', 'medium', 'high']).toContain(result.urgency);
    expect(typeof result.followup).toBe('string');
    await NeuroBridgePipeline.stop();
  });

  test('proactive social mode returns valid advice', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ proactive: true, mode: 'social' });
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    expect(['low', 'medium', 'high']).toContain(result.urgency);
    await NeuroBridgePipeline.stop();
  });

  test('proactive mode completes within latency budget', async () => {
    await NeuroBridgePipeline.start();
    const t0 = Date.now();
    await NeuroBridgePipeline.run({ proactive: true });
    const elapsed = Date.now() - t0;
    // Proactive is faster than Q&A — no audio recording window
    expect(elapsed).toBeLessThan(3000);
    await NeuroBridgePipeline.stop();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Conciseness — Mock Response Word Counts
// ─────────────────────────────────────────────────────────────────────────────

describe('Conciseness — Mock Response Word Counts', () => {
  const wordCount = str => str.trim().split(/\s+/).length;

  test('all scene mock advice strings are under 15 words', async () => {
    // Cycle through all 4 scene mocks
    const results = [];
    for (let i = 0; i < 4; i++) {
      results.push(await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q', mode: 'scene' }));
    }
    results.forEach(r => {
      expect(wordCount(r.advice)).toBeLessThanOrEqual(15);
    });
  });

  test('all social mock advice strings are under 15 words', async () => {
    // Cycle through all 5 expression mocks
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q', mode: 'social' }));
    }
    results.forEach(r => {
      expect(wordCount(r.advice)).toBeLessThanOrEqual(15);
    });
  });

  test('all mock followup strings are under 12 words', async () => {
    // Collect all 4 scene + 5 social mocks (9 × 600 ms mock delay = ~5.4 s)
    const scene = [];
    for (let i = 0; i < 4; i++) {
      scene.push(await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q', mode: 'scene' }));
    }
    const social = [];
    for (let i = 0; i < 5; i++) {
      social.push(await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q', mode: 'social' }));
    }
    [...scene, ...social].forEach(r => {
      if (r.followup) {
        expect(wordCount(r.followup)).toBeLessThanOrEqual(12);
      }
    });
  }, 10_000);
});
