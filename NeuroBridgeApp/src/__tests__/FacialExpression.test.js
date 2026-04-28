/**
 * FacialExpression.test.js — Social Mode / Facial Expression Reading Test Suite
 *
 * Tests the 'social' pipeline mode, which reads the facial expression and body
 * language of the person the user is looking at, then gives calm, real-time
 * social guidance through the glasses speaker.
 *
 * Scenarios covered (mock responses):
 *   1. Friendly / relaxed   → urgency: low  — "open and calm"
 *   2. Confused             → urgency: medium — "may need a moment"
 *   3. Frustrated / tense   → urgency: medium — "jaw tight, brow furrowed"
 *   4. Sad / withdrawn      → urgency: low  — "quiet and withdrawn"
 *   5. Stressed / overwhelmed → urgency: high — "expression is strained"
 *
 * All tests run in mock mode — no API keys, hardware, or network required.
 *
 * Run: npx jest src/__tests__/FacialExpression.test.js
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

// Minimal synthetic mock frame (reused across tests)
const MOCK_FRAME = {
  base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQoFBQQEBQoLCgYGDAsM',
  timestamp: Date.now(),
  frameIndex: 1,
  isMock: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// PromptBuilder — Social Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('PromptBuilder — Social Mode', () => {
  test('builds a valid request body in social mode', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'How does this person seem?',
      mode: 'social',
    });

    expect(body).toHaveProperty('model', 'claude-sonnet-4-6');
    expect(body).toHaveProperty('system');
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe('user');
  });

  test('social system prompt mentions facial expressions', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What can you see?',
      mode: 'social',
    });
    expect(body.system).toMatch(/facial expression|face|emotion|body language/i);
  });

  test('social system prompt still requires JSON-only output', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What can you see?',
      mode: 'social',
    });
    expect(body.system).toMatch(/JSON only/i);
  });

  test('social mode mock frame sends a text description mentioning a person', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'How is this person feeling?',
      mode: 'social',
    });
    // isMock=true → text block; the scene description (not the transcription) contains '[Scene:'
    const sceneBlock = body.messages[0].content.find(
      b => b.type === 'text' && b.text.includes('[Scene:')
    );
    expect(sceneBlock).toBeDefined();
    expect(sceneBlock.text).toMatch(/person/i);
  });

  test('scene mode mock description mentions environment, not a person', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What is around me?',
      mode: 'scene',
    });
    const sceneBlock = body.messages[0].content.find(
      b => b.type === 'text' && b.text.includes('[Scene:')
    );
    expect(sceneBlock).toBeDefined();
    expect(sceneBlock.text).toMatch(/pathways|environment|hazards/i);
  });

  test('mode defaults to scene when not specified', () => {
    const bodyDefault = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What is around me?',
    });
    const bodyScene = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What is around me?',
      mode: 'scene',
    });
    expect(bodyDefault.system).toBe(bodyScene.system);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ClaudeService — Expression Mock Responses
// ─────────────────────────────────────────────────────────────────────────────

describe('ClaudeService — Expression Mock Responses', () => {
  test('returns a valid advice object in social mode', async () => {
    const result = await ClaudeService.query({
      frame: MOCK_FRAME,
      transcription: 'How does this person seem?',
      mode: 'social',
    });

    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    expect(['low', 'medium', 'high']).toContain(result.urgency);
    expect(typeof result.followup).toBe('string');
  });

  test('expression mock advice mentions emotional or social context', async () => {
    // Collect all 5 expression mock responses to check every one
    const results = [];
    for (let i = 0; i < 5; i++) {
      results.push(await ClaudeService.query({
        frame: MOCK_FRAME,
        transcription: 'How does this person seem?',
        mode: 'social',
      }));
    }
    const socialKeywords = /express|look|person|feel|appear|posture|tense|relax|calm|stress|sad|confus/i;
    results.forEach(r => {
      expect(r.advice).toMatch(socialKeywords);
    });
  });

  test('cycles through different expression mock responses', async () => {
    const r1 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q1', mode: 'social' });
    const r2 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q2', mode: 'social' });
    const r3 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q3', mode: 'social' });

    const unique = new Set([r1.advice, r2.advice, r3.advice]);
    expect(unique.size).toBeGreaterThan(1);
  });

  test('social mode and scene mode return different mock responses', async () => {
    const social = await ClaudeService.query({
      frame: MOCK_FRAME,
      transcription: 'What is happening?',
      mode: 'social',
    });
    const scene = await ClaudeService.query({
      frame: MOCK_FRAME,
      transcription: 'What is happening?',
      mode: 'scene',
    });
    expect(social.advice).not.toBe(scene.advice);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Expression Mock — Urgency Coverage
// ─────────────────────────────────────────────────────────────────────────────

describe('Expression Mock — Urgency Coverage', () => {
  let allResults;

  beforeAll(async () => {
    // Collect a full cycle of all 5 expression mock responses
    allResults = [];
    for (let i = 0; i < 5; i++) {
      allResults.push(await ClaudeService.query({
        frame: MOCK_FRAME,
        transcription: 'How does this person seem?',
        mode: 'social',
      }));
    }
  });

  test('at least one expression scenario has low urgency (friendly or calm)', () => {
    expect(allResults.some(r => r.urgency === 'low')).toBe(true);
  });

  test('at least one expression scenario has medium urgency (confused or tense)', () => {
    expect(allResults.some(r => r.urgency === 'medium')).toBe(true);
  });

  test('at least one expression scenario has high urgency (stressed or overwhelmed)', () => {
    expect(allResults.some(r => r.urgency === 'high')).toBe(true);
  });

  test('all expression mock responses have valid shape', () => {
    allResults.forEach(r => {
      expect(typeof r.advice).toBe('string');
      expect(r.advice.length).toBeGreaterThan(0);
      expect(['low', 'medium', 'high']).toContain(r.urgency);
      expect(typeof r.followup).toBe('string');
    });
  });

  test('all expression followups are non-empty (social scenarios always suggest a next step)', () => {
    allResults.forEach(r => {
      expect(r.followup.length).toBeGreaterThan(0);
    });
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Full Pipeline — Social Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('Full Pipeline — Social Mode (Mock)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('run() in social mode returns all required pipeline fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'How does this person seem?',
      mode: 'social',
    });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription', 'How does this person seem?');
    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('urgency');
    expect(result).toHaveProperty('followup');
    expect(result).toHaveProperty('ttsResult');

    await NeuroBridgePipeline.stop();
  });

  test('run() without mode defaults to scene (backwards compatible)', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is around me?',
    });
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    await NeuroBridgePipeline.stop();
  });

  test('social mode ttsResult has all required fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is this person feeling?',
      mode: 'social',
    });
    expect(result.ttsResult).toHaveProperty('spokenText');
    expect(result.ttsResult).toHaveProperty('urgency');
    expect(result.ttsResult).toHaveProperty('rate');
    expect(result.ttsResult).toHaveProperty('durationMs');
    expect(result.ttsResult).toHaveProperty('followupSpoken');
    await NeuroBridgePipeline.stop();
  });

  test('social mode advice is a non-empty string', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'How does this person look?',
      mode: 'social',
    });
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    await NeuroBridgePipeline.stop();
  });

  test('ttsResult.urgency matches pipeline urgency in social mode', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'How does this person seem?',
      mode: 'social',
    });
    expect(result.ttsResult.urgency).toBe(result.urgency);
    await NeuroBridgePipeline.stop();
  });

  test('social mode pipeline completes within latency budget', async () => {
    await NeuroBridgePipeline.start();
    const t0 = Date.now();
    await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is this person expressing?',
      mode: 'social',
    });
    const elapsed = Date.now() - t0;
    expect(elapsed).toBeLessThan(3000);
    await NeuroBridgePipeline.stop();
  });
});
