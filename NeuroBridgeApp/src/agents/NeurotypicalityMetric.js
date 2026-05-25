/**
 * NeurotypicalityMetric
 *
 * Scores how neurotypically appropriate the generated advice is.
 *
 * A score of 80–100 means the response is calm and socially appropriate.
 * A score below 60 sets flagged=true, indicating the response may be
 * too blunt, alarming, or awkward for the user's situation.
 *
 * Mock mode (USE_MOCK_LLM=true):
 *   Returns deterministic scores based on urgency — no network call.
 *   low/medium urgency → score 85 (calm and appropriate)
 *   high urgency       → score 72 (appropriate but assertive — noted)
 *
 * Real mode (USE_MOCK_LLM=false):
 *   Makes a lightweight Claude call (max_tokens: 80) to evaluate the response.
 *   Falls back to score 80 if the evaluation call fails.
 *
 * Output: { score: number (0–100), reason: string, flagged: boolean }
 */

import axios from 'axios';
import { ANTHROPIC_API_KEY, USE_MOCK_LLM, LLM_MODEL } from '../config';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const TIMEOUT_MS = 10_000;

const METRIC_SYSTEM_PROMPT = `You are a quality reviewer for a neurodivergent assistive AI.
Score the advice on how calm, appropriate, and socially suitable it is for the context.

Scale:
- 80-100: Calm, appropriate, and socially sound
- 60-79: Mostly fine, minor concern
- 40-59: Possibly too blunt or awkward
- 0-39: Likely alarming or inappropriate

Return valid JSON only — no prose, no markdown:
{ "score": number, "reason": "one sentence", "flagged": boolean }
Set flagged=true when score < 60.`;

class NeurotypicalityMetric {
  /**
   * Scores the neurotypical appropriateness of the given advice.
   *
   * @param {object} input
   * @param {string} input.advice      - The advice text to evaluate
   * @param {string} input.urgency     - 'low' | 'medium' | 'high'
   * @param {string} [input.context]   - Optional user question or scene context
   * @returns {Promise<{ score: number, reason: string, flagged: boolean }>}
   */
  async score({ advice, urgency, context } = {}) {
    if (USE_MOCK_LLM) {
      return this._mockScore(urgency);
    }
    return this._realScore({ advice, urgency, context });
  }

  // ─── Mock ─────────────────────────────────────────────────────────────────

  async _mockScore(urgency) {
    await this._delay(80);
    if (urgency === 'high') {
      console.log('[NeurotypicalityMetric Mock] Score: 72 (high urgency — assertive but appropriate)');
      return { score: 72, reason: 'High urgency response is assertive but remains appropriate.', flagged: false };
    }
    console.log('[NeurotypicalityMetric Mock] Score: 85 (calm and appropriate)');
    return { score: 85, reason: 'Response is calm, clear, and socially appropriate.', flagged: false };
  }

  // ─── Real API ─────────────────────────────────────────────────────────────

  async _realScore({ advice, urgency, context }) {
    if (!ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY is not set.');
    }

    const contextLine = context?.trim() ? `Context: ${context.trim()}\n` : '';
    const userContent = `${contextLine}Advice: "${advice}"\nUrgency level: ${urgency}`;

    const requestBody = {
      model: LLM_MODEL,
      max_tokens: 80,
      system: METRIC_SYSTEM_PROMPT,
      messages: [{ role: 'user', content: userContent }],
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
      const score = typeof parsed.score === 'number' ? Math.min(100, Math.max(0, parsed.score)) : 80;
      const reason = parsed.reason || 'evaluated';
      const flagged = score < 60;
      console.log(`[NeurotypicalityMetric] Score: ${score} — ${reason}`);
      return { score, reason, flagged };

    } catch (err) {
      console.warn(`[NeurotypicalityMetric] Evaluation failed, returning default: ${err.message}`);
      return { score: 80, reason: 'evaluation unavailable', flagged: false };
    }
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new NeurotypicalityMetric();
