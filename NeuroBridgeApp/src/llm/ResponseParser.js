/**
 * ResponseParser
 *
 * Parses the raw Anthropic API response into a validated NeuroBridge advice object.
 *
 * Expected LLM output (text content block):
 *   { "advice": "...", "urgency": "low|medium|high", "followup": "..." }
 *
 * Defensive handling:
 *  - Strips markdown code fences if the LLM wraps JSON in ```json ... ```
 *  - Ignores any prose before or after the JSON object, and the case of "urgency"
 *  - Validates all required fields and urgency enum value
 *  - Falls back to a safe, calm advice object on any parse/validation failure
 *    (never surfaces a raw error to the user — the TTS must always have something to say)
 */

import DiagnosticsLog from '../utils/DiagnosticsLog';

const VALID_URGENCY = new Set(['low', 'medium', 'high']);

const FALLBACK_RESPONSE = {
  advice: "I wasn't able to process that. Please try again.",
  urgency: 'low',
  followup: 'Can you try asking me again?',
  _fallback: true,
};

class ResponseParser {
  /**
   * Parses a raw Anthropic Messages API response.
   *
   * @param {object} apiResponse - The full API response object
   * @returns {{ advice: string, urgency: string, followup: string, _fallback?: boolean }}
   */
  parse(apiResponse) {
    try {
      const raw = this._extractText(apiResponse);
      const json = this._parseJSON(raw);
      return this._validate(json);
    } catch (err) {
      console.warn(`[ResponseParser] Parse failed: ${err.message} — using fallback.`);
      if (apiResponse) {
        DiagnosticsLog.add(`Claude's reply couldn't be used: ${err.message}`, { level: 'error', source: 'claude' });
      }
      return FALLBACK_RESPONSE;
    }
  }

  // ─── Internals ──────────────────────────────────────────────────────────────

  _extractText(apiResponse) {
    // Anthropic response shape: { content: [{ type: 'text', text: '...' }, ...] }
    const block = apiResponse?.content?.find(b => b.type === 'text');
    if (!block?.text) throw new Error('No text content block in API response.');
    return block.text.trim();
  }

  _parseJSON(raw) {
    // Strip markdown code fences if present (e.g. ```json\n{...}\n```)
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    const object = cleaned.match(/\{[\s\S]*\}/);
    try {
      return JSON.parse(object ? object[0] : cleaned);
    } catch {
      throw new Error(`Response is not valid JSON: ${cleaned.slice(0, 100)}`);
    }
  }

  _validate(json) {
    if (typeof json.advice !== 'string' || !json.advice.trim()) {
      throw new Error('"advice" field is missing or empty.');
    }
    const urgency = String(json.urgency).trim().toLowerCase();
    if (!VALID_URGENCY.has(urgency)) {
      throw new Error(`"urgency" must be low|medium|high, got: ${json.urgency}`);
    }

    return {
      advice: json.advice.trim(),
      urgency,
      // followup is optional — default to empty string if missing
      followup: typeof json.followup === 'string' ? json.followup.trim() : '',
    };
  }
}

export default new ResponseParser();
