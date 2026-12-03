/**
 * DATSDKManager
 *
 * Unified wrapper for the Meta DAT SDK.
 * In mock mode (USE_MOCK_DEVICE=true): delegates to MockDeviceKit — no hardware needed.
 * In real mode: delegates to DATSDKNativeModule, the native bridge to the DAT SDK.
 *
 * The native module (DATSDKNativeModule) must be implemented separately for iOS and Android
 * once the DAT SDK is available for your platform. This JS layer stays the same either way.
 */

import { NativeModules, NativeEventEmitter } from 'react-native';
import MockDeviceKit from './MockDeviceKit';
import { USE_MOCK_DEVICE } from '../config';

class DATSDKManager {
  constructor() {
    this._initialized = false;
    this._eventEmitter = null;
    // Callbacks registered before initialize() (e.g. from usePipeline's mount effect)
    // are queued here and registered against _eventEmitter once it is set up.
    this._pendingStateCallbacks = [];
  }

  /**
   * Initializes the SDK.
   * Mock mode: pairs the MDK device.
   * Real mode: calls DATSDKNativeModule.initialize().
   */
  async initialize() {
    if (USE_MOCK_DEVICE) {
      await MockDeviceKit.pairRaybanMeta();
      this._initialized = true;
      return;
    }

    const { DATSDKNativeModule } = NativeModules;
    if (!DATSDKNativeModule) {
      throw new Error(
        'DATSDKNativeModule not found.\n' +
        'Implement the native module for iOS (Swift) and Android (Kotlin) ' +
        'once the DAT SDK is available for your platform.\n' +
        'Set USE_MOCK_DEVICE=true in .env to develop without hardware.',
      );
    }

    await DATSDKNativeModule.initialize();
    this._eventEmitter = new NativeEventEmitter(DATSDKNativeModule);
    this._initialized = true;

    // Register any callbacks that arrived before the emitter was ready.
    for (const cb of this._pendingStateCallbacks) {
      this._eventEmitter.addListener('onConnectionStateChange', cb);
    }
    this._pendingStateCallbacks = [];
  }

  /**
   * Starts streaming video from the glasses camera.
   */
  async startVideoStream() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.startVideoStream();
    return NativeModules.DATSDKNativeModule.startVideoStream();
  }

  /**
   * Captures a single frame from the active video stream.
   * @returns {Promise<{ base64: string, timestamp: number, frameIndex: number, isMock: boolean }>}
   */
  async captureFrame() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.captureFrame();
    // Real SDK returns base64-encoded JPEG extracted from H.265 stream
    return NativeModules.DATSDKNativeModule.captureFrame();
  }

  /**
   * Stops the video stream.
   */
  async stopVideoStream() {
    this._assertInitialized();
    if (USE_MOCK_DEVICE) return MockDeviceKit.stopVideoStream();
    return NativeModules.DATSDKNativeModule.stopVideoStream();
  }

  /**
   * Registers a callback for Bluetooth connection state changes.
   * Callback receives: { state: string, timestamp: number }
   */
  onConnectionStateChange(callback) {
    if (USE_MOCK_DEVICE) {
      MockDeviceKit.onConnectionStateChange(callback);
      return;
    }
    if (this._eventEmitter) {
      // Emitter already ready — register immediately.
      this._eventEmitter.addListener('onConnectionStateChange', callback);
    } else {
      // initialize() hasn't been called yet (e.g. called from usePipeline's mount effect
      // before the user taps Connect). Queue the callback; it will be registered once
      // initialize() sets up _eventEmitter so auto-connect on glasses power-on works.
      this._pendingStateCallbacks.push(callback);
    }
  }

  _assertInitialized() {
    if (!this._initialized) {
      throw new Error('DATSDKManager not initialized. Call initialize() first.');
    }
  }
}

export default new DATSDKManager();
