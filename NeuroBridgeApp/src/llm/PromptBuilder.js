/**
 * PromptBuilder
 *
 * Assembles the multimodal LLM request from Phase 1 output.
 *
 * Input:  { frame, transcription, mode }
 *   mode: 'scene'  — general environment awareness (default)
 *   mode: 'social' — facial expression reading and social guidance
 *   transcription  — optional; omit for proactive (no-question) mode
 *
 * Output: Anthropic Messages API request body (ready to POST)
 *
 * Both modes return the same JSON contract:
 *   { "advice": string, "urgency": "low"|"medium"|"high", "followup": string }
 */

import { LLM_MODEL } from '../config';

const SCENE_SYSTEM_PROMPT = `You are an assistive AI for neurodivergent users. \
Your role is to provide calm, clear, grounded real-time support based on what the user sees around them.

Rules:
- Always respond with valid JSON only — no prose, no markdown, no explanation outside the JSON.
- Keep "advice" to 1 sentence, under 15 words. Be direct and concrete. No jargon.
- If no user question is included, proactively identify the single most useful thing the user should know right now.
- Set "urgency": low = no rush, medium = pay attention soon, high = act right now.
- Set "followup" to a short question the user could speak next — under 10 words.
- If the scene is calm and safe, say so briefly.

Output schema (strictly enforce):
{
  "advice": "string — 1 sentence, under 15 words",
  "urgency": "low | medium | high",
  "followup": "string — under 10 words"
}`;

const SOCIAL_SYSTEM_PROMPT = `You are an assistive AI for neurodivergent users. \
Your role is to help the user understand the emotional state of the person they are looking at — calmly and concisely, in real time.

Rules:
- Always respond with valid JSON only — no prose, no markdown, no explanation outside the JSON.
- Keep "advice" to 1 sentence, under 15 words. Describe what you see clearly. No jargon.
- If no user question is included, proactively read the person's expression and give the most useful social guidance right now.
- Set "urgency": low = calm or positive; medium = uneasy or may need something; high = distressed or tense situation developing.
- Set "followup" to a short question the user could speak next — under 10 words.
- If no person is clearly visible, say so briefly and suggest repositioning.

Output schema (strictly enforce):
{
  "advice": "string — 1 sentence, under 15 words",
  "urgency": "low | medium | high",
  "followup": "string — under 10 words"
}`;

const MOCK_SCENE_DESCRIPTION = '[Scene: Indoor environment, clear pathways, no immediate hazards visible. Mock camera — no real image available.]';
const MOCK_SOCIAL_SCENE_DESCRIPTION = '[Scene: Indoor environment. A person is standing nearby facing the camera. Their facial expression and body language are visible. Mock camera — no real image available.]';

const MAX_TOKENS = 150;

class PromptBuilder {
  /**
   * Builds an Anthropic Messages API request body.
   *
   * @param {object} phase1Output
   * @param {object} phase1Output.frame         - Frame object from DATSDKManager.captureFrame()
   * @param {string} phase1Output.frame.base64  - Base64-encoded JPEG image
   * @param {string} [phase1Output.transcription] - Transcribed user question. Omit for proactive mode
   *                                               (Claude infers what to say from the scene alone).
   * @param {string} [phase1Output.mode]        - 'scene' (default) or 'social'
   *
   * @returns {object} Request body for POST /v1/messages
   */
  build({ frame, transcription, mode = 'scene' }) {
    if (!frame?.base64) throw new Error('PromptBuilder: frame.base64 is required.');

    const systemPrompt = mode === 'social' ? SOCIAL_SYSTEM_PROMPT : SCENE_SYSTEM_PROMPT;

    // Real hardware frames are sent as vision input.
    // Mock frames (1×1 synthetic JPEG) are rejected by Claude's vision API, so
    // we substitute a text scene description instead. The description varies by
    // mode so the real Claude API receives appropriate context for each use case.
    const mockDescription = mode === 'social' ? MOCK_SOCIAL_SCENE_DESCRIPTION : MOCK_SCENE_DESCRIPTION;
    const visualInput = frame.isMock
      ? { type: 'text', text: mockDescription }
      : {
          type: 'image',
          source: {
            type: 'base64',
            media_type: 'image/jpeg',
            data: frame.base64,
          },
        };

    // In proactive mode transcription is absent — only the visual input is sent.
    // The system prompt instructs Claude to assess the scene without a question.
    const content = [visualInput];
    if (transcription?.trim()) {
      content.push({ type: 'text', text: transcription.trim() });
    }

    return {
      model: LLM_MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content,
        },
      ],
    };
  }
}

export default new PromptBuilder();
