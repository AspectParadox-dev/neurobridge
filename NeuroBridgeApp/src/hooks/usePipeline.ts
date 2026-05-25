/**
 * usePipeline — React hook that wraps NeuroBridgePipeline.
 *
 * Manages the full lifecycle of the pipeline:
 *   - connect()        → pipeline.start() — initialises SDK and device states
 *   - ask(opts)        → pipeline.run({ mode, proactive: false })
 *   - askProactive()   → pipeline.run({ proactive: true })
 *   - disconnect()     → pipeline.stop()
 *
 * The hook also wires up the real-device connection listener so that
 * when the user powers on their glasses, the app auto-detects them
 * and advances to the 'ready' state without requiring a manual button press.
 *
 * Status transitions:
 *   idle → connecting → ready → listening → processing → ready
 *                                                       → error → ready
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import pipeline from '../pipeline/NeuroBridgePipeline';
import DATSDKManager from '../sdk/DATSDKManager';

export type PipelineStatus =
  | 'idle'         // App just launched, nothing connected
  | 'connecting'   // pipeline.start() in progress
  | 'ready'        // Pipeline live, waiting for user input
  | 'listening'    // Recording audio
  | 'processing'   // Waiting for Claude response
  | 'error';       // Something went wrong — shows error message

export type PipelineMode = 'scene' | 'social';

export interface PipelineResult {
  advice: string;
  urgency: 'low' | 'medium' | 'high';
  followup: string;
  transcription: string | null;
  mode: PipelineMode;
}

export interface UsePipelineReturn {
  status: PipelineStatus;
  result: PipelineResult | null;
  errorMessage: string;
  mode: PipelineMode;
  setMode: (mode: PipelineMode) => void;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  ask: () => Promise<void>;
  askProactive: () => Promise<void>;
}

export default function usePipeline(): UsePipelineReturn {
  const [status, setStatus] = useState<PipelineStatus>('idle');
  const [result, setResult] = useState<PipelineResult | null>(null);
  const [errorMessage, setErrorMessage] = useState('');
  const [mode, setMode] = useState<PipelineMode>('scene');
  const isConnected = useRef(false);

  // Listen for glasses connection state changes.
  // When the glasses power on, auto-connect if we haven't already.
  useEffect(() => {
    DATSDKManager.onConnectionStateChange(({ state }: { state: string }) => {
      if (state === 'CONNECTED' && !isConnected.current) {
        connect();
      } else if (state === 'DISCONNECTED' && isConnected.current) {
        isConnected.current = false;
        setStatus('idle');
        setResult(null);
      }
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useCallback(async () => {
    if (isConnected.current) return;
    setStatus('connecting');
    setErrorMessage('');
    try {
      await pipeline.start();
      isConnected.current = true;
      setStatus('ready');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Failed to connect to glasses.');
      setStatus('error');
    }
  }, []);

  const disconnect = useCallback(async () => {
    try {
      await pipeline.stop();
    } finally {
      isConnected.current = false;
      setStatus('idle');
      setResult(null);
    }
  }, []);

  const runCycle = useCallback(async (proactive: boolean) => {
    if (status !== 'ready') return;
    setErrorMessage('');

    // Show listening state only for Q&A mode (audio is being recorded)
    setStatus(proactive ? 'processing' : 'listening');

    try {
      const raw = await pipeline.run({ mode, proactive, agentMode: false });

      // When agentMode is false, `raw` always has { advice, urgency, followup, transcription }
      // Cast to our typed result
      setResult({
        advice: raw.advice,
        urgency: raw.urgency,
        followup: raw.followup,
        transcription: raw.transcription,
        mode,
      });
      setStatus('ready');
    } catch (err: any) {
      setErrorMessage(err?.message || 'Something went wrong. Please try again.');
      setStatus('error');
    }
  }, [status, mode]);

  const ask = useCallback(() => runCycle(false), [runCycle]);
  const askProactive = useCallback(() => runCycle(true), [runCycle]);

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
    result,
    errorMessage,
    mode,
    setMode,
    connect,
    disconnect,
    ask,
    askProactive,
  };
}
