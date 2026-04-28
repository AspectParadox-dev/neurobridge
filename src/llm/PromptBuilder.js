/**
 * PromptBuilder
 *
 * Assembles the multimodal LLM request from Phase 1 output.
 *
 * Input:  { frame, transcription, mode }
 *   mode: 'scene'  — general environment awareness (default)
 *   mode: 'social' — facial expression reading and social guidance
 *
 * Output: Anthropic Messages API request body (ready to POST)
 *
 * Both modes return the same JSON contract:
 *   { "advice": string, "urgency": "low"|"medium"|"high", "followup": string }
 */

import { LLM_MODEL } from '../config';

const SCENE_SYSTEM_PROMPT = `You are an assistive AI for neurodivergent users. \
Your role is to provide calm, clear, and grounded real-time support based on what the user sees and hears around them.

Rules:
- Always respond with valid JSON only — no prose, no markdown, no explanation outside the JSON.
- Keep "advice" short: 1–2 calm, concrete sentences. Never use jargon or abstract language.
- Set "urgency" based on how quickly the user needs to act: low = no rush, medium = soon, high = right now.
- Set "followup" to a natural next question the user could speak aloud to continue the conversation. Keep it short.
- If the scene is calm and no action is needed, say so reassuringly.

Output schema (strictly enforce):
{
  "advice": "string — what the user hears via text-to-speech",
  "urgency": "low | medium | high",
  "followup": "string — suggested next spoken question"
}`;

const SOCIAL_SYSTEM_PROMPT = `You are an assistive AI for neurodivergent users. \
Your role is to help the user understand the emotional state and intent of the person they are looking at — calmly and clearly, in real time.

Rules:
- Always respond with valid JSON only — no prose, no markdown, no explanation outside the JSON.
- Look at the person's facial expression and body language. Describe what emotion or mood they appear to be showing. Keep "advice" to 1–2 calm, concrete sentences. Never use jargon.
- Set "urgency": low = the person seems calm or positive; medium = they may need something or seem uneasy; high = they appear distressed or a tense situation may be developing.
- Set "followup" to a short, natural question the user could speak aloud to continue the conversation.
- If there is no person clearly visible, say so reassuringly and suggest the user reposition.

Output schema (strictly enforce):
{
  "advice": "string — what the user hears via text-to-speech",
  "urgency": "low | medium | high",
  "followup": "string — suggested next spoken question"
}`;

const MOCK_SCENE_DESCRIPTION = '[Scene: Indoor environment, clear pathways, no immediate hazards visible. Mock camera — no real image available.]';
const MOCK_SOCIAL_SCENE_DESCRIPTION = '[Scene: Indoor environment. A person is standing nearby facing the camera. Their facial expression and body language are visible. Mock camera — no real image available.]';

const MAX_TOKENS = 256;

class PromptBuilder {
  /**
   * Builds an Anthropic Messages API request body.
   *
   * @param {object} phase1Output
   * @param {object} phase1Output.frame         - Frame object from DATSDKManager.captureFrame()
   * @param {string} phase1Output.frame.base64  - Base64-encoded JPEG image
   * @param {string} phase1Output.transcription - Transcribed user question from WhisperSTTService
   * @param {string} [phase1Output.mode]        - 'scene' (default) or 'social'
   *
   * @returns {object} Request body for POST /v1/messages
   */
  build({ frame, transcription, mode = 'scene' }) {
    if (!frame?.base64) throw new Error('PromptBuilder: frame.base64 is required.');
    if (!transcription?.trim()) throw new Error('PromptBuilder: transcription is required.');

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

    return {
      model: LLM_MODEL,
      max_tokens: MAX_TOKENS,
      system: systemPrompt,
      messages: [
        {
          role: 'user',
          content: [
            visualInput,
            {
              type: 'text',
              text: transcription.trim(),
            },
          ],
        },
      ],
    };
  }
}

export default new PromptBuilder();
