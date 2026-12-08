/**
 * usePipeline — React hook that wraps NeuroBridgePipeline.
 *
 * Manages the full lifecycle of the pipeline:
 *   - connect()        → pipeline.start() — SDK, Meta AI approval (first time), camera stream
 *   - ask()            → pipeline.run({ mode, proactive: false })
 *   - askProactive()   → pipeline.run({ proactive: true })
 *   - testCamera()     → one photo from the glasses, shown on screen, no Claude call
 *   - disconnect()     → pipeline.stop()
 *
 * When the glasses become available (approved in Meta AI + powered on), the app
 * auto-connects without a button press.
 *
 * Status transitions:
 *   idle → connecting → ready → capturing → listening → processing → ready
 *                       ready → capturing → ready
 *                                         → error → ready (if connected) / Connect button (if not)
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import pipeline from '../pipeline/NeuroBridgePipeline';
import DATSDKManager from '../sdk/DATSDKManager';
import DiagnosticsLog from '../utils/DiagnosticsLog';

export type PipelineStatus =
  | 'idle'         // App just launched, nothing connected
  | 'connecting'   // pipeline.start() in progress
  | 'ready'        // Pipeline live, waiting for user input
  | 'listening'    // Recording audio
  | 'processing'   // Waiting for Claude response
  | 'capturing'    // Taking a test photo
  | 'error';       // Something went wrong — shows error message

export type PipelineMode = 'scene' | 'social';

export interface PipelineResult {
  advice: string;
  urgency: 'low' | 'medium' | 'high';
  followup: string;
  transcription: string | null;
  mode: PipelineMode;
}

export interface LogEntry {
  time: number;
  level: string;
  source: string;
  message: string;
}

export interface UsePipelineReturn {
  status: PipelineStatus;
  connected: boolean;
  result: PipelineResult | null;
  lastPhoto: string | null;
  errorMessage: string;
  mode: PipelineMode;
  logs: LogEntry[];
  setMode: (mode: PipelineMode) => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  ask: () => Promise<void>;
  askProactive: () => Promise<void>;
  testCamera: () => Promise<void>;
}

const logError = (message: string) => DiagnosticsLog.add(message, { level: 'error', source: 'app' });

export default function usePipeline(): UsePipelineReturn {
  const [status, setStatus] = useState<PipelineStatus>('idle');
  const [connected, setConnected] = useState(false);
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [lastPhoto, setLastPhoto] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [mode, setMode] = useState<PipelineMode>('scene');
  const [logs, setLogs] = useState<LogEntry[]>(() => DiagnosticsLog.entries());
  const isConnected = useRef(false);
  const isConnecting = useRef(false);
  // A cycle that outlives its connection must not touch the screen, so each one has an id.
  const cycleId = useRef(0);
  const isBusy = useRef(false);

  const markDisconnected = useCallback(() => {
    isConnected.current = false;
    cycleId.current += 1;
    isBusy.current = false;
    setConnected(false);
    setStatus('idle');
    setResult(null);
  }, []);

  const connect = useCallback(async () => {
    if (isConnected.current || isConnecting.current) return;
    isConnecting.current = true;
    setStatus('connecting');
    setErrorMessage('');
    try {
      await pipeline.start();
      isConnected.current = true;
      setConnected(true);
      setStatus('ready');
    } catch (err: any) {
      const message = err?.message || 'Failed to connect to glasses.';
      logError(`Connect failed: ${message}`);
      setErrorMessage(message);
      setStatus('error');
    } finally {
      isConnecting.current = false;
    }
  }, []);

  // Diagnostics feed: live entries plus anything native logged before JS started.
  useEffect(() => {
    const unsubscribe = DiagnosticsLog.subscribe(() => setLogs(DiagnosticsLog.entries()));
    DATSDKManager.getNativeLogs()
      .then((entries: LogEntry[]) => {
        (entries || []).forEach(entry => DiagnosticsLog.addEntry(entry));
        setLogs(DiagnosticsLog.entries());
      })
      .catch(() => {});
    return () => {
      unsubscribe();
    };
  }, []);

  // Auto-connect when the glasses become available; reset when they go away.
  useEffect(() => {
    DATSDKManager.onConnectionStateChange(({ state }: { state: string }) => {
      if (state === 'CONNECTED' && !isConnected.current) {
        connect();
      } else if ((state === 'DISCONNECTED' || state === 'SESSION_STOPPED') && isConnected.current) {
        pipeline.stop().catch(() => {});
        markDisconnected();
      }
    });
  }, [connect, markDisconnected]);

  const disconnect = useCallback(async () => {
    markDisconnected();
    try {
      await pipeline.stop();
    } catch (err: any) {
      logError(`Disconnect failed: ${err?.message}`);
    }
  }, [markDisconnected]);

  const runCycle = useCallback(async (proactive: boolean) => {
    // isBusy blocks a second tap that lands before the status change is rendered.
    if (status !== 'ready' || isBusy.current) return;
    isBusy.current = true;
    const id = ++cycleId.current;
    const isCurrent = () => cycleId.current === id;
    setErrorMessage('');
    setStatus(proactive ? 'processing' : 'capturing');

    try {
      const raw = await pipeline.run({
        mode,
        proactive,
        agentMode: false,
        onPhase: (phase: PipelineStatus) => {
          if (isCurrent()) setStatus(phase);
        },
      });
      if (!isCurrent()) return;

      setResult({
        advice: raw.advice,
        urgency: raw.urgency,
        followup: raw.followup,
        transcription: raw.transcription,
        mode,
      });
      if (raw.frame && !raw.frame.isMock && raw.frame.base64) {
        setLastPhoto(raw.frame.base64);
      }
      setStatus('ready');
    } catch (err: any) {
      const message = err?.message || 'Something went wrong. Please try again.';
      logError(`Cycle failed: ${message}`);
      if (!isCurrent()) return;
      setErrorMessage(message);
      setStatus('error');
    } finally {
      if (isCurrent()) isBusy.current = false;
    }
  }, [status, mode]);

  const ask = useCallback(() => runCycle(false), [runCycle]);
  const askProactive = useCallback(() => runCycle(true), [runCycle]);

  const testCamera = useCallback(async () => {
    if (status !== 'ready' || isBusy.current) return;
    isBusy.current = true;
    const id = ++cycleId.current;
    const isCurrent = () => cycleId.current === id;
    setErrorMessage('');
    setStatus('capturing');
    try {
      const frame = await DATSDKManager.captureFrame();
      if (!isCurrent()) return;
      if (frame.isMock) {
        DiagnosticsLog.add('Simulated glasses are in use — no real photo to show (USE_MOCK_DEVICE=true).', {
          level: 'warn',
          source: 'app',
        });
      } else {
        setLastPhoto(frame.base64);
      }
      setStatus('ready');
    } catch (err: any) {
      const message = err?.message || 'Could not take a photo.';
      logError(`Test photo failed: ${message}`);
      if (!isCurrent()) return;
      setErrorMessage(message);
      setStatus('error');
    } finally {
      if (isCurrent()) isBusy.current = false;
    }
  }, [status]);

  // After an error, allow recovering back to ready
  const handleErrorRecovery = useCallback(() => {
    if (status === 'error' && isConnected.current) {
      setStatus('ready');
      setErrorMessage('');
    }
  }, [status]);

  // Auto-recover from transient errors after 3 s
  useEffect(() => {
    if (status === 'error' && isConnected.current) {
      const timer = setTimeout(handleErrorRecovery, 3000);
      return () => clearTimeout(timer);
    }
  }, [status, handleErrorRecovery]);

  return {
    status,
    connected,
    result,
    lastPhoto,
    errorMessage,
    mode,
    logs,
    setMode,
    connect,
    disconnect,
    ask,
    askProactive,
    testCamera,
  };
}
