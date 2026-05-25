/**
 * HomeScreen — the only screen in NeuroBridge.
 *
 * Layout (top to bottom):
 *   ┌──────────────────────────────────────┐
 *   │  NeuroBridge           ●  Connected  │  ← header + status
 *   ├──────────────────────────────────────┤
 *   │  [Scene]  [Social]                   │  ← mode toggle (visible when ready)
 *   ├──────────────────────────────────────┤
 *   │                                      │
 *   │   Last response card                 │  ← result area (empty until first run)
 *   │   urgency badge + advice text        │
 *   │   followup suggestion                │
 *   │                                      │
 *   ├──────────────────────────────────────┤
 *   │        [ Ask ]   [ Proactive ]       │  ← action buttons (when ready)
 *   │        [ Connect glasses ]           │  ← connect button (when idle)
 *   └──────────────────────────────────────┘
 *
 * The "Ask" button triggers a Q&A cycle: records audio → transcribes → Claude → TTS.
 * The "Proactive" button skips audio: Claude infers from the scene and speaks.
 */

import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import usePipeline, { PipelineMode, PipelineStatus } from '../hooks/usePipeline';

// ─── Colours ────────────────────────────────────────────────────────────────

const COLORS = {
  bg: '#0f1117',
  card: '#1a1d27',
  border: '#2a2d3a',
  primary: '#6c63ff',
  primaryDark: '#5148d4',
  success: '#22c55e',
  warning: '#f59e0b',
  danger: '#ef4444',
  textPrimary: '#f0f0f5',
  textSecondary: '#8888aa',
  textMuted: '#555577',
  urgencyLow: '#22c55e',
  urgencyMedium: '#f59e0b',
  urgencyHigh: '#ef4444',
};

// ─── Urgency helpers ─────────────────────────────────────────────────────────

const URGENCY_COLOR: Record<string, string> = {
  low: COLORS.urgencyLow,
  medium: COLORS.urgencyMedium,
  high: COLORS.urgencyHigh,
};

const URGENCY_LABEL: Record<string, string> = {
  low: 'Calm',
  medium: 'Heads up',
  high: 'Important',
};

// ─── Sub-components ──────────────────────────────────────────────────────────

function StatusDot({ status }: { status: PipelineStatus }) {
  const color =
    status === 'ready' || status === 'listening' || status === 'processing'
      ? COLORS.success
      : status === 'connecting'
      ? COLORS.warning
      : status === 'error'
      ? COLORS.danger
      : COLORS.textMuted;

  const label =
    status === 'idle' ? 'Disconnected'
    : status === 'connecting' ? 'Connecting…'
    : status === 'ready' ? 'Connected'
    : status === 'listening' ? 'Listening…'
    : status === 'processing' ? 'Thinking…'
    : 'Error';

  return (
    <View style={styles.statusRow}>
      <View style={[styles.statusDot, { backgroundColor: color }]} />
      <Text style={[styles.statusLabel, { color }]}>{label}</Text>
    </View>
  );
}

