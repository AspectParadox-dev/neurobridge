/**
 * Resilience.test.js — what happens when something goes wrong on the real glasses
 *
 * Examples: the photo fails while the microphone is on, the user taps Disconnect while
 * Claude is thinking, iOS never says a sentence has finished, Claude replies "High"
 * instead of "high". Native modules are Jest fakes; no network.
 */

const mockListeners = [];

jest.mock('react-native', () => ({
  NativeModules: {
    DATSDKNativeModule: {
      initialize: jest.fn(() => Promise.resolve({})),
      startVideoStream: jest.fn(() => Promise.resolve({})),
      captureFrame: jest.fn(),
      stopVideoStream: jest.fn(() => Promise.resolve(null)),
      getStatus: jest.fn(() => Promise.resolve({ connectionState: 'DISCONNECTED' })),
      getLogs: jest.fn(() => Promise.resolve([])),
    },
    BluetoothAudioNativeModule: {
      startRecording: jest.fn(),
      stopRecording: jest.fn(() => Promise.resolve('/tmp/neurobridge_question_1.m4a')),
      deleteRecording: jest.fn(() => Promise.resolve(null)),
    },
    TTSNativeModule: { speak: jest.fn() },
  },
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: (event, cb) => {
      if (event === 'onConnectionStateChange') mockListeners.push(cb);
      return { remove: () => {} };
    },
  })),
  Platform: { OS: 'ios' },
}));

jest.mock('../config', () => ({
  USE_MOCK_DEVICE: false,
  USE_MOCK_LLM: false,
  USE_REAL_TTS: true,
  OPENAI_API_KEY: 'test-key',
  ANTHROPIC_API_KEY: 'test-key',
  LLM_MODEL: 'test-model',
  LATENCY_WARN_MS: 3000,
}));

jest.mock('axios', () => ({ post: jest.fn() }));

import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { NativeModules } from 'react-native';
import axios from 'axios';
import pipeline from '../pipeline/NeuroBridgePipeline';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import TTSService from '../services/TTSService';
import ClaudeService from '../llm/ClaudeService';
import ResponseParser from '../llm/ResponseParser';
import DiagnosticsLog from '../utils/DiagnosticsLog';
import usePipeline from '../hooks/usePipeline';

const { DATSDKNativeModule: glasses, BluetoothAudioNativeModule: mic, TTSNativeModule: tts } = NativeModules;
const PATH = '/tmp/neurobridge_question_1.m4a';
const claudeSays = text => ({ data: { content: [{ type: 'text', text }] } });
const ADVICE = '{"advice":"The path is clear.","urgency":"low","followup":""}';
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

function deferred() {
  const d = {};
  d.promise = new Promise((resolve, reject) => Object.assign(d, { resolve, reject }));
  return d;
}

beforeEach(async () => {
  jest.clearAllMocks();
  glasses.captureFrame.mockImplementation(() => Promise.resolve({ base64: 'abc', isMock: false }));
  mic.startRecording.mockImplementation(() => Promise.resolve(PATH));
  tts.speak.mockImplementation(() => Promise.resolve({}));
  axios.post.mockImplementation(url =>
    Promise.resolve(url.includes('transcriptions') ? { data: { text: 'What is ahead?' } } : claudeSays(ADVICE)));
  BluetoothAudioManager._isRecording = false;
  pipeline.isRunning = false;
});

