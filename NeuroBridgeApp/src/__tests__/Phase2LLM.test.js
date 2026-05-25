/**
 * Phase2LLM.test.js — LLM Integration Test Suite
 *
 * Tests PromptBuilder, ResponseParser, ClaudeService (mock), and the full
 * Phases 1+2 pipeline — all in mock mode, no API keys required.
 *
 * Run: npx jest src/__tests__/Phase2LLM.test.js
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
import ResponseParser from '../llm/ResponseParser';
import ClaudeService from '../llm/ClaudeService';
import MockDeviceKit from '../sdk/MockDeviceKit';
import DATSDKManager from '../sdk/DATSDKManager';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';

// Minimal synthetic base64 frame (reused across tests)
const MOCK_FRAME = {
  base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQoFBQQEBQoLCgYGDAsM',
  timestamp: Date.now(),
  frameIndex: 1,
  isMock: true,
};

// ─────────────────────────────────────────────────────────────────────────────
// PromptBuilder
// ─────────────────────────────────────────────────────────────────────────────

describe('PromptBuilder', () => {
  test('builds a valid Anthropic request body', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'What is happening around me?',
    });

    expect(body).toHaveProperty('model', 'claude-sonnet-4-6');
    expect(body).toHaveProperty('system');
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe('user');
  });

  test('mock frame sends scene description text block + transcription text block', () => {
    // MOCK_FRAME.isMock = true — PromptBuilder substitutes a text scene description
    // instead of sending the 1×1 synthetic JPEG (which Claude's vision API rejects).
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'Is it busy here?',
    });

    const content = body.messages[0].content;
    const sceneBlock = content.find(b => b.type === 'text' && b.text.includes('[Scene:'));
    const transcriptionBlock = content.find(b => b.type === 'text' && !b.text.includes('[Scene:'));

    expect(sceneBlock).toBeDefined();
    expect(sceneBlock.text).toMatch(/Indoor environment/i);

    expect(transcriptionBlock).toBeDefined();
    expect(transcriptionBlock.text).toBe('Is it busy here?');
  });

  test('trims whitespace from transcription', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: '   what is ahead?   ',
    });
    // With isMock=true, content has two text blocks: scene description + transcription.
    // Find the transcription block (it does not contain '[Scene:').
    const transcriptionBlock = body.messages[0].content.find(
      b => b.type === 'text' && !b.text.includes('[Scene:')
    );
    expect(transcriptionBlock.text).toBe('what is ahead?');
  });

  test('throws if frame.base64 is missing', () => {
    expect(() =>
      PromptBuilder.build({ frame: {}, transcription: 'hello' })
    ).toThrow('frame.base64 is required');
  });

  test('omits transcription block when transcription is empty (proactive mode)', () => {
    const body = PromptBuilder.build({ frame: MOCK_FRAME, transcription: '   ' });
    // Only the scene description block — no transcription text block added
    expect(body.messages[0].content).toHaveLength(1);
    expect(body.messages[0].content[0].text).toMatch(/\[Scene:/);
  });

  test('system prompt instructs JSON-only output', () => {
    const body = PromptBuilder.build({
      frame: MOCK_FRAME,
      transcription: 'test',
    });
    expect(body.system).toMatch(/JSON only/i);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ResponseParser
// ─────────────────────────────────────────────────────────────────────────────

describe('ResponseParser', () => {
  const makeResponse = (text) => ({
    content: [{ type: 'text', text }],
  });

  test('parses a valid JSON response', () => {
    const result = ResponseParser.parse(makeResponse(JSON.stringify({
      advice: 'You are in a quiet corridor.',
      urgency: 'low',
      followup: 'Do you want me to guide you?',
    })));

    expect(result.advice).toBe('You are in a quiet corridor.');
    expect(result.urgency).toBe('low');
    expect(result.followup).toBe('Do you want me to guide you?');
  });

  test('accepts all three urgency values', () => {
    for (const urgency of ['low', 'medium', 'high']) {
      const result = ResponseParser.parse(makeResponse(JSON.stringify({
        advice: 'Test advice.',
        urgency,
        followup: '',
      })));
      expect(result.urgency).toBe(urgency);
    }
  });

  test('strips markdown code fences', () => {
    const raw = '```json\n{"advice":"Look ahead.","urgency":"low","followup":"Need more?"}\n```';
    const result = ResponseParser.parse(makeResponse(raw));
    expect(result.advice).toBe('Look ahead.');
  });

  test('followup defaults to empty string if omitted', () => {
    const result = ResponseParser.parse(makeResponse(JSON.stringify({
      advice: 'The path is clear.',
      urgency: 'low',
    })));
    expect(result.followup).toBe('');
  });

  test('returns fallback on invalid JSON', () => {
    const result = ResponseParser.parse(makeResponse('not json at all'));
    expect(result._fallback).toBe(true);
    expect(result.advice).toBeTruthy();
    expect(result.urgency).toBe('low');
  });

  test('returns fallback on invalid urgency value', () => {
    const result = ResponseParser.parse(makeResponse(JSON.stringify({
      advice: 'Something.',
      urgency: 'critical', // invalid
      followup: '',
    })));
    expect(result._fallback).toBe(true);
  });

  test('returns fallback on missing advice field', () => {
    const result = ResponseParser.parse(makeResponse(JSON.stringify({
      urgency: 'low',
      followup: '',
    })));
    expect(result._fallback).toBe(true);
  });

  test('returns fallback on null input', () => {
    const result = ResponseParser.parse(null);
    expect(result._fallback).toBe(true);
  });

  test('trims whitespace from advice and followup', () => {
    const result = ResponseParser.parse(makeResponse(JSON.stringify({
      advice: '  Look left.  ',
      urgency: 'medium',
      followup: '  Want directions?  ',
    })));
    expect(result.advice).toBe('Look left.');
    expect(result.followup).toBe('Want directions?');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ClaudeService — Mock Mode
// ─────────────────────────────────────────────────────────────────────────────

describe('ClaudeService — Mock Mode', () => {
  test('returns a valid advice object', async () => {
    const result = await ClaudeService.query({
      frame: MOCK_FRAME,
      transcription: 'What do you see?',
    });

    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
    expect(['low', 'medium', 'high']).toContain(result.urgency);
    expect(typeof result.followup).toBe('string');
  });

  test('cycles through different mock responses', async () => {
    const r1 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q1' });
    const r2 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q2' });
    const r3 = await ClaudeService.query({ frame: MOCK_FRAME, transcription: 'q3' });

    const advices = [r1.advice, r2.advice, r3.advice];
    // At least two responses should differ (mock cycles through 4 variants)
    const unique = new Set(advices);
    expect(unique.size).toBeGreaterThan(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Full Pipeline — Phases 1 + 2 (Mock Mode)
// ─────────────────────────────────────────────────────────────────────────────

describe('Full Pipeline — Phases 1 + 2 (Mock)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('run() returns all required fields', async () => {
    await NeuroBridgePipeline.start();

    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is around me?',
    });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription', 'What is around me?');
    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('urgency');
    expect(result).toHaveProperty('followup');

    expect(typeof result.advice).toBe('string');
    expect(['low', 'medium', 'high']).toContain(result.urgency);
    expect(typeof result.followup).toBe('string');

    await NeuroBridgePipeline.stop();
  });

  test('frame is included in output for Phase 3 reference', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ recordingDuration: 50 });
    expect(result.frame.isMock).toBe(true);
    expect(typeof result.frame.base64).toBe('string');
    await NeuroBridgePipeline.stop();
  });

  test('run() throws if called before start()', async () => {
    await expect(NeuroBridgePipeline.run()).rejects.toThrow('not started');
  });

  test('triggerCapture() is backwards-compatible alias for run()', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.triggerCapture({
      recordingDuration: 50,
      mockTranscription: 'Test question',
    });
    expect(result).toHaveProperty('advice');
    await NeuroBridgePipeline.stop();
  });
});