function ModeToggle({ mode, setMode, disabled }: { mode: PipelineMode; setMode: (m: PipelineMode) => void; disabled: boolean }) {
  return (
    <View style={styles.modeToggle}>
      {(['scene', 'social'] as PipelineMode[]).map((m) => (
        <Pressable
          key={m}
          onPress={() => !disabled && setMode(m)}
          style={[styles.modeBtn, mode === m && styles.modeBtnActive]}
        >
          <Text style={[styles.modeBtnText, mode === m && styles.modeBtnTextActive]}>
            {m === 'scene' ? '🔍  Scene' : '👤  Social'}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

function ResultCard({ result }: { result: NonNullable<ReturnType<typeof usePipeline>['result']> }) {
  const urgencyColor = URGENCY_COLOR[result.urgency] || COLORS.textSecondary;
  const urgencyLabel = URGENCY_LABEL[result.urgency] || result.urgency;

  return (
    <View style={styles.resultCard}>
      {/* Urgency badge */}
      <View style={[styles.urgencyBadge, { borderColor: urgencyColor }]}>
        <Text style={[styles.urgencyText, { color: urgencyColor }]}>{urgencyLabel}</Text>
      </View>

      {/* Advice */}
      <Text style={styles.adviceText}>{result.advice}</Text>

      {/* What the user asked (if Q&A mode) */}
      {result.transcription && (
        <Text style={styles.transcriptionText}>You asked: "{result.transcription}"</Text>
      )}

      {/* Followup suggestion */}
      {result.followup ? (
        <View style={styles.followupRow}>
          <Text style={styles.followupLabel}>Suggested follow-up</Text>
          <Text style={styles.followupText}>{result.followup}</Text>
        </View>
      ) : null}

      {/* Mode tag */}
      <Text style={styles.modeTag}>{result.mode === 'scene' ? 'Scene analysis' : 'Social reading'}</Text>
    </View>
  );
}

// ─── Main screen ─────────────────────────────────────────────────────────────

export default function HomeScreen() {
  const {
    status, result, errorMessage,
    mode, setMode,
    connect, disconnect,
    ask, askProactive,
  } = usePipeline();

  const isActive = status === 'ready' || status === 'listening' || status === 'processing';
  const isWorking = status === 'listening' || status === 'processing' || status === 'connecting';

  return (
    <SafeAreaView style={styles.safe}>
      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.appName}>NeuroBridge</Text>
        <StatusDot status={status} />
      </View>

      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Mode toggle — only when connected */}
        {isActive && (
          <ModeToggle mode={mode} setMode={setMode} disabled={isWorking} />
        )}

        {/* Working indicator */}
        {isWorking && (
          <View style={styles.workingCard}>
            <ActivityIndicator color={COLORS.primary} size="large" />
            <Text style={styles.workingText}>
              {status === 'connecting'
                ? 'Connecting to glasses…'
                : status === 'listening'
                ? 'Listening — speak your question…'
                : 'Analysing with Claude…'}
            </Text>
          </View>
        )}

        {/* Error message */}
        {status === 'error' && errorMessage ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Text style={styles.errorSub}>Retrying automatically…</Text>
          </View>
        ) : null}

        {/* Last result */}
        {result && status === 'ready' && <ResultCard result={result} />}

        {/* Empty state — connected but no result yet */}
        {status === 'ready' && !result && (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>👓</Text>
            <Text style={styles.emptyTitle}>Glasses connected</Text>
            <Text style={styles.emptyBody}>
              Tap <Text style={styles.emptyHighlight}>Ask</Text> to speak a question, or{' '}
              <Text style={styles.emptyHighlight}>Proactive</Text> to let NeuroBridge read your surroundings automatically.
            </Text>
          </View>
        )}

        {/* Idle state — not connected */}
        {status === 'idle' && (
          <View style={styles.emptyState}>
            <Text style={styles.emptyIcon}>🔌</Text>
            <Text style={styles.emptyTitle}>Glasses not connected</Text>
            <Text style={styles.emptyBody}>
              Power on your Meta Ray-Ban glasses — NeuroBridge will connect automatically.{'\n\n'}
              Or tap the button below to connect manually.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Action bar */}
      <View style={styles.actionBar}>
        {status === 'idle' ? (
          <Pressable style={[styles.btn, styles.btnPrimary]} onPress={connect}>
            <Text style={styles.btnText}>Connect Glasses</Text>
          </Pressable>
        ) : isActive ? (
          <View style={styles.btnRow}>
            <Pressable
              style={[styles.btn, styles.btnPrimary, (isWorking) && styles.btnDisabled, { flex: 1 }]}
              onPress={ask}
              disabled={isWorking}
            >
              <Text style={styles.btnText}>🎙  Ask</Text>
            </Pressable>
            <Pressable
              style={[styles.btn, styles.btnSecondary, isWorking && styles.btnDisabled, { flex: 1 }]}
              onPress={askProactive}
              disabled={isWorking}
            >
              <Text style={[styles.btnText, styles.btnTextSecondary]}>👁  Proactive</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Disconnect link */}
        {isActive && (
          <Pressable onPress={disconnect} style={styles.disconnectLink}>
            <Text style={styles.disconnectText}>Disconnect glasses</Text>
          </Pressable>
        )}
      </View>
    </SafeAreaView>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  // Header
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  appName: {
    fontSize: 20,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: 0.5,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusLabel: {
    fontSize: 12,
    fontWeight: '500',
  },

  // Scroll
  scrollContent: {
    padding: 20,
    gap: 16,
    flexGrow: 1,
  },

  // Mode toggle
  modeToggle: {
    flexDirection: 'row',
    backgroundColor: COLORS.card,
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  modeBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  modeBtnActive: {
    backgroundColor: COLORS.primary,
  },
  modeBtnText: {
    fontSize: 14,
    fontWeight: '500',
    color: COLORS.textSecondary,
  },
  modeBtnTextActive: {
    color: COLORS.textPrimary,
  },

  // Working / spinner
  workingCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 32,
    alignItems: 'center',
    gap: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  workingText: {
    color: COLORS.textSecondary,
    fontSize: 15,
    textAlign: 'center',
  },

  // Error
  errorCard: {
    backgroundColor: '#2a1515',
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.danger,
    gap: 6,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 14,
    fontWeight: '500',
  },
  errorSub: {
    color: COLORS.textMuted,
    fontSize: 12,
  },

  // Result card
  resultCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 14,
  },
  urgencyBadge: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  urgencyText: {
    fontSize: 12,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  adviceText: {
    color: COLORS.textPrimary,
    fontSize: 20,
    fontWeight: '500',
    lineHeight: 28,
  },
  transcriptionText: {
    color: COLORS.textMuted,
    fontSize: 13,
    fontStyle: 'italic',
  },
  followupRow: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 14,
    gap: 4,
  },
  followupLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  followupText: {
    color: COLORS.textSecondary,
    fontSize: 14,
  },
  modeTag: {
    color: COLORS.textMuted,
    fontSize: 11,
    alignSelf: 'flex-end',
  },

  // Empty / idle states
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 40,
    gap: 12,
  },
  emptyIcon: {
    fontSize: 48,
  },
  emptyTitle: {
    color: COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '600',
  },
  emptyBody: {
    color: COLORS.textSecondary,
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 22,
    maxWidth: 300,
  },
  emptyHighlight: {
    color: COLORS.primary,
    fontWeight: '600',
  },

  // Action bar
  actionBar: {
    paddingHorizontal: 20,
    paddingBottom: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 10,
  },
  btnRow: {
    flexDirection: 'row',
    gap: 12,
  },
  btn: {
    paddingVertical: 16,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  btnPrimary: {
    backgroundColor: COLORS.primary,
  },
  btnSecondary: {
    backgroundColor: COLORS.card,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  btnDisabled: {
    opacity: 0.4,
  },
  btnText: {
    color: COLORS.textPrimary,
    fontSize: 16,
    fontWeight: '600',
  },
  btnTextSecondary: {
    color: COLORS.textSecondary,
  },
  disconnectLink: {
    alignItems: 'center',
    paddingVertical: 4,
  },
  disconnectText: {
    color: COLORS.textMuted,
    fontSize: 13,
  },
});
