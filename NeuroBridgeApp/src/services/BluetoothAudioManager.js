/**
 * BluetoothAudioManager
 *
 * Records audio from the Meta glasses microphone via Bluetooth.
 *
 * Real mode: delegates to BluetoothAudioNativeModule.
 *   iOS:     ios/NeuroBridgeApp/BluetoothAudioNativeModule.swift
 *   Android: not built yet (AudioRecord with VOICE_COMMUNICATION source over Bluetooth SCO)
 *
 * Mock mode: simulates a recording session without real audio.
 * The returned path can point to a bundled test audio file for Whisper integration tests.
 */

import { NativeModules, Platform } from 'react-native';
import DiagnosticsLog from '../utils/DiagnosticsLog';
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

    this._isRecording = false;
    const path = this._currentPath;

    if (USE_MOCK_DEVICE) {
      console.log(`[Audio Mock] Recording stopped → ${path}`);
      return path;
    }

    const { BluetoothAudioNativeModule } = NativeModules;
    await BluetoothAudioNativeModule.stopRecording();
    console.log(`[Audio] Recording stopped → ${path}`);
    return path;
  }

  /**
   * Deletes a finished recording. The user's voice is never kept after transcription.
   */
  async deleteRecording(path) {
    if (USE_MOCK_DEVICE || !path) return;
    try {
      await NativeModules.BluetoothAudioNativeModule.deleteRecording(path);
    } catch (err) {
      DiagnosticsLog.add(`Couldn't delete the recording: ${err.message}`, { level: 'warn', source: 'pipeline' });
    }
  }

  /**
   * Turns the microphone off and throws the audio away. Safe to call at any time.
   */
  async discardRecording() {
    if (!this._isRecording) return;
    const path = this._currentPath;
    try {
      await this.stopRecording();
    } catch (err) {
      DiagnosticsLog.add(`Couldn't stop the microphone: ${err.message}`, { level: 'error', source: 'pipeline' });
    }
    await this.deleteRecording(path);
  }

  get isRecording() {
    return this._isRecording;
  }
}

export default new BluetoothAudioManager();