describe('Microphone never stays on, recordings never stay on the phone', () => {
  beforeEach(() => pipeline.start());

  test('photo fails while the microphone is still starting: mic is turned off, audio deleted', async () => {
    glasses.captureFrame.mockImplementation(() => Promise.reject(new Error('camera paused')));
    mic.startRecording.mockImplementation(() => tick(20).then(() => PATH));
    await expect(pipeline.run({ recordingDuration: 5 })).rejects.toThrow('camera paused');
    expect(mic.stopRecording).toHaveBeenCalledTimes(1);
    expect(mic.deleteRecording).toHaveBeenCalledWith(PATH);
    expect(BluetoothAudioManager.isRecording).toBe(false);
  });

  test('recording is deleted after a normal question', async () => {
    await pipeline.run({ recordingDuration: 5 });
    expect(mic.deleteRecording).toHaveBeenCalledWith(PATH);
  });

  test('recording is deleted even when Whisper fails', async () => {
    axios.post.mockImplementation(() => Promise.reject(new Error('offline')));
    await expect(pipeline.run({ recordingDuration: 5 })).rejects.toThrow('offline');
    expect(mic.deleteRecording).toHaveBeenCalledWith(PATH);
  });

  test('disconnecting while listening turns the mic off at once and sends nothing', async () => {
    const run = pipeline.run({ recordingDuration: 60 });
    const outcome = expect(run).rejects.toThrow('disconnected');
    await tick(10);
    await pipeline.stop();
    expect(mic.stopRecording).toHaveBeenCalledTimes(1);
    expect(mic.deleteRecording).toHaveBeenCalledWith(PATH);
    await outcome;
    expect(axios.post).not.toHaveBeenCalled();
  });

  test('disconnecting while Claude is thinking means nothing is spoken', async () => {
    const reply = deferred();
    axios.post.mockImplementation(() => reply.promise);
    const outcome = expect(pipeline.run({ proactive: true })).rejects.toThrow('disconnected');
    await tick(5);
    await pipeline.stop();
    reply.resolve(claudeSays(ADVICE));
    await outcome;
    expect(tts.speak).not.toHaveBeenCalled();
  });
});

describe('Speech', () => {
  test('speak() does not throw when the native voice fails', async () => {
    tts.speak.mockImplementation(() => Promise.reject(new Error('audio busy')));
    const result = await TTSService.speak({ advice: 'Hello.', urgency: 'low' });
    expect(result.durationMs).toBe(0);
  });

  test('speak() gives up when iOS never reports the end of the sentence', async () => {
    jest.useFakeTimers();
    try {
      tts.speak.mockImplementation(() => new Promise(() => {}));
      const speaking = TTSService.speak({ advice: 'Hello.', urgency: 'low' });
      await jest.advanceTimersByTimeAsync(15000);
      expect((await speaking).followupSpoken).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Claude replies', () => {
  test('"High" is accepted as high, so an urgent warning is not lost', () => {
    const result = ResponseParser.parse(claudeSays('{"advice":"Stop.","urgency":"High","followup":""}').data);
    expect(result).toEqual({ advice: 'Stop.', urgency: 'high', followup: '' });
  });

  test('text around the JSON is ignored', () => {
    expect(ResponseParser.parse(claudeSays(`Here you go:\n${ADVICE}\nHope that helps!`).data).advice).toBe('The path is clear.');
  });

  test('the real API error reaches the Diagnostics panel', async () => {
    axios.post.mockImplementation(() => Promise.reject(Object.assign(new Error('Request failed'), {
      response: { status: 401, data: { error: { message: 'invalid x-api-key' } } },
    })));
    const result = await ClaudeService.query({ frame: { base64: 'abc' } });
    expect(result._fallback).toBe(true);
    expect(DiagnosticsLog.toText()).toContain('Claude request failed (401): invalid x-api-key');
  });
});

describe('App screen state (usePipeline)', () => {
  let hook;
  let renderer;
  function Probe() {
    hook = usePipeline();
    return null;
  }
  beforeEach(async () => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    await act(async () => { renderer = ReactTestRenderer.create(<Probe />); });
    await act(() => hook.connect());
  });
  afterEach(() => act(() => renderer.unmount()));

  test('a double tap starts only one cycle', async () => {
    await act(async () => { await Promise.all([hook.askProactive(), hook.askProactive()]); });
    expect(glasses.captureFrame).toHaveBeenCalledTimes(1);
    expect(hook.status).toBe('ready');
  });

  test('disconnecting mid-cycle leaves the screen on Disconnected, not Connected', async () => {
    const reply = deferred();
    axios.post.mockImplementation(() => reply.promise);
    let cycle;
    await act(async () => { cycle = hook.askProactive(); await tick(5); });
    await act(() => hook.disconnect());
    await act(async () => { reply.resolve(claudeSays(ADVICE)); await cycle; });
    expect(hook.status).toBe('idle');
    expect(hook.connected).toBe(false);
  });

  test('glasses folded and unfolded: the app reconnects by itself', async () => {
    await act(async () => { mockListeners.slice().forEach(cb => cb({ state: 'SESSION_STOPPED' })); await tick(); });
    expect(hook.status).toBe('idle');
    await act(async () => { mockListeners.slice().forEach(cb => cb({ state: 'CONNECTED' })); await tick(5); });
    expect(hook.status).toBe('ready');
  });
});
