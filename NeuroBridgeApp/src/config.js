/**
 * Central config module.
 * In tests (NODE_ENV=test): reads from process.env.
 * In the app: reads from react-native-config (maps to .env via native build).
 */

let Config;
if (process.env.NODE_ENV === 'test') {
  Config = process.env;
} else {
  Config = require('react-native-config').default;
}

export const USE_MOCK_DEVICE = Config.USE_MOCK_DEVICE === 'true';
export const USE_MOCK_LLM = Config.USE_MOCK_LLM !== 'false';   // safe default: true (mock)
export const USE_REAL_TTS = Config.USE_REAL_TTS === 'true';    // opt-in: false by default
export const OPENAI_API_KEY = Config.OPENAI_API_KEY || '';
export const ANTHROPIC_API_KEY = Config.ANTHROPIC_API_KEY || '';
export const LLM_MODEL = Config.LLM_MODEL || 'claude-sonnet-4-6';
export const LATENCY_WARN_MS = parseInt(Config.LATENCY_WARN_MS || '3000', 10);
