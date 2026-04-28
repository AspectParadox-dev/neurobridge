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
   * Phase 1: capture frame + record audio → transcribe (concurrent start)
   * Phase 2: query Claude with frame + transcription → parse JSON advice
   *
   * @param {object}  options
   * @param {number}  options.recordingDuration  - Audio recording window in ms (default: 5 000)
   * @param {string}  options.mockTranscription  - Override transcription text in mock mode
   *
   * @returns {Promise<{
   *   frame: object,
   *   transcription: string,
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
  } = {}) {
    if (!this.isRunning) {
      throw new Error('Pipeline not started. Call start() first.');
    }

    console.log('[Pipeline] Cycle triggered.');
    const t0 = Date.now();

    // ── Phase 1: Capture + STT ────────────────────────────────────────────────

    const [frame] = await Promise.all([
      DATSDKManager.captureFrame(),
      BluetoothAudioManager.startRecording(),
    ]);

    await this._delay(recordingDuration);
    const audioPath = await BluetoothAudioManager.stopRecording();

    const transcription = USE_MOCK_DEVICE
      ? await WhisperSTTService.transcribeMock(mockTranscription)
      : await WhisperSTTService.transcribe(audioPath);

    const t1 = Date.now();
    console.log(`[Pipeline] Phase 1 complete in ${t1 - t0} ms.`);

    // ── Phase 2: LLM ──────────────────────────────────────────────────────────

    const { advice, urgency, followup } = await ClaudeService.query({ frame, transcription, mode });

    const elapsed = Date.now() - t0;
    if (elapsed > LATENCY_WARN_MS) {
      console.warn(`[Pipeline] End-to-end took ${elapsed} ms — exceeded ${LATENCY_WARN_MS} ms budget.`);
    } else {
      console.log(`[Pipeline] Cycle complete in ${elapsed} ms.`);
    }

    // ── Phase 3: TTS ──────────────────────────────────────────────────────────

    const ttsResult = await TTSService.speak({ advice, urgency, followup });
    console.log(`[Pipeline] Phase 3 TTS complete. Rate=${ttsResult.rate}, Duration=${ttsResult.durationMs}ms`);

    return { frame, transcription, advice, urgency, followup, ttsResult };
  }

  /**
   * Tears down the pipeline.
   */
  async stop() {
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
