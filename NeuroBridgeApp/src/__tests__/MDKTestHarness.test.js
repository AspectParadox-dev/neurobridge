/**
 * MDKTestHarness — Phase 1 Test Suite
 *
 * Tests the full Phase 1 pipeline using the Mock Device Kit (MDK).
 * No physical glasses or API keys required.
 *
 * Run: npx jest src/__tests__/MDKTestHarness.test.js
 */

// ── Mock react-native before any imports ─────────────────────────────────────

jest.mock('react-native', () => ({
  NativeModules: {},
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
  Platform: { OS: 'ios' },
}));

// ── Force mock mode via config ────────────────────────────────────────────────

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

import MockDeviceKit from '../sdk/MockDeviceKit';
import DATSDKManager from '../sdk/DATSDKManager';
import WhisperSTTService from '../services/WhisperSTTService';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';

// ─────────────────────────────────────────────────────────────────────────────
// MDK — Device Pairing
// ─────────────────────────────────────────────────────────────────────────────

describe('MDK — Device Pairing', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
  });

  test('pairs Ray-Ban Meta device', async () => {
    await MockDeviceKit.pairRaybanMeta();
    expect(MockDeviceKit.isPaired).toBe(true);
  });

  test('throws when powering on before pairing', async () => {
    await expect(MockDeviceKit.simulatePowerOn()).rejects.toThrow('not paired');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// MDK — State Sequence
// ─────────────────────────────────────────────────────────────────────────────

describe('MDK — State Sequence', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
  });

  test('completes PowerOn → Unfold → Don in order', async () => {
    await MockDeviceKit.pairRaybanMeta();
    await MockDeviceKit.simulatePowerOn();
    await MockDeviceKit.simulateUnfold();
    await MockDeviceKit.simulateDon();

    expect(MockDeviceKit.isPoweredOn).toBe(true);
    expect(MockDeviceKit.isUnfolded).toBe(true);
    expect(MockDeviceKit.isDonned).toBe(true);
  });

  test('throws when unfolding before powering on', async () => {
    await MockDeviceKit.pairRaybanMeta();
    await expect(MockDeviceKit.simulateUnfold()).rejects.toThrow('not powered on');
  });

  test('throws when donning before unfolding', async () => {
    await MockDeviceKit.pairRaybanMeta();
    await MockDeviceKit.simulatePowerOn();
    await expect(MockDeviceKit.simulateDon()).rejects.toThrow('not unfolded');
  });

  test('emits connection state events in correct order', async () => {
    const states = [];
    MockDeviceKit.onConnectionStateChange(({ state }) => states.push(state));

    await MockDeviceKit.pairRaybanMeta();
    await MockDeviceKit.simulatePowerOn();
    await MockDeviceKit.simulateUnfold();
    await MockDeviceKit.simulateDon();

    expect(states).toEqual(['PAIRED', 'POWERED_ON', 'UNFOLDED', 'DONNED']);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// MDK — Frame Capture
// ─────────────────────────────────────────────────────────────────────────────

describe('MDK — Frame Capture', () => {
  beforeEach(async () => {
    MockDeviceKit._reset();
    await MockDeviceKit.pairRaybanMeta();
    await MockDeviceKit.simulatePowerOn();
    await MockDeviceKit.simulateUnfold();
    await MockDeviceKit.simulateDon();
  });

  test('captured frame has required fields', async () => {
    const frame = await MockDeviceKit.captureFrame();
    expect(frame).toHaveProperty('base64');
    expect(frame).toHaveProperty('timestamp');
    expect(frame).toHaveProperty('frameIndex');
    expect(frame.isMock).toBe(true);
  });

  test('frame index increments on each capture', async () => {
    const f1 = await MockDeviceKit.captureFrame();
    const f2 = await MockDeviceKit.captureFrame();
    expect(f2.frameIndex).toBe(f1.frameIndex + 1);
  });

  test('setCameraFeed logs H.265 path', () => {
    const spy = jest.spyOn(console, 'log').mockImplementation(() => {});
    MockDeviceKit.setCameraFeed('/test/scene.h265');
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('scene.h265'));
    spy.mockRestore();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// STT — Whisper Mock
// ─────────────────────────────────────────────────────────────────────────────

describe('STT — Whisper Mock Transcription', () => {
  test('returns default mock transcription', async () => {
    const text = await WhisperSTTService.transcribeMock();
    expect(typeof text).toBe('string');
    expect(text.length).toBeGreaterThan(0);
  });

  test('returns custom mock transcription', async () => {
    const text = await WhisperSTTService.transcribeMock('Is it busy in here?');
    expect(text).toBe('Is it busy in here?');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Audio — BluetoothAudioManager (mock mode)
// ─────────────────────────────────────────────────────────────────────────────

describe('BluetoothAudioManager — Mock Mode', () => {
  beforeEach(() => {
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('startRecording returns a file path', async () => {
    const path = await BluetoothAudioManager.startRecording();
    expect(typeof path).toBe('string');
    expect(path.length).toBeGreaterThan(0);
    expect(BluetoothAudioManager.isRecording).toBe(true);
  });

  test('stopRecording returns the same path and clears recording state', async () => {
    await BluetoothAudioManager.startRecording();
    const path = await BluetoothAudioManager.stopRecording();
    expect(typeof path).toBe('string');
    expect(BluetoothAudioManager.isRecording).toBe(false);
  });

  test('stopRecording when not recording returns null', async () => {
    const result = await BluetoothAudioManager.stopRecording();
    expect(result).toBeNull();
  });

  test('calling startRecording twice returns the same path', async () => {
    const p1 = await BluetoothAudioManager.startRecording();
    const p2 = await BluetoothAudioManager.startRecording();
    expect(p1).toBe(p2);
    await BluetoothAudioManager.stopRecording();
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Phase 1 Pipeline — End-to-End (MDK)
// ─────────────────────────────────────────────────────────────────────────────

describe('Phase 1 Pipeline — End-to-End (MDK)', () => {
  beforeEach(() => {
    MockDeviceKit._reset();
    DATSDKManager._initialized = false;
    NeuroBridgePipeline.isRunning = false;
    BluetoothAudioManager._isRecording = false;
    BluetoothAudioManager._currentPath = null;
  });

  test('starts pipeline without error', async () => {
    await NeuroBridgePipeline.start();
    expect(NeuroBridgePipeline.isRunning).toBe(true);
    await NeuroBridgePipeline.stop();
  });

  test('triggerCapture returns frame and transcription', async () => {
    await NeuroBridgePipeline.start();

    const result = await NeuroBridgePipeline.triggerCapture({
      recordingDuration: 50,
      mockTranscription: 'What is in front of me?',
    });

    expect(result).toHaveProperty('frame');
    expect(result).toHaveProperty('transcription');
    expect(result.frame.isMock).toBe(true);
    expect(result.transcription).toBe('What is in front of me?');

    await NeuroBridgePipeline.stop();
  });

  test('frame has base64 data ready for LLM call', async () => {
    await NeuroBridgePipeline.start();
    const { frame } = await NeuroBridgePipeline.triggerCapture({ recordingDuration: 50 });
    expect(typeof frame.base64).toBe('string');
    expect(frame.base64.length).toBeGreaterThan(0);
    await NeuroBridgePipeline.stop();
  });

  test('triggerCapture throws if called before start', async () => {
    await expect(NeuroBridgePipeline.triggerCapture()).rejects.toThrow('not started');
  });

  test('stop sets isRunning to false', async () => {
    await NeuroBridgePipeline.start();
    await NeuroBridgePipeline.stop();
    expect(NeuroBridgePipeline.isRunning).toBe(false);
  });
});
