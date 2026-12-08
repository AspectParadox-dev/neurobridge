/**
 * TTSService — Phase 3 Text-to-Speech with Urgency Routing
 *
 * Converts Claude's advice object into spoken audio routed to the
 * glasses speaker. Urgency level controls rate and prefix:
 *
 *   low    → rate 1.0,  no prefix
 *   medium → rate 1.15, no prefix
 *   high   → rate 1.3,  "Important: " prepended
 *
 * speak() never throws — returns a safe fallback on any error.
 *
 * USE_REAL_TTS=false (default): simulates timing, no audio output.
 * USE_REAL_TTS=true, Node/Jest env: speaks via Windows PowerShell TTS.
 * USE_REAL_TTS=true, React Native + native module: AVSpeechSynthesizer / Android TextToSpeech.
 */

import { NativeModules } from 'react-native';
import { USE_REAL_TTS } from '../config';

const URGENCY_RATE = {
  low: 1.0,
  medium: 1.15,
  high: 1.3,
};

const URGENCY_PREFIX = {
  low: '',
  medium: '',
  high: 'Important: ',
};

// If iOS never reports the end of a sentence (a phone call can do this), stop waiting for it.
const SPEECH_TIMEOUT_BASE_MS = 10_000;
const SPEECH_TIMEOUT_PER_CHAR_MS = 150;

class TTSService {
  /**
   * Speaks the advice aloud with urgency-aware rate and prefix.
   *
   * @param {object} params
   * @param {string} params.advice   - The text to speak
   * @param {string} params.urgency  - 'low' | 'medium' | 'high'
   * @param {string} params.followup - Optional follow-up prompt (may be empty)
   *
   * @returns {Promise<{
   *   spokenText:     string,
   *   urgency:        string,
   *   rate:           number,
   *   durationMs:     number,
   *   followupSpoken: boolean,
   *   followupText?:  string
   * }>}
   */
  async speak({ advice, urgency, followup } = {}) {
    try {
      const safeAdvice = (typeof advice === 'string' ? advice : '').trim();
      const safeUrgency = URGENCY_RATE.hasOwnProperty(urgency) ? urgency : 'low';
      const safeFollowup = (typeof followup === 'string' ? followup : '').trim();

      const rate = URGENCY_RATE[safeUrgency];
      const prefix = URGENCY_PREFIX[safeUrgency];
      const spokenText = `${prefix}${safeAdvice}`;

      if (!USE_REAL_TTS) {
        return this._mockSpeak({ spokenText, urgency: safeUrgency, rate, followup: safeFollowup });
      }

      return await this._realSpeak({ spokenText, urgency: safeUrgency, rate, followup: safeFollowup });
    } catch (err) {
      console.error(`[TTSService] speak() failed: ${err.message}`);
      return {
        spokenText: typeof advice === 'string' ? advice : '',
        urgency: typeof urgency === 'string' ? urgency : 'low',
        rate: 1.0,
        durationMs: 0,
        followupSpoken: false,
      };
    }
  }

  _mockSpeak({ spokenText, urgency, rate, followup }) {
    // durationMs simulates realistic speaking time without blocking tests.
    // Formula: ~60 ms per character at rate 1.0, shorter at higher rates.
    const durationMs = Math.round(spokenText.length * 60 / rate);
    const followupSpoken = followup.length > 0;

    console.log(`[TTS Mock] Speaking (urgency=${urgency}, rate=${rate}): "${spokenText}"`);
    if (followupSpoken) {
      console.log(`[TTS Mock] Followup: "${followup}"`);
    }

    const result = { spokenText, urgency, rate, durationMs, followupSpoken };
    if (followupSpoken) result.followupText = followup;
    return result;
  }

  async _realSpeak({ spokenText, urgency, rate, followup }) {
    const { TTSNativeModule } = NativeModules;

    if (!TTSNativeModule) {
      // No native module — we're in a Node/Jest environment. Use Windows TTS.
      return this._windowsSpeak({ spokenText, urgency, rate, followup });
    }

    // React Native on real device — delegate to native module.
    // Each call resolves when that sentence has finished playing.
    const t0 = Date.now();
    await this._nativeSpeak(TTSNativeModule, { text: spokenText, rate, urgency });
    const followupSpoken = followup.length > 0;
    if (followupSpoken) {
      // The suggested next question is spoken calmly regardless of the advice's urgency.
      await this._nativeSpeak(TTSNativeModule, { text: followup, rate: URGENCY_RATE.low, urgency: 'low' });
    }

    const output = { spokenText, urgency, rate, durationMs: Date.now() - t0, followupSpoken };
    if (followupSpoken) output.followupText = followup;
    return output;
  }

  async _nativeSpeak(nativeModule, sentence) {
    const limit = SPEECH_TIMEOUT_BASE_MS + sentence.text.length * SPEECH_TIMEOUT_PER_CHAR_MS;
    let timer;
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`no end-of-speech signal after ${limit} ms`)), limit);
    });
    try {
      await Promise.race([nativeModule.speak(sentence), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  _windowsSpeak({ spokenText, urgency, rate, followup }) {
    // module.require, not require: Metro resolves every plain require() when it builds the
    // iPhone bundle, and child_process doesn't exist there.
    const { spawnSync } = module.require('child_process');

    // Map app rate (1.0 / 1.15 / 1.3) to Windows TTS rate (-10 to 10, 0=normal)
    const windowsRate = rate <= 1.0 ? 0 : rate <= 1.15 ? 2 : 4;
    const t0 = Date.now();

    const speak = (text) => {
      // Base64-encode to avoid quote escaping issues with arbitrary text
      const b64 = global.Buffer.from(text, 'utf-8').toString('base64');
      const psCmd = [
        'Add-Type -AssemblyName System.Speech',
        '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
        `$s.Rate = ${windowsRate}`,
        `$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))`,
        '$s.Speak($t)',
      ].join('; ');
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psCmd], { stdio: 'inherit' });
    };

    speak(spokenText);
    const followupSpoken = (followup || '').length > 0;
    if (followupSpoken) speak(followup);

    const durationMs = Date.now() - t0;
    const result = { spokenText, urgency, rate, durationMs, followupSpoken };
    if (followupSpoken) result.followupText = followup;
    return result;
  }
}

export default new TTSService();
