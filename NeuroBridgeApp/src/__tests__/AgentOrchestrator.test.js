/**
 * AgentOrchestrator.test.js — Agentic Workflow Test Suite
 *
 * Tests the three-component agentic layer that sits above the existing pipeline:
 *
 * 1. ROUTERAGENT — Auto Mode Detection
 *    Instead of the caller deciding 'scene' or 'social', the RouterAgent reads
 *    the user's question and automatically routes to the right mode.
 *
 *    Real-world examples:
 *      "What is happening around me?"      → scene  (environment question)
 *      "How does this person seem to you?" → social (person-focused question)
 *      null (proactive, no question)       → scene  (default, Claude infers)
 *
 * 2. NEUROTYPICALITYMETRIC — Response Quality Check
 *    After Claude generates advice, the metric scores how appropriate it is
 *    from a neurotypical social standpoint (0–100). High score = calm and
 *    suitable. Below 60 = flagged as potentially too blunt or alarming.
 *
 *    Examples:
 *      "The area ahead is clear." (urgency: low)  → score 85 (appropriate)
 *      "Important: Path blocked." (urgency: high) → score 72 (assertive, noted)
 *
 * 3. NEUROBRIDGEAGENT — Full Agentic Pipeline
 *    Orchestrates: RouterAgent → ClaudeService → NeurotypicalityMetric → TTS
 *    The caller only needs to pass frame + transcription. Mode is decided
 *    automatically. The result includes everything the standard pipeline returns
 *    plus mode (auto-detected) and neurotypicality (quality score).
 *
 * 4. NEUROBRIDGEPIPELINE — Agent Mode Integration
 *    run({ agentMode: true }) delegates Phases 2–4 to NeuroBridgeAgent.
 *    run() without agentMode is unchanged — no regression.
 *
 * All tests run in mock mode — no API keys, hardware, or network required.
 *
 * Run: npx jest src/__tests__/AgentOrchestrator.test.js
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

import RouterAgent from '../agents/RouterAgent';
import NeurotypicalityMetric from '../agents/NeurotypicalityMetric';
import NeuroBridgeAgent from '../agents/NeuroBridgeAgent';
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
// RouterAgent — Mock Routing
// ─────────────────────────────────────────────────────────────────────────────

describe('RouterAgent — Mock Routing', () => {
  test('routes to social when transcription contains "person"', async () => {
    const result = await RouterAgent.classify({
      frame: MOCK_FRAME,
      transcription: 'How does this person seem to you?',
    });
    expect(result.mode).toBe('social');
  });

  test('routes to social when transcription contains "expression"', async () => {
    const result = await RouterAgent.classify({
      frame: MOCK_FRAME,
      transcription: 'What is their facial expression?',
    });
    expect(result.mode).toBe('social');
  });

  test('routes to scene for environment questions', async () => {
    const result = await RouterAgent.classify({
      frame: MOCK_FRAME,
      transcription: 'What is happening around me right now?',
    });
    expect(result.mode).toBe('scene');
  });

  test('routes to scene when transcription is null (proactive mode)', async () => {
    const result = await RouterAgent.classify({
      frame: MOCK_FRAME,
      transcription: null,
    });
    expect(result.mode).toBe('scene');
  });

  test('mode is always "scene" or "social"', async () => {
    const r1 = await RouterAgent.classify({ frame: MOCK_FRAME, transcription: 'Where am I?' });
    const r2 = await RouterAgent.classify({ frame: MOCK_FRAME, transcription: 'How does this person feel?' });
    expect(['scene', 'social']).toContain(r1.mode);
    expect(['scene', 'social']).toContain(r2.mode);
  });

  test('returns a reason string explaining the routing decision', async () => {
    const result = await RouterAgent.classify({
      frame: MOCK_FRAME,
      transcription: 'Is this area safe?',
    });
    expect(typeof result.reason).toBe('string');
    expect(result.reason.length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NeurotypicalityMetric — Mock Scoring
// ─────────────────────────────────────────────────────────────────────────────

describe('NeurotypicalityMetric — Mock Scoring', () => {
  test('returns a score between 0 and 100', async () => {
    const result = await NeurotypicalityMetric.score({
      advice: 'The area ahead is clear. Move forward safely.',
      urgency: 'low',
    });
    expect(result.score).toBeGreaterThanOrEqual(0);
    expect(result.score).toBeLessThanOrEqual(100);
  });

  test('returns a non-empty reason string', async () => {
    const result = await NeurotypicalityMetric.score({
      advice: 'The space is busy but manageable.',
      urgency: 'medium',
    });
    expect(typeof result.reason).toBe('string');
    expect(result.reason.length).toBeGreaterThan(0);
  });

  test('returns a boolean flagged field', async () => {
    const result = await NeurotypicalityMetric.score({
      advice: 'The area ahead is clear. Move forward safely.',
      urgency: 'low',
    });
    expect(typeof result.flagged).toBe('boolean');
  });

  test('low urgency advice scores 80 or above (calm and appropriate)', async () => {
    const result = await NeurotypicalityMetric.score({
      advice: 'The area ahead is clear. Move forward safely.',
      urgency: 'low',
    });
    expect(result.score).toBeGreaterThanOrEqual(80);
  });

  test('high urgency advice scores lower than low urgency (assertive — noted)', async () => {
    const low = await NeurotypicalityMetric.score({ advice: 'Area is clear.', urgency: 'low' });
    const high = await NeurotypicalityMetric.score({ advice: 'Important: Path blocked.', urgency: 'high' });
    expect(high.score).toBeLessThan(low.score);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NeuroBridgeAgent — Full Agentic Pipeline
// ─────────────────────────────────────────────────────────────────────────────

describe('NeuroBridgeAgent — Full Agentic Pipeline (Mock)', () => {
  test('returns all required fields', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'What is happening around me?',
    });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription');
    expect(result).toHaveProperty('mode');
    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('urgency');
    expect(result).toHaveProperty('followup');
    expect(result).toHaveProperty('neurotypicality');
    expect(result).toHaveProperty('ttsResult');
  });

  test('mode is auto-detected and is either "scene" or "social"', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'Where am I?',
    });
    expect(['scene', 'social']).toContain(result.mode);
  });

  test('social transcription auto-routes to social mode', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'How does this person seem to you?',
    });
    expect(result.mode).toBe('social');
  });

  test('scene transcription auto-routes to scene mode', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'What is happening around me right now?',
    });
    expect(result.mode).toBe('scene');
  });

  test('null transcription (proactive) returns transcription null and valid advice', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: null,
    });
    expect(result.transcription).toBeNull();
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
  });

  test('neurotypicality has score, reason, and flagged fields', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'Is this area safe?',
    });
    expect(typeof result.neurotypicality.score).toBe('number');
    expect(typeof result.neurotypicality.reason).toBe('string');
    expect(typeof result.neurotypicality.flagged).toBe('boolean');
  });

  test('advice is a non-empty string', async () => {
    const result = await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'What should I do next?',
    });
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);
  });

  test('full agentic cycle completes within latency budget', async () => {
    const t0 = Date.now();
    await NeuroBridgeAgent.run({
      frame: MOCK_FRAME,
      transcription: 'What is around me?',
    });
    expect(Date.now() - t0).toBeLessThan(3000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// NeuroBridgePipeline — Agent Mode Integration
// ─────────────────────────────────────────────────────────────────────────────

describe('NeuroBridgePipeline — Agent Mode Integration (Mock)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    // Reset the callback queue and emitter added by the Loop 1 fix.
    // Without this, callbacks from a previous test accumulate in the array
    // and are all re-registered when _eventEmitter is set up in the next test,
    // causing multiple firings per connection-state event.
    DATSDKManager._pendingStateCallbacks = [];
    DATSDKManager._eventEmitter = null;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('run({ agentMode: true }) returns mode and neurotypicality in addition to standard fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is happening around me?',
      agentMode: true,
    });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription');
    expect(result).toHaveProperty('mode');
    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('neurotypicality');
    expect(result).toHaveProperty('ttsResult');

    await NeuroBridgePipeline.stop();
  });

  test('run() without agentMode is unchanged — no mode or neurotypicality in result', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'What is around me?',
    });

    expect(result).toHaveProperty('advice');
    expect(result).toHaveProperty('ttsResult');
    expect(result.mode).toBeUndefined();
    expect(result.neurotypicality).toBeUndefined();

    await NeuroBridgePipeline.stop();
  });

  test('agentMode + proactive returns transcription null and valid advice', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      agentMode: true,
      proactive: true,
    });

    expect(result.transcription).toBeNull();
    expect(typeof result.advice).toBe('string');
    expect(result.advice.length).toBeGreaterThan(0);

    await NeuroBridgePipeline.stop();
  });

  test('agentMode ttsResult contains all required TTS output fields', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({
      recordingDuration: 50,
      mockTranscription: 'Is this area safe?',
      agentMode: true,
    });

    expect(result.ttsResult).toHaveProperty('spokenText');
    expect(result.ttsResult).toHaveProperty('urgency');
    expect(result.ttsResult).toHaveProperty('rate');
    expect(result.ttsResult).toHaveProperty('durationMs');
    expect(result.ttsResult).toHaveProperty('followupSpoken');

    await NeuroBridgePipeline.stop();
  });
});
