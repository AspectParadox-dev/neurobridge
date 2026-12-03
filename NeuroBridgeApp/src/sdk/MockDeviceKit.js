/**
 * MockDeviceKit (MDK)
 *
 * Simulates Meta Ray-Ban glasses using the DAT SDK Mock Device Kit.
 * Use this for all development and CI testing — no physical hardware needed.
 *
 * Required state sequence before capturing frames:
 *   pairRaybanMeta() → simulatePowerOn() → simulateUnfold() → simulateDon()
 *
 * ⚠️ Camera feed must be an H.265 file — Android does NOT auto-transcode.
 */

// Minimal base64 placeholder frame (1x1 white JPEG).
// Replace with a real H.265-extracted frame in integration testing.
const SYNTHETIC_FRAME_BASE64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U' +
  'HRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgN' +
  'DRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy' +
  'MjL/wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAA' +
  'AAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA' +
  '/9oADAMBAAIRAxEAPwCwABmX/9k=';

class MockDeviceKit {
  constructor() {
    this._reset();
  }

  _reset() {
    this.isPaired = false;
    this.isPoweredOn = false;
    this.isUnfolded = false;
    this.isDonned = false;
    this.cameraFeedPath = null;
    this._connectionStateCallbacks = [];
    this._frameIndex = 0;
  }

  // ─── Pairing ────────────────────────────────────────────────────────────────

  async pairRaybanMeta() {
    console.log('[MDK] Pairing Ray-Ban Meta device...');
    await this._delay(500);
    this.isPaired = true;
    this._emit('PAIRED');
    console.log('[MDK] Device paired.');
  }

  // ─── State Sequence ──────────────────────────────────────────────────────────

  async simulatePowerOn() {
    this._assert(this.isPaired, 'Device not paired. Call pairRaybanMeta() first.');
    console.log('[MDK] Simulating PowerOn...');
    await this._delay(300);
    this.isPoweredOn = true;
    this._emit('POWERED_ON');
  }

  async simulateUnfold() {
    this._assert(this.isPoweredOn, 'Device not powered on. Call simulatePowerOn() first.');
    console.log('[MDK] Simulating Unfold...');
    await this._delay(200);
    this.isUnfolded = true;
    this._emit('UNFOLDED');
  }

  async simulateDon() {
    this._assert(this.isUnfolded, 'Device not unfolded. Call simulateUnfold() first.');
    console.log('[MDK] Simulating Don (glasses put on)...');
    await this._delay(200);
    this.isDonned = true;
    this._emit('DONNED');
    console.log('[MDK] Device ready — full pipeline active.');
  }

  // ─── Camera Feed ─────────────────────────────────────────────────────────────

  /**
   * Sets the simulated camera feed.
   * @param {string} h265FilePath - Absolute path to an H.265 video file.
   */
  setCameraFeed(h265FilePath) {
    // ⚠️ Must be H.265 — Android does not auto-transcode
    console.log(`[MDK] Camera feed set to: ${h265FilePath}`);
    this.cameraFeedPath = h265FilePath;
  }

  async startVideoStream() {
    if (!this.cameraFeedPath) {
      console.warn('[MDK] No camera feed set — using synthetic frames. Call setCameraFeed() for realistic testing.');
    }
    console.log('[MDK] Video stream started.');
  }

  /**
   * Captures a single frame from the simulated stream.
   * Returns a base64-encoded JPEG and metadata.
   */
  async captureFrame() {
    this._frameIndex += 1;
    console.log(`[MDK] Captured frame #${this._frameIndex}`);
    return {
      base64: SYNTHETIC_FRAME_BASE64,
      timestamp: Date.now(),
      frameIndex: this._frameIndex,
      isMock: true,
    };
  }

  async stopVideoStream() {
    console.log('[MDK] Video stream stopped.');
  }

  // ─── Events ──────────────────────────────────────────────────────────────────

  onConnectionStateChange(callback) {
    // Accumulate all registered listeners rather than overwriting. The pipeline
    // and usePipeline both register callbacks — a single reference means the
    // second registration silently drops the first, causing state updates to
    // miss usePipeline's auto-connect / auto-disconnect handlers.
    this._connectionStateCallbacks.push(callback);
  }

  // ─── Internals ───────────────────────────────────────────────────────────────

  _emit(state) {
    for (const cb of this._connectionStateCallbacks) {
      cb({ state, timestamp: Date.now() });
    }
  }

  _assert(condition, message) {
    if (!condition) throw new Error(`[MDK] ${message}`);
  }

  _delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export default new MockDeviceKit();
