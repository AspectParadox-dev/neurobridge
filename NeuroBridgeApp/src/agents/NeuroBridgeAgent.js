/**
 * NeuroBridgeAgent — Main Agentic Orchestrator
 *
 * Replaces manual mode selection with AI-driven routing and adds a
 * neurotypicality quality check after every response.
 *
 * Instead of calling pipeline.run({ mode: 'social', ... }), the caller
 * passes frame + transcription — the agent decides which mode fits.
 *
 * Step 1 — RouterAgent:           classify situation → 'scene' or 'social'
 * Step 2 — ClaudeService:         generate advice for the detected mode
 * Step 3 — NeurotypicalityMetric: score response appropriateness (0–100)
 * Step 4 — TTSService:            speak the advice
 *
 * Return shape (superset of standard pipeline output):
 *   { frame, transcription, mode, advice, urgency, followup, neurotypicality, ttsResult }
 *   neurotypicality: { score: 0–100, reason: string, flagged: boolean }
 */

import RouterAgent from './RouterAgent';
import NeurotypicalityMetric from './NeurotypicalityMetric';
import ClaudeService from '../llm/ClaudeService';
import TTSService from '../services/TTSService';
import { LATENCY_WARN_MS } from '../config';

class NeuroBridgeAgent {
  /**
   * Runs one full agentic cycle — routing + advice + quality check + TTS.
   *
   * @param {object}       input
   * @param {object}       input.frame          - Camera frame from DATSDKManager
   * @param {string|null}  input.transcription  - Transcribed question, or null if proactive
   * @returns {Promise<{
   *   frame: object,
   *   transcription: string|null,
   *   mode: 'scene'|'social',
   *   advice: string,
   *   urgency: 'low'|'medium'|'high',
   *   followup: string,
   *   neurotypicality: { score: number, reason: string, flagged: boolean },
   *   ttsResult: object
   * }>}
   */
  async run({ frame, transcription } = {}) {
    const t0 = Date.now();
    console.log('[Agent] Cycle started.');

    // Step 1: Route — decide which mode fits the situation
    const { mode, reason } = await RouterAgent.classify({ frame, transcription });
    console.log(`[Agent] Routed to ${mode} mode — ${reason}`);

    // Step 2: Generate advice for the detected mode
    const { advice, urgency, followup } = await ClaudeService.query({ frame, transcription, mode });

    // Step 3: Score neurotypical appropriateness
    const neurotypicality = await NeurotypicalityMetric.score({ advice, urgency, context: transcription });
    if (neurotypicality.flagged) {
      console.warn(`[Agent] Low neurotypicality score (${neurotypicality.score}): ${neurotypicality.reason}`);
    }

    // Step 4: Speak
    const ttsResult = await TTSService.speak({ advice, urgency, followup });

    const elapsed = Date.now() - t0;
    if (elapsed > LATENCY_WARN_MS) {
      console.warn(`[Agent] Cycle took ${elapsed} ms — exceeded ${LATENCY_WARN_MS} ms budget.`);
    } else {
      console.log(`[Agent] Cycle complete in ${elapsed} ms.`);
    }

    return { frame, transcription, mode, advice, urgency, followup, neurotypicality, ttsResult };
  }
}

export default new NeuroBridgeAgent();
