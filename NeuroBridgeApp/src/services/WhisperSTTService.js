/**
 * WhisperSTTService
 *
 * Transcribes audio using the OpenAI Whisper API.
 *
 * Why Whisper API over on-device STT:
 *  - Significantly better accuracy, especially for atypical speech patterns
 *    common among neurodivergent users.
 *  - Since the LLM call already requires internet, there's no meaningful
 *    privacy advantage to on-device STT at this stage.
 *  - Easy to swap for on-device (iOS SFSpeechRecognizer / Android SpeechRecognizer)
 *    in a future latency optimisation pass.
 *
 * Requires: OPENAI_API_KEY in .env
 */

import axios from 'axios';
import { OPENAI_API_KEY } from '../config';

const WHISPER_URL = 'https://api.openai.com/v1/audio/transcriptions';
const WHISPER_MODEL = 'whisper-1';
const TIMEOUT_MS = 15_000;

const AUDIO_TYPES = {
  m4a: 'audio/m4a',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
};

/**
 * Builds the React Native FormData file part for an absolute path or file:// URI.
 * Exported for tests.
 */
export function audioFilePart(audioFilePath) {
  const uri = audioFilePath.startsWith('file://') ? audioFilePath : `file://${audioFilePath}`;
  const ext = (audioFilePath.split('.').pop() || '').toLowerCase();
  const knownExt = AUDIO_TYPES[ext] ? ext : 'm4a';
  return { uri, type: AUDIO_TYPES[knownExt], name: `audio.${knownExt}` };
}

class WhisperSTTService {
  /**
   * Transcribes an audio file using the Whisper API.
   *
   * @param {string} audioFilePath - Absolute path to a supported audio file.
   *   Supported formats: m4a, mp3, wav, webm, mp4, mpeg, ogg, flac.
   *   Recommended: m4a (iOS default from AVAudioRecorder).
   * @returns {Promise<string>} The transcribed text.
   */
  async transcribe(audioFilePath) {
    if (!OPENAI_API_KEY) {
      throw new Error('OPENAI_API_KEY is not set. Add it to your .env file.');
    }

    const formData = new FormData();
    // React Native requires a file:// URI object in FormData on both iOS and Android.
    formData.append('file', audioFilePart(audioFilePath));
    formData.append('model', WHISPER_MODEL);
    formData.append('language', 'en');

    const response = await axios.post(WHISPER_URL, formData, {
      headers: {
        Authorization: `Bearer ${OPENAI_API_KEY}`,
        'Content-Type': 'multipart/form-data',
      },
      timeout: TIMEOUT_MS,
    }).catch(error => {
      if (error.response) {
        throw new Error(
          `Whisper API ${error.response.status}: ${JSON.stringify(error.response.data)}`,
        );
      }
      throw error;
    });

    const text = response.data?.text?.trim();
    if (!text) {
      throw new Error('Whisper returned an empty transcription.');
    }

    console.log(`[STT] Transcribed: "${text}"`);
    return text;
  }

  /**
   * Returns a mock transcription for MDK testing.
   * No audio file or API key needed.
   *
   * @param {string} text - The text to return as the "transcription".
   */
  async transcribeMock(text = 'What is happening around me right now?') {
    await this._delay(200); // simulate Whisper round-trip
    console.log(`[STT Mock] "${text}"`);
    return text;
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new WhisperSTTService();
