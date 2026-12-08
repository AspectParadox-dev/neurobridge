/**
 * RouterAgent
 *
 * Classifies incoming input as 'scene' or 'social' mode.
 *
 * Mock mode (USE_MOCK_LLM=true):
 *   Uses keyword heuristics on the transcription — no network call.
 *   Social keywords in the question → 'social'
 *   No transcription or no social keywords → 'scene'
 *
 * Real mode (USE_MOCK_LLM=false):
 *   Makes a lightweight Claude call (max_tokens: 60) to classify the situation.
 *   Falls back to 'scene' if the classification call fails.
 *
 * Output: { mode: 'scene' | 'social', reason: string }
 */

import axios from 'axios';
import { ANTHROPIC_API_KEY, USE_MOCK_LLM, LLM_MODEL } from '../config';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const TIMEOUT_MS = 10_000;

const ROUTER_SYSTEM_PROMPT = `You are a routing classifier for a neurodivergent assistive app.
Classify the situation based on the user's question.
Return valid JSON only — no prose, no markdown.

Modes:
- "social": the user is observing or interacting with a person — facial expressions, emotions, social cues, or conversations are relevant
- "scene": the user needs help understanding their general environment — navigation, hazards, objects, or surroundings

Output schema:
{ "mode": "scene" | "social", "reason": "one short phrase" }`;

const SOCIAL_KEYWORDS = /\b(person|people|someone|face|expression|feel|feeling|upset|nervous|friendly|emotion|mood|awkward|conversation|talking|body language|eye contact|smile|angry|sad|confus\w*|anxious|emotional|looks)\b/i;

class RouterAgent {
  /**
   * Classifies the situation and returns the appropriate pipeline mode.
   *
   * @param {object}       input
   * @param {object}       input.frame          - Camera frame from DATSDKManager
   * @param {string|null}  [input.transcription] - User's spoken question (null in proactive mode)
   * @returns {Promise<{ mode: 'scene' | 'social', reason: string }>}
   */
  async classify({ frame, transcription } = {}) {
    if (USE_MOCK_LLM) {
      return this._mockClassify(transcription);
    }
    // Pass the frame through so _realClassify can include the image when
    // there's no transcription (proactive mode) — without the frame, Claude
    // has no way to tell if a person is visible and always defaults to 'scene'.
    return this._realClassify(transcription, frame);
  }

  // ─── Mock ─────────────────────────────────────────────────────────────────

  async _mockClassify(transcription) {
    await this._delay(80);
    const isSocial = !!transcription && SOCIAL_KEYWORDS.test(transcription);
    const mode = isSocial ? 'social' : 'scene';
    const reason = isSocial
      ? 'Transcription contains social context.'
      : 'No social keywords — treating as general scene.';
    console.log(`[RouterAgent Mock] → ${mode}`);
    return { mode, reason };
  }

  // ─── Real API ─────────────────────────────────────────────────────────────

  async _realClassify(transcription, frame) {
    if (!ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY is not set.');
    }

    // Build the message content array.
    // In proactive mode (no transcription) include the frame image so Claude can
    // actually see whether a person is present — without it, the router has no
    // visual context and will always default to 'scene'.
    const content = [];

    if (!transcription?.trim() && frame?.base64) {
      // Proactive mode: attach the camera frame as the primary input.
      // Mock frames (isMock=true) use a text description instead since the
      // synthetic 1×1 JPEG is rejected by the vision API.
      if (frame.isMock) {
        content.push({ type: 'text', text: '[Scene: indoor environment with a person visible nearby. Mock camera.]' });
      } else {
        content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: frame.base64 } });
      }
      content.push({ type: 'text', text: 'No user question — proactive mode. Classify the scene.' });
    } else {
      // Q&A mode: the spoken question is enough context for routing.
      content.push({ type: 'text', text: `User question: "${transcription?.trim() || 'none'}"` });
    }

    const requestBody = {
      model: LLM_MODEL,
      max_tokens: 60,
      system: ROUTER_SYSTEM_PROMPT,
      messages: [{ role: 'user', content }],
    };

    try {
      const response = await axios.post(ANTHROPIC_URL, requestBody, {
        headers: {
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': ANTHROPIC_VERSION,
          'content-type': 'application/json',
        },
        timeout: TIMEOUT_MS,
      });

      const text = response.data?.content?.[0]?.text || '{}';
      const parsed = JSON.parse(text.replace(/```json|```/g, '').trim());
      const mode = parsed.mode === 'social' ? 'social' : 'scene';
      const reason = parsed.reason || 'classified by router';
      console.log(`[RouterAgent] → ${mode} (${reason})`);
      return { mode, reason };

    } catch (err) {
      console.warn(`[RouterAgent] Classification failed, defaulting to scene: ${err.message}`);
      return { mode: 'scene', reason: 'fallback — classification error' };
    }
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new RouterAgent();
