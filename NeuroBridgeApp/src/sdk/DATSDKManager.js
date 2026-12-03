/**
 * DATSDKManager
 *
 * Unified wrapper for the Meta glasses SDK (Wearables Device Access Toolkit).
 * Mock mode (USE_MOCK_DEVICE=true): delegates to MockDeviceKit — no hardware needed.
 * Real mode: delegates to DATSDKNativeModule (ios/NeuroBridgeApp/DATSDKNativeModule.swift).
 *
 * Real-mode flow:
 *   initialize()       → starts the SDK; the first time, opens the Meta AI app so the user
 *                        approves NeuroBridge, and waits for them to come back
 *   startVideoStream() → device session + camera permission + camera stream
 *   captureFrame()     → { base64 JPEG, timestamp, frameIndex, isMock: false, width, height }
 *
 * Connection events: { state: 'CONNECTED' | 'DISCONNECTED' | 'SESSION_STOPPED', timestamp }.
 * CONNECTED means "approved in Meta AI and glasses available", so it's safe to auto-connect.
 */

import { NativeModules, NativeEventEmitter } from 'react-native';
import MockDeviceKit from './MockDeviceKit';
import DiagnosticsLog from '../utils/DiagnosticsLog';
import { USE_MOCK_DEVICE } from '../config';

class DATSDKManager {
  constructor() {
    this._initialized = false;
    this._eventEmitter = null;
    // Callbacks registered while the native module isn't available yet are queued here
    // and attached as soon as the event emitter can be created.
    this._pendingStateCallbacks = [];
    this._forwardingLogs = false;
  }

  _nativeModule() {
    return NativeModules.DATSDKNativeModule;
  }

  /**
   * Creates the native event emitter as early as possible, so glasses that power on
   * before the user taps Connect can still trigger auto-connect.
   */
  _ensureEmitter() {
    if (this._eventEmitter) return this._eventEmitter;
    const nativeModule = this._nativeModule();
    if (!nativeModule) return null;

    this._eventEmitter = new NativeEventEmitter(nativeModule);
    for (const cb of this._pendingStateCallbacks) {
      this._eventEmitter.addListener('onConnectionStateChange', cb);
    }
    this._pendingStateCallbacks = [];

    if (!this._forwardingLogs) {
      this._forwardingLogs = true;
      this._eventEmitter.addListener('onLog', entry => DiagnosticsLog.addEntry(entry));
    }
    return this._eventEmitter;
  }

  /**
   * Initializes the SDK.
   * Mock mode: pairs the MDK device.
   * Real mode: starts the SDK and completes the one-time Meta AI approval if needed.
   */
  async initialize() {
    if (USE_MOCK_DEVICE) {
      await MockDeviceKit.pairRaybanMeta();
      this._initialized = true;
      return { registered: true, mock: true };
    }

    const nativeModule = this._nativeModule();
    if (!nativeModule) {
      throw new Error(
        'DATSDKNativeModule not found — this build has no glasses support.\n' +
        'Set USE_MOCK_DEVICE=true in .env to develop without hardware.',
      );
    }

    this._ensureEmitter();
    DiagnosticsLog.add('Starting Meta glasses SDK…', { source: 'pipeline' });
    const status = await nativeModule.initialize();
    this._initialized = true;
    return status;
  }

  /**
   * Starts streaming video from the glasses camera.
   */
  async startVideoStream() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.startVideoStream();
    return this._nativeModule().startVideoStream();
  }

  /**
   * Captures a single frame from the active video stream.
   * @returns {Promise<{ base64: string, timestamp: number, frameIndex: number, isMock: boolean }>}
   */
  async captureFrame() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.captureFrame();
    return this._nativeModule().captureFrame();
  }

  /**
   * Stops the video stream and ends the glasses session.
   */
  async stopVideoStream() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.stopVideoStream();
    return this._nativeModule().stopVideoStream();
  }

  /**
   * Registers a callback for connection state changes.
   * Callback receives: { state: string, timestamp: number }
   * In real mode the callback is also called once with the current state, so glasses
   * that were already on when the app opened still trigger auto-connect.
   */
  onConnectionStateChange(callback) {
    if (USE_MOCK_DEVICE) {
      MockDeviceKit.onConnectionStateChange(callback);
      return;
    }
    const emitter = this._ensureEmitter();
    if (!emitter) {
      this._pendingStateCallbacks.push(callback);
      return;
    }
    emitter.addListener('onConnectionStateChange', callback);
    this.getStatus()
      .then(status => {
        if (status?.connectionState === 'CONNECTED') {
          callback({ state: 'CONNECTED', timestamp: Date.now() });
        }
      })
      .catch(() => {});
  }

  /**
   * Snapshot of the glasses connection, for the diagnostics panel.
   */
  async getStatus() {
    if (USE_MOCK_DEVICE) {
      return { mock: true, registered: true, connectionState: this._initialized ? 'CONNECTED' : 'DISCONNECTED' };
    }
    const nativeModule = this._nativeModule();
    if (!nativeModule) return { connectionState: 'DISCONNECTED', available: false };
    return nativeModule.getStatus();
  }

  /**
   * Native log entries recorded before JS started listening (e.g. during app launch).
   */
  async getNativeLogs() {
    if (USE_MOCK_DEVICE) return [];
    const nativeModule = this._nativeModule();
    if (!nativeModule) return [];
    return nativeModule.getLogs();
  }

  _assertInitialized() {
    if (!this._initialized) {
      throw new Error('DATSDKManager not initialized. Call initialize() first.');
    }
  }
}

export default new DATSDKManager();
