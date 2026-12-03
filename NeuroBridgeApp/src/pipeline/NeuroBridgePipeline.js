/**
 * NeuroBridgePipeline — Phases 1 + 2 + 3 Orchestrator
 *
 * Full pipeline from glasses input to spoken response:
 *
 *   start()    → initialise DAT SDK + simulate device states (mock mode)
 *   run()      → capture frame + record audio + transcribe + query LLM + speak via TTS
 *                returns { frame, transcription, advice, urgency, followup, ttsResult }
 *   stop()     → tear down
 *
 * Latency target: < 3 000 ms end-to-end.
 * Phase 1 (capture + STT) budget: < 1 500 ms.
 * Phase 2 (LLM)           budget: < 1 500 ms remaining.
 * Phase 3 (TTS)           runs after LLM; simulated in mock mode.
 */

import DATSDKManager from '../sdk/DATSDKManager';
import MockDeviceKit from '../sdk/MockDeviceKit';
import WhisperSTTService from '../services/WhisperSTTService';
import BluetoothAudioManager from '../services/BluetoothAudioManager';
import ClaudeService from '../llm/ClaudeService';
import TTSService from '../services/TTSService';
import NeuroBridgeAgent from '../agents/NeuroBridgeAgent';
import { USE_MOCK_DEVICE, LATENCY_WARN_MS } from '../config';

const DEFAULT_RECORDING_DURATION_MS = 5_000;

class NeuroBridgePipeline {
  constructor() {
    this.isRunning = false;
  }

  /**
   * Initialises the pipeline and prepares the device for capture.
   *
   * Mock mode runs the full MDK state sequence automatically:
   *   PowerOn → Unfold → Don
   */
  async start() {
    console.log('[Pipeline] Starting...');
    const t0 = Date.now();

    await DATSDKManager.initialize();

    if (USE_MOCK_DEVICE) {
      await MockDeviceKit.simulatePowerOn();
      await MockDeviceKit.simulateUnfold();
      await MockDeviceKit.simulateDon();
    }

    await DATSDKManager.startVideoStream();

    DATSDKManager.onConnectionStateChange(({ state }) => {
      console.log(`[Pipeline] Connection state → ${state}`);
    });

    this.isRunning = true;
    console.log(`[Pipeline] Ready. (init took ${Date.now() - t0} ms)`);
  }

  /**
   * Runs one full capture + LLM cycle.
   *
   * Phase 1: capture frame + (optionally) record audio → transcribe
   * Phase 2: query Claude with frame + transcription → parse JSON advice
   * Phase 3: speak advice via TTS
   *
   * @param {object}  options
   * @param {number}  options.recordingDuration  - Audio recording window in ms (default: 5 000)
   * @param {string}  options.mockTranscription  - Override transcription text in mock mode
   * @param {string}  options.mode               - 'scene' (default) or 'social'
   * @param {boolean} options.proactive          - When true, skips audio recording entirely.
   *                                               Claude infers what to say from the scene alone.
   *                                               transcription will be null in the return value.
   *
   * @returns {Promise<{
   *   frame: object,
   *   transcription: string|null,
   *   advice: string,
   *   urgency: 'low'|'medium'|'high',
   *   followup: string,
   *   ttsResult: object
   * }>}
   */
  async run({
    recordingDuration = DEFAULT_RECORDING_DURATION_MS,
    mockTranscription,
    mode = 'scene',
    proactive = false,
    agentMode = false,
  } = {}) {
    if (!this.isRunning) {
      throw new Error('Pipeline not started. Call start() first.');
    }

    console.log(`[Pipeline] Cycle triggered — ${proactive ? 'proactive' : 'Q&A'} mode.`);
    const t0 = Date.now();

    // ── Phase 1: Capture + STT ────────────────────────────────────────────────

    // In proactive mode the frame is captured but audio recording is skipped —
    // Claude receives only the visual input and decides what to say on its own.
    const [frame] = await Promise.all([
      DATSDKManager.captureFrame(),
      proactive ? Promise.resolve() : BluetoothAudioManager.startRecording(),
    ]);

    let transcription = null;
    if (!proactive) {
      await this._delay(recordingDuration);
      const audioPath = await BluetoothAudioManager.stopRecording();
      transcription = USE_MOCK_DEVICE
        ? await WhisperSTTService.transcribeMock(mockTranscription)
        : await WhisperSTTService.transcribe(audioPath);
    }

    const t1 = Date.now();
    console.log(`[Pipeline] Phase 1 complete in ${t1 - t0} ms.`);

    // ── Phase 2 + 3: Agent or direct pipeline ────────────────────────────────

    // agentMode: RouterAgent auto-detects scene vs social, NeurotypicalityMetric
    // scores the response, then TTS speaks — all orchestrated by NeuroBridgeAgent.
    if (agentMode) {
      const agentResult = await NeuroBridgeAgent.run({ frame, transcription });
      const elapsed = Date.now() - t0;
      if (elapsed > LATENCY_WARN_MS) {
        console.warn(`[Pipeline] End-to-end took ${elapsed} ms — exceeded ${LATENCY_WARN_MS} ms budget.`);
      } else {
        console.log(`[Pipeline] Agent cycle complete in ${elapsed} ms.`);
      }
      return agentResult;
    }

    // Standard pipeline: caller specifies mode explicitly.
    const { advice, urgency, followup } = await ClaudeService.query({ frame, transcription, mode });

    // ── Phase 3: TTS ──────────────────────────────────────────────────────────

    const ttsResult = await TTSService.speak({ advice, urgency, followup });
    console.log(`[Pipeline] Phase 3 TTS complete. Rate=${ttsResult.rate}, Duration=${ttsResult.durationMs}ms`);

    // Latency check after TTS so the full end-to-end cycle (capture → LLM → speech) is measured.
    const elapsed = Date.now() - t0;
    if (elapsed > LATENCY_WARN_MS) {
      console.warn(`[Pipeline] End-to-end took ${elapsed} ms — exceeded ${LATENCY_WARN_MS} ms budget.`);
    } else {
      console.log(`[Pipeline] Cycle complete in ${elapsed} ms.`);
    }

    return { frame, transcription, advice, urgency, followup, ttsResult };
  }

  /**
   * Tears down the pipeline.
   * Safe to call even if start() was never called or failed mid-way.
   */
  async stop() {
    if (!this.isRunning) {
      console.log('[Pipeline] stop() called but pipeline was not running — no-op.');
      return;
    }
    await DATSDKManager.stopVideoStream();
    this.isRunning = false;
    console.log('[Pipeline] Stopped.');
  }

  // ── Legacy Phase 1 method — kept for backwards compatibility ─────────────────
  async triggerCapture(options = {}) {
    return this.run(options);
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new NeuroBridgePipeline();
