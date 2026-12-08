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
 * "Test camera" takes one photo from the glasses and shows it — no Claude call.
 * The Diagnostics panel at the bottom shows every glasses/pipeline step and can be shared
 * as text (there's no Xcode console without a Mac).
 */

import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  SafeAreaView,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import usePipeline, { LogEntry, PipelineMode, PipelineStatus } from '../hooks/usePipeline';
import DiagnosticsLog, { DiagnosticsLog as DiagnosticsLogClass } from '../utils/DiagnosticsLog';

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
    status === 'ready' || status === 'listening' || status === 'processing' || status === 'capturing'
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
    : status === 'capturing' ? 'Taking photo…'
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

function PhotoCard({ base64 }: { base64: string }) {
  return (
    <View style={styles.photoCard}>
      <Text style={styles.sectionLabel}>Last photo from your glasses</Text>
      <Image
        source={{ uri: `data:image/jpeg;base64,${base64}` }}
        style={styles.photo}
        resizeMode="contain"
      />
    </View>
  );
}

const LEVEL_COLOR: Record<string, string> = {
  info: '#8888aa',
  warn: '#f59e0b',
  error: '#ef4444',
};

function DiagnosticsPanel({ logs }: { logs: LogEntry[] }) {
  const [open, setOpen] = useState(false);
  const recent = logs.slice(-80).reverse();

  const shareLogs = () => {
    Share.share({ message: DiagnosticsLog.toText() || 'No diagnostics yet.' }).catch(() => {});
  };

  return (
    <View style={styles.diagCard}>
      <Pressable onPress={() => setOpen(!open)} style={styles.diagHeader}>
        <Text style={styles.sectionLabel}>
          Diagnostics ({logs.length}) {open ? '▾' : '▸'}
        </Text>
        {open && (
          <Pressable onPress={shareLogs} hitSlop={8}>
            <Text style={styles.diagShare}>Share logs</Text>
          </Pressable>
        )}
      </Pressable>
      {open && (
        <View style={styles.diagList}>
          {recent.length === 0 ? (
            <Text style={styles.diagLine}>Nothing logged yet.</Text>
          ) : (
            recent.map((entry, i) => (
              <Text key={`${entry.time}-${i}`} style={[styles.diagLine, { color: LEVEL_COLOR[entry.level] || COLORS.textSecondary }]}>
                {DiagnosticsLogClass.formatTime(entry.time)} [{entry.source}] {entry.message}
              </Text>
            ))
          )}
        </View>
      )}
    </View>
  );
}

// ─── Main screen ─────────────────────────────────────────────────────────────

export default function HomeScreen() {
  const {
    status, connected, result, lastPhoto, errorMessage, logs,
    mode, setMode,
    connect, disconnect,
    ask, askProactive, testCamera,
  } = usePipeline();

  const isActive =
    status === 'ready' || status === 'listening' || status === 'processing' || status === 'capturing';
  const isWorking =
    status === 'listening' || status === 'processing' || status === 'connecting' || status === 'capturing';
  const showConnect = status === 'idle' || (status === 'error' && !connected);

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
                ? 'Connecting to glasses…\nThe first time, the Meta AI app opens so you can approve NeuroBridge and allow the camera.'
                : status === 'listening'
                ? 'Listening — speak your question…'
                : status === 'capturing'
                ? 'Getting your glasses ready…'
                : 'Analysing with Claude…'}
            </Text>
          </View>
        )}

        {/* Error message */}
        {status === 'error' && errorMessage ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Text style={styles.errorSub}>
              {connected ? 'You can try again in a moment.' : 'Tap Connect Glasses to try again. Details are in Diagnostics below.'}
            </Text>
          </View>
        ) : null}

        {/* Last result */}
        {result && status === 'ready' && <ResultCard result={result} />}

        {/* What the glasses saw */}
        {lastPhoto && isActive && <PhotoCard base64={lastPhoto} />}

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
              Or tap the button below to connect manually. The first time, the Meta AI app
              opens so you can approve NeuroBridge.
            </Text>
          </View>
        )}

        <DiagnosticsPanel logs={logs} />
      </ScrollView>

      {/* Action bar */}
      <View style={styles.actionBar}>
        {showConnect ? (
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

        {/* Hardware check: one photo, no Claude call */}
        {isActive && (
          <Pressable
            style={[styles.btnSmall, isWorking && styles.btnDisabled]}
            onPress={testCamera}
            disabled={isWorking}
          >
            <Text style={styles.btnSmallText}>📷  Test camera</Text>
          </Pressable>
        )}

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
  btnSmall: {
    paddingVertical: 10,
    borderRadius: 12,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  btnSmallText: {
    color: COLORS.textSecondary,
    fontSize: 14,
    fontWeight: '500',
  },
  disconnectLink: {
    alignItems: 'center',
    paddingVertical: 4,
  },

  // Photo
  sectionLabel: {
    color: COLORS.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
  },
  photoCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  photo: {
    width: '100%',
    height: 320,
    borderRadius: 10,
    backgroundColor: '#000',
  },

  // Diagnostics
  diagCard: {
    backgroundColor: COLORS.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 10,
  },
  diagHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  diagShare: {
    color: COLORS.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  diagList: {
    gap: 4,
  },
  diagLine: {
    fontFamily: 'Menlo',
    fontSize: 11,
    lineHeight: 15,
    color: COLORS.textSecondary,
  },
  disconnectText: {
    color: COLORS.textMuted,
    fontSize: 13,
  },
});
