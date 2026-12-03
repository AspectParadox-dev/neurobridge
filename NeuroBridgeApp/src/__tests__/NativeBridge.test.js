/**
 * NativeBridge.test.js — Real-device JS path with the iOS native modules stubbed
 *
 * The Swift modules (DATSDKNativeModule, BluetoothAudioNativeModule, TTSNativeModule)
 * can only run on an iPhone. This suite replaces them with Jest fakes that follow the
 * same contract, so everything the JavaScript side does with real glasses is checked
 * on Windows before a cloud build:
 *   - DATSDKManager: initialize / stream / capture / status / connection events / native logs
 *   - The full pipeline with USE_MOCK_DEVICE=false (real frame → PromptBuilder image block)
 *   - TTSService speaking advice and follow-up through the native module
 *   - Whisper file handling for paths returned by the native recorder
 *   - DiagnosticsLog (the in-app log that replaces the Xcode console)
 *
 * Run: npx jest src/__tests__/NativeBridge.test.js
 */

// ── Native module fakes ──────────────────────────────────────────────────────

const mockListeners = {};
const mockFrame = {
  base64: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHR8eHRocHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==',
  timestamp: 1700000000000,
  frameIndex: 1,
  isMock: false,
  width: 504,
  height: 896,
};

jest.mock('react-native', () => ({
  NativeModules: {
    DATSDKNativeModule: {
      initialize: jest.fn(() => Promise.resolve({ registered: true, connectionState: 'CONNECTED' })),
      startVideoStream: jest.fn(() => Promise.resolve({ streamState: 'streaming' })),
      captureFrame: jest.fn(() => Promise.resolve({ ...mockFrame })),
      stopVideoStream: jest.fn(() => Promise.resolve(null)),
      getStatus: jest.fn(() => Promise.resolve({ registered: true, connectionState: 'CONNECTED' })),
      getLogs: jest.fn(() => Promise.resolve([
        { time: 1, level: 'info', source: 'glasses', message: 'Meta glasses SDK configured' },
      ])),
    },
    BluetoothAudioNativeModule: {
      startRecording: jest.fn(() => Promise.resolve('/tmp/neurobridge_question_1.m4a')),
      stopRecording: jest.fn(() => Promise.resolve('/tmp/neurobridge_question_1.m4a')),
    },
    TTSNativeModule: {
      speak: jest.fn(({ text, rate, urgency }) =>
        Promise.resolve({ spokenText: text, rate, urgency, durationMs: 5 })),
    },
  },
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn((event, cb) => {
      (mockListeners[event] = mockListeners[event] || []).push(cb);
      return { remove: jest.fn() };
    }),
  })),
  Platform: { OS: 'ios' },
}));

jest.mock('../config', () => ({
  USE_MOCK_DEVICE: false,
  USE_MOCK_LLM: true,
  USE_REAL_TTS: true,
  OPENAI_API_KEY: 'test-key',
  ANTHROPIC_API_KEY: 'test-key',
  LLM_MODEL: 'claude-sonnet-4-6',
  LATENCY_WARN_MS: 3000,
}));

jest.mock('axios', () => ({
  post: jest.fn(() => Promise.resolve({ data: { text: 'What is in front of me?' } })),
}));

// ── Imports ───────────────────────────────────────────────────────────────────

import { NativeModules } from 'react-native';
import axios from 'axios';
import DATSDKManager from '../sdk/DATSDKManager';
import NeuroBridgePipeline from '../pipeline/NeuroBridgePipeline';
import TTSService from '../services/TTSService';
import WhisperSTTService, { audioFilePart } from '../services/WhisperSTTService';
import PromptBuilder from '../llm/PromptBuilder';
import DiagnosticsLog, { DiagnosticsLog as DiagnosticsLogClass } from '../utils/DiagnosticsLog';

const { DATSDKNativeModule, TTSNativeModule, BluetoothAudioNativeModule } = NativeModules;

const flush = () => new Promise(resolve => setImmediate(resolve));

function emit(event, payload) {
  (mockListeners[event] || []).forEach(cb => cb(payload));
}

beforeEach(() => {
  jest.clearAllMocks();
  NeuroBridgePipeline.isRunning = false;
  DATSDKManager._initialized = false;
});

// ─────────────────────────────────────────────────────────────────────────────
// DATSDKManager — real-device mode
// ─────────────────────────────────────────────────────────────────────────────

