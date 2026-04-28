/**
 * BluetoothAudioManager
 *
 * Records audio from the Meta glasses microphone via Bluetooth.
 *
 * Real mode: delegates to BluetoothAudioNativeModule — a native module you
 * implement per platform:
 *   iOS:     AVAudioSession + AVAudioRecorder, routed to HFP/A2DP Bluetooth input
 *   Android: AudioRecord with VOICE_COMMUNICATION source over Bluetooth SCO
 *
 * Mock mode: simulates a recording session without real audio.
 * The returned path can point to a bundled test audio file for Whisper integration tests.
 *
 * Note: BluetoothAudioNativeModule is a Phase 1 stub interface. The native
 * implementation is required before testing on real hardware.
 */

import { NativeModules, Platform } from 'react-native';
import { USE_MOCK_DEVICE } from '../config';

// Default mock audio path — place a real m4a file here for STT integration tests.
// Must be a file that exists on the device/simulator.
const MOCK_AUDIO_PATHS = {
  ios: `${process.env.HOME || ''}/Documents/neurobridge_mock_audio.m4a`,
  android: '/data/data/com.neurobridge/files/neurobridge_mock_audio.m4a',
};

class BluetoothAudioManager {
  constructor() {
    this._isRecording = false;
    this._currentPath = null;
  }

  /**
   * Starts recording from the Bluetooth microphone.
   * @returns {Promise<string>} The file path where audio is being written.
   */
  async startRecording() {
    if (this._isRecording) {
      console.warn('[Audio] Already recording. Call stopRecording() first.');
      return this._currentPath;
    }

    if (USE_MOCK_DEVICE) {
      this._currentPath = MOCK_AUDIO_PATHS[Platform.OS] || MOCK_AUDIO_PATHS.ios;
      this._isRecording = true;
      console.log(`[Audio Mock] Recording started → ${this._currentPath}`);
      return this._currentPath;
    }

    const { BluetoothAudioNativeModule } = NativeModules;
    if (!BluetoothAudioNativeModule) {
      throw new Error(
        'BluetoothAudioNativeModule not found.\n' +
        'Implement this native module for iOS (AVAudioSession/AVAudioRecorder) ' +
        'and Android (AudioRecord over Bluetooth SCO).\n' +
        'Set USE_MOCK_DEVICE=true in .env to develop without hardware.',
      );
    }

    this._currentPath = await BluetoothAudioNativeModule.startRecording();
    this._isRecording = true;
    console.log(`[Audio] Recording started → ${this._currentPath}`);
    return this._currentPath;
  }

  /**
   * Stops the active recording.
   * @returns {Promise<string|null>} Path to the completed audio file, or null if not recording.
   */
  async stopRecording() {
    if (!this._isRecording) {
      console.warn('[Audio] Not recording — nothing to stop.');
      return null;
    }

    if (USE_MOCK_DEVICE) {
      this._isRecording = false;
      const path = this._currentPath;
      console.log(`[Audio Mock] Recording stopped → ${path}`);
      return path;
    }

    const { BluetoothAudioNativeModule } = NativeModules;
    await BluetoothAudioNativeModule.stopRecording();
    this._isRecording = false;
    const path = this._currentPath;
    console.log(`[Audio] Recording stopped → ${path}`);
    return path;
  }

  get isRecording() {
    return this._isRecording;
  }
}

export default new BluetoothAudioManager();
