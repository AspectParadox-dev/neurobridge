/**
 * RealImageTest.test.js
 *
 * Tests the full LLM + TTS pipeline with real image files instead of the
 * synthetic 1×1 JPEG used by MockDeviceKit.
 *
 * Images are loaded from outputs/neurobridge/test_images/.
 * Naming convention (determines mode and question automatically):
 *   scene_*.jpg  → scene mode  — "What is happening around me right now?"
 *   social_*.jpg → social mode — "How does this person seem to you?"
 *
 * Uses real Claude API + real Windows TTS (hardware stays mocked).
 *
 * Run via: image_test.bat
 */

// ── Mocks ─────────────────────────────────────────────────────────────────────

jest.mock('react-native', () => ({
  NativeModules: {},
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(),
    removeAllListeners: jest.fn(),
  })),
  Platform: { OS: 'ios' },
}));

jest.mock('../config', () => ({
  USE_MOCK_DEVICE: true,
  USE_MOCK_LLM:   false,   // real Claude API
  USE_REAL_TTS:   true,    // real Windows TTS (speaks aloud)
  OPENAI_API_KEY:     process.env.OPENAI_API_KEY     || '',
  ANTHROPIC_API_KEY:  process.env.ANTHROPIC_API_KEY  || '',
  LLM_MODEL:          process.env.LLM_MODEL          || 'claude-sonnet-4-6',
  LATENCY_WARN_MS: 3000,
}));

// ── Imports ───────────────────────────────────────────────────────────────────

const fs   = require('fs');
const path = require('path');

import ClaudeService from '../llm/ClaudeService';
import TTSService    from '../services/TTSService';

// ── Config ────────────────────────────────────────────────────────────────────

const IMAGES_DIR  = path.resolve(__dirname, '../../../test_images');
const OUTPUT_PATH = path.resolve(__dirname, '../../../image_test_output.json');

const DEFAULT_SCENE_QUESTION  = 'What is happening around me right now?';
const DEFAULT_SOCIAL_QUESTION = 'How does this person seem to you?';

// ─────────────────────────────────────────────────────────────────────────────

describe('Real Image Pipeline Test', () => {
  it('sends each image in test_images/ to real Claude and speaks the response', async () => {
    const imageFiles = fs
      .readdirSync(IMAGES_DIR)
      .filter(f => /\.(jpg|jpeg|png)$/i.test(f))
      .sort();

    expect(imageFiles.length).toBeGreaterThan(0);

    const results = [];

    for (const filename of imageFiles) {
      const mode       = filename.toLowerCase().startsWith('social_') ? 'social' : 'scene';
      const question   = mode === 'social' ? DEFAULT_SOCIAL_QUESTION : DEFAULT_SCENE_QUESTION;
      const imagePath  = path.join(IMAGES_DIR, filename);
      const base64     = fs.readFileSync(imagePath).toString('base64');
      const frame      = { base64, isMock: false, timestamp: Date.now(), frameIndex: 0 };

      console.log(`\n[RealImageTest] Processing: ${filename} (mode: ${mode})`);
      console.log(`[RealImageTest] Question:   "${question}"`);

      const { advice, urgency, followup } = await ClaudeService.query({ frame, transcription: question, mode });
      const ttsResult = await TTSService.speak({ advice, urgency, followup });

      console.log(`[RealImageTest] Advice:     "${advice}"`);
      console.log(`[RealImageTest] Urgency:    ${urgency}`);

      results.push({
        image:          filename,
        mode,
        question,
        advice,
        urgency,
        followup,
        spokenText:     ttsResult.spokenText,
        rate:           ttsResult.rate,
        durationMs:     ttsResult.durationMs,
        followupSpoken: ttsResult.followupSpoken,
        followupText:   ttsResult.followupText || '',
      });
    }

    fs.writeFileSync(OUTPUT_PATH, JSON.stringify(results, null, 2));

    results.forEach(r => {
      expect(['low', 'medium', 'high']).toContain(r.urgency);
      expect(r.spokenText.length).toBeGreaterThan(0);
    });
  }, 120_000);
});