describe('DATSDKManager — real device (native module stubbed)', () => {
  test('initialize() calls the native module and returns its status', async () => {
    const status = await DATSDKManager.initialize();
    expect(DATSDKNativeModule.initialize).toHaveBeenCalledTimes(1);
    expect(status.registered).toBe(true);
  });

  test('captureFrame() before initialize() throws a clear error', async () => {
    await expect(DATSDKManager.captureFrame()).rejects.toThrow('not initialized');
  });

  test('captureFrame() returns the native JPEG frame with isMock=false', async () => {
    await DATSDKManager.initialize();
    const frame = await DATSDKManager.captureFrame();
    expect(frame.isMock).toBe(false);
    expect(frame.base64.length).toBeGreaterThan(100);
    expect(frame.width).toBe(504);
  });

  test('startVideoStream() and stopVideoStream() reach the native module', async () => {
    await DATSDKManager.initialize();
    await DATSDKManager.startVideoStream();
    await DATSDKManager.stopVideoStream();
    expect(DATSDKNativeModule.startVideoStream).toHaveBeenCalledTimes(1);
    expect(DATSDKNativeModule.stopVideoStream).toHaveBeenCalledTimes(1);
  });

  test('onConnectionStateChange() replays CONNECTED when glasses are already available', async () => {
    const cb = jest.fn();
    DATSDKManager.onConnectionStateChange(cb);
    await flush();
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ state: 'CONNECTED' }));
  });

  test('onConnectionStateChange() receives live native events', async () => {
    const cb = jest.fn();
    DATSDKManager.onConnectionStateChange(cb);
    await flush();
    cb.mockClear();
    emit('onConnectionStateChange', { state: 'DISCONNECTED', timestamp: 2 });
    expect(cb).toHaveBeenCalledWith({ state: 'DISCONNECTED', timestamp: 2 });
  });

  test('native onLog events are copied into DiagnosticsLog', async () => {
    await DATSDKManager.initialize();
    emit('onLog', { time: 12345, level: 'info', source: 'glasses', message: 'Glasses camera is live' });
    const last = DiagnosticsLog.entries().slice(-1)[0];
    expect(last.message).toBe('Glasses camera is live');
    expect(last.source).toBe('glasses');
  });

  test('getNativeLogs() returns entries logged during app launch', async () => {
    const logs = await DATSDKManager.getNativeLogs();
    expect(logs[0].message).toBe('Meta glasses SDK configured');
  });

  test('initialize() rejects with a helpful message when the native module is missing', async () => {
    const saved = NativeModules.DATSDKNativeModule;
    delete NativeModules.DATSDKNativeModule;
    try {
      await expect(DATSDKManager.initialize()).rejects.toThrow('USE_MOCK_DEVICE=true');
    } finally {
      NativeModules.DATSDKNativeModule = saved;
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Pipeline — real-device mode
// ─────────────────────────────────────────────────────────────────────────────

describe('Pipeline — real device (native modules stubbed, Claude mocked)', () => {
  test('start() initializes the SDK and starts the camera stream', async () => {
    await NeuroBridgePipeline.start();
    expect(DATSDKNativeModule.initialize).toHaveBeenCalled();
    expect(DATSDKNativeModule.startVideoStream).toHaveBeenCalled();
    expect(NeuroBridgePipeline.isRunning).toBe(true);
  });

  test('proactive run uses the real glasses frame and skips the microphone', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ proactive: true });
    expect(result.frame.isMock).toBe(false);
    expect(result.transcription).toBeNull();
    expect(BluetoothAudioNativeModule.startRecording).not.toHaveBeenCalled();
    expect(typeof result.advice).toBe('string');
  });

  test('question run records via the native recorder and sends the file to Whisper', async () => {
    await NeuroBridgePipeline.start();
    const result = await NeuroBridgePipeline.run({ recordingDuration: 10 });
    expect(BluetoothAudioNativeModule.startRecording).toHaveBeenCalledTimes(1);
    expect(BluetoothAudioNativeModule.stopRecording).toHaveBeenCalledTimes(1);
    expect(axios.post).toHaveBeenCalledTimes(1);
    expect(result.transcription).toBe('What is in front of me?');
  });

  test('a real frame becomes an image block for Claude (not the mock text description)', () => {
    const request = PromptBuilder.build({ frame: mockFrame, transcription: 'What is ahead?' });
    const content = request.messages[0].content;
    expect(content.some(block => block.type === 'image')).toBe(true);
    expect(content.some(block => block.type === 'text' && block.text.startsWith('[Scene:'))).toBe(false);
  });

  test('pipeline timings are written to DiagnosticsLog', async () => {
    await NeuroBridgePipeline.start();
    await NeuroBridgePipeline.run({ proactive: true });
    const messages = DiagnosticsLog.entries().map(e => e.message);
    expect(messages.some(m => m.startsWith('Claude answered in'))).toBe(true);
    expect(messages.some(m => m.startsWith('Speech took'))).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// TTSService — native speech
// ─────────────────────────────────────────────────────────────────────────────

describe('TTSService — native iOS speech (stubbed)', () => {
  test('speaks the advice with the urgency rate and prefix', async () => {
    await TTSService.speak({ advice: 'The path is blocked.', urgency: 'high', followup: '' });
    expect(TTSNativeModule.speak).toHaveBeenCalledTimes(1);
    expect(TTSNativeModule.speak).toHaveBeenCalledWith({
      text: 'Important: The path is blocked.',
      rate: 1.3,
      urgency: 'high',
    });
  });

  test('also speaks the follow-up, calmly, after the advice', async () => {
    const result = await TTSService.speak({
      advice: 'The person looks confused.',
      urgency: 'medium',
      followup: 'Want to offer help?',
    });
    expect(TTSNativeModule.speak).toHaveBeenCalledTimes(2);
    expect(TTSNativeModule.speak.mock.calls[1][0]).toEqual({ text: 'Want to offer help?', rate: 1.0, urgency: 'low' });
    expect(result.followupSpoken).toBe(true);
    expect(result.followupText).toBe('Want to offer help?');
    expect(result.spokenText).toBe('The person looks confused.');
  });

  test('returns the standard ttsResult shape', async () => {
    const result = await TTSService.speak({ advice: 'All clear.', urgency: 'low', followup: '' });
    expect(result).toEqual(expect.objectContaining({
      spokenText: 'All clear.',
      urgency: 'low',
      rate: 1.0,
      followupSpoken: false,
    }));
    expect(typeof result.durationMs).toBe('number');
    expect(result).not.toHaveProperty('followupText');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Whisper — native recording paths
// ─────────────────────────────────────────────────────────────────────────────

describe('WhisperSTTService — files from the native recorder', () => {
  test('absolute iOS paths become file:// URIs', () => {
    expect(audioFilePart('/var/mobile/tmp/q.m4a')).toEqual({
      uri: 'file:///var/mobile/tmp/q.m4a',
      type: 'audio/m4a',
      name: 'audio.m4a',
    });
  });

  test('existing file:// URIs are left alone', () => {
    expect(audioFilePart('file:///tmp/q.m4a').uri).toBe('file:///tmp/q.m4a');
  });

  test('.wav files are labelled as WAV', () => {
    expect(audioFilePart('/tmp/q.wav')).toEqual(expect.objectContaining({ type: 'audio/wav', name: 'audio.wav' }));
  });

  test('transcribe() posts the file to Whisper and returns the text', async () => {
    const text = await WhisperSTTService.transcribe('/tmp/q.m4a');
    expect(text).toBe('What is in front of me?');
    expect(axios.post.mock.calls[0][0]).toContain('/audio/transcriptions');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DiagnosticsLog
// ─────────────────────────────────────────────────────────────────────────────

describe('DiagnosticsLog', () => {
  test('keeps only the newest 300 entries', () => {
    const log = new DiagnosticsLogClass();
    for (let i = 0; i < 350; i++) log.add(`entry ${i}`);
    expect(log.entries()).toHaveLength(300);
    expect(log.entries()[0].message).toBe('entry 50');
  });

  test('ignores an exact duplicate of a recent native entry', () => {
    const log = new DiagnosticsLogClass();
    const entry = { time: 5, level: 'info', source: 'glasses', message: 'Camera stream: streaming' };
    log.addEntry(entry);
    log.addEntry(entry);
    expect(log.entries()).toHaveLength(1);
  });

  test('notifies subscribers and stops after unsubscribe', () => {
    const log = new DiagnosticsLogClass();
    const listener = jest.fn();
    const unsubscribe = log.subscribe(listener);
    log.add('one');
    unsubscribe();
    log.add('two');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  test('toText() produces one readable line per entry', () => {
    const log = new DiagnosticsLogClass();
    log.add('Glasses camera is live', { source: 'glasses' });
    log.add('Timed out', { level: 'error', source: 'glasses' });
    const lines = log.toText().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^\d\d:\d\d:\d\d\.\d{3} \[glasses\] INFO Glasses camera is live$/);
    expect(lines[1]).toContain('ERROR Timed out');
  });
});
