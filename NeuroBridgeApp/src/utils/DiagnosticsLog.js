/**
 * DiagnosticsLog — an in-app record of what the app and the glasses are doing.
 *
 * Without a Mac there's no Xcode console, so this is how problems on the real iPhone get
 * diagnosed: native glasses events (from DATSDKNativeModule's onLog) and pipeline timings
 * both land here, the HomeScreen shows them, and "Share logs" sends them as plain text.
 *
 * Entry shape: { time: ms since epoch, level: 'info'|'warn'|'error', source: string, message: string }
 */

const MAX_ENTRIES = 300;

class DiagnosticsLog {
  constructor() {
    this._entries = [];
    this._listeners = new Set();
  }

  add(message, { level = 'info', source = 'app' } = {}) {
    return this.addEntry({ time: Date.now(), level, source, message });
  }

  addEntry(entry) {
    const normalized = {
      time: typeof entry?.time === 'number' ? entry.time : Date.now(),
      level: entry?.level || 'info',
      source: entry?.source || 'app',
      message: String(entry?.message ?? ''),
    };
    // Native entries can arrive twice (live event + launch backlog fetch); keep one copy.
    const recent = this._entries.slice(-50);
    if (recent.some(e => e.time === normalized.time && e.source === normalized.source && e.message === normalized.message)) {
      return normalized;
    }
    this._entries.push(normalized);
    if (this._entries.length > MAX_ENTRIES) {
      this._entries.splice(0, this._entries.length - MAX_ENTRIES);
    }
    for (const listener of this._listeners) {
      try {
        listener(normalized);
      } catch (err) {
        // A broken listener must never break logging.
      }
    }
    return normalized;
  }

  entries() {
    return this._entries.slice();
  }

  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  clear() {
    this._entries = [];
  }

  static formatTime(ms) {
    const d = new Date(ms);
    const pad = (n, w = 2) => String(n).padStart(w, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  toText() {
    return this._entries
      .map(e => `${DiagnosticsLog.formatTime(e.time)} [${e.source}] ${e.level.toUpperCase()} ${e.message}`)
      .join('\n');
  }
}

export { DiagnosticsLog };
export default new DiagnosticsLog();
