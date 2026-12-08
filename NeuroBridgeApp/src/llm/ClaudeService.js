/**
 * ClaudeService
 *
 * Sends a multimodal request to the Anthropic Messages API and returns a
 * parsed NeuroBridge advice object.
 *
 * Mock mode (USE_MOCK_LLM=true):
 *   Returns a realistic mock response without making any network call.
 *   Simulates a 600 ms API round-trip. Scene mode and social mode each have
 *   their own mock response set.
 *
 * Real mode (USE_MOCK_LLM=false):
 *   POSTs to https://api.anthropic.com/v1/messages using ANTHROPIC_API_KEY.
 *   Retries up to MAX_RETRIES times on transient errors (429, 5xx, network failures).
 *   Overloaded errors (529) are retried with exponential backoff.
 *
 * Output shape (always):
 *   { advice: string, urgency: 'low'|'medium'|'high', followup: string }
 */

import axios from 'axios';
import { ANTHROPIC_API_KEY, USE_MOCK_LLM } from '../config';
import PromptBuilder from './PromptBuilder';
import ResponseParser from './ResponseParser';
import DiagnosticsLog from '../utils/DiagnosticsLog';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const TIMEOUT_MS = 20_000;
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 1_000;

// Scene mode mocks — general environment awareness
const MOCK_SCENE_RESPONSES = [
  {
    advice: "The area ahead is clear. Move forward safely.",
    urgency: 'low',
    followup: 'What else do you want me to check?',
  },
  {
    advice: "The space is busy but manageable.",
    urgency: 'medium',
    followup: 'Do you want me to find a quieter route?',
  },
  {
    advice: "There is a sign directly ahead.",
    urgency: 'low',
    followup: 'Should I read the sign?',
  },
  {
    advice: "The path ahead is blocked.",
    urgency: 'high',
    followup: 'Do you want directions to go around?',
  },
];

// Social mode mocks — facial expression reading (5 scenarios covering low/medium/high urgency)
const MOCK_EXPRESSION_RESPONSES = [
  {
    // Friendly, open — no action needed
    advice: "The person looks relaxed and friendly.",
    urgency: 'low',
    followup: 'Would you like help starting the conversation?',
  },
  {
    // Confused — may need a gentle check-in
    advice: "The person looks a little confused.",
    urgency: 'medium',
    followup: 'Do you want me to suggest what to say?',
  },
  {
    // Frustrated or tense — give space
    advice: "The person appears tense. Give them some space.",
    urgency: 'medium',
    followup: 'Should I help you check in with them?',
  },
  {
    // Sad or withdrawn — soft approach
    advice: "The person seems sad and withdrawn.",
    urgency: 'low',
    followup: 'Would you like me to suggest something kind to say?',
  },
  {
    // Visibly stressed or overwhelmed — act now
    advice: "The person looks quite stressed and overwhelmed.",
    urgency: 'high',
    followup: 'Should I help you check if they are okay?',
  },
];

let _sceneMockIndex = 0;
let _expressionMockIndex = 0;

class ClaudeService {
  /**
   * Sends a Phase 1 output to Claude and returns parsed advice.
   *
   * @param {object} phase1Output
   * @param {object} phase1Output.frame          - Frame from DATSDKManager.captureFrame()
   * @param {string} phase1Output.transcription  - Transcribed user question
   * @param {string} [phase1Output.mode]         - 'scene' (default) or 'social'
   * @returns {Promise<{ advice: string, urgency: string, followup: string }>}
   */
  async query({ frame, transcription, mode = 'scene' } = {}) {
    if (USE_MOCK_LLM) {
      return mode === 'social'
        ? this._mockExpressionQuery()
        : this._mockSceneQuery();
    }

    if (!ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY is not set. Add it to your .env file.');
    }

    const requestBody = PromptBuilder.build({ frame, transcription, mode });
    return this._queryWithRetry(requestBody, MAX_RETRIES);
  }

  // ─── Mock ────────────────────────────────────────────────────────────────────

  async _mockSceneQuery() {
    await this._delay(600);
    const response = MOCK_SCENE_RESPONSES[_sceneMockIndex % MOCK_SCENE_RESPONSES.length];
    _sceneMockIndex += 1;
    console.log('[Claude Mock — Scene] Response:', response);
    return response;
  }

  async _mockExpressionQuery() {
    await this._delay(600);
    const response = MOCK_EXPRESSION_RESPONSES[_expressionMockIndex % MOCK_EXPRESSION_RESPONSES.length];
    _expressionMockIndex += 1;
    console.log('[Claude Mock — Social] Response:', response);
    return response;
  }

  // ─── Real API ─────────────────────────────────────────────────────────────────

  async _queryWithRetry(requestBody, retriesLeft) {
    try {
      const response = await axios.post(ANTHROPIC_URL, requestBody, {
        headers: {
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': ANTHROPIC_VERSION,
          'content-type': 'application/json',
        },
        timeout: TIMEOUT_MS,
      });

      console.log('[Claude] Response received.');
      return ResponseParser.parse(response.data);

    } catch (error) {
      const status = error.response?.status;
      const isRetryable = !status || status === 429 || status >= 500; // network, rate limit or 5xx
      const isOverloaded = status === 429 || status === 529;

      if (isRetryable && retriesLeft > 0) {
        const attempt = MAX_RETRIES - retriesLeft + 1;
        const backoff = BASE_BACKOFF_MS * (isOverloaded ? attempt * 2 : attempt);
        console.warn(`[Claude] Retryable error (${status ?? 'network'}) — retry ${attempt}/${MAX_RETRIES} in ${backoff}ms`);
        await this._delay(backoff);
        return this._queryWithRetry(requestBody, retriesLeft - 1);
      }

      // Non-retryable or retries exhausted — return fallback so TTS always has something
      // The spoken fallback hides the cause, so it has to be visible in the Diagnostics panel.
      const detail = error.response?.data?.error?.message || error.message;
      console.error(`[Claude] Request failed after retries: ${detail}`);
      DiagnosticsLog.add(`Claude request failed (${status ?? 'network'}): ${detail}`, { level: 'error', source: 'claude' });
      return ResponseParser.parse(null); // triggers fallback in parser
    }
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new ClaudeService();
