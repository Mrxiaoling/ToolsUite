import { create } from 'zustand';
import {
  DEFAULT_CUSTOM_FRAME_CONFIG,
  MAX_WAVEFORM_CHANNELS,
  WAVEFORM_COLORS,
  type CustomFrameConfig,
  type WaveformChannelMeta,
  type WaveformHistoryOption,
  type WaveformParsedSample,
  type WaveformProtocol,
  type WaveformSessionState,
  type WaveformSource,
  type WaveformTunerItem,
} from '../types';

export const DEFAULT_MAX_POINTS: WaveformHistoryOption = 5000;

function createDefaultChannels(): WaveformChannelMeta[] {
  return Array.from({ length: MAX_WAVEFORM_CHANNELS }, (_, index) => ({
    index,
    name: `CH${index}`,
    color: WAVEFORM_COLORS[index % WAVEFORM_COLORS.length],
    visible: true,
    min: Number.POSITIVE_INFINITY,
    max: Number.NEGATIVE_INFINITY,
    avg: 0,
    last: Number.NaN,
    hasData: false,
  }));
}

function createEmptyBuffers(maxPoints: number): {
  channelBuffers: Float64Array[];
  timestamps: Float64Array;
} {
  const channelBuffers = Array.from({ length: MAX_WAVEFORM_CHANNELS }, () => {
    const arr = new Float64Array(maxPoints);
    arr.fill(Number.NaN);
    return arr;
  });
  const timestamps = new Float64Array(maxPoints);
  return { channelBuffers, timestamps };
}

function createDefaultTunerItems(): WaveformTunerItem[] {
  return [
    {
      id: 'tuner-kp',
      label: 'Kp',
      min: 0,
      max: 10,
      step: 0.05,
      value: 1.2,
      template: 'kp={{val}}\\r\\n',
      targetKey: '',
      live: false,
    },
    {
      id: 'tuner-ki',
      label: 'Ki',
      min: 0,
      max: 2,
      step: 0.01,
      value: 0.15,
      template: 'ki={{val}}\\r\\n',
      targetKey: '',
      live: false,
    },
    {
      id: 'tuner-kd',
      label: 'Kd',
      min: 0,
      max: 1,
      step: 0.005,
      value: 0.05,
      template: 'kd={{val}}\\r\\n',
      targetKey: '',
      live: false,
    },
  ];
}

function createDefaultSession(sessionId: string): WaveformSessionState {
  const maxPoints = DEFAULT_MAX_POINTS;
  const { channelBuffers, timestamps } = createEmptyBuffers(maxPoints);
  return {
    sessionId,
    source: { kind: 'mock' },
    protocol: 'firewater',
    customConfig: {
      ...DEFAULT_CUSTOM_FRAME_CONFIG,
      fields: DEFAULT_CUSTOM_FRAME_CONFIG.fields.map((f) => ({ ...f })),
    },
    maxPoints,
    paused: false,
    channels: createDefaultChannels(),
    channelBuffers,
    timestamps,
    headIndex: 0,
    sampleCount: 0,
    totalReceived: 0,
    dataVersion: 0,
    sampleRateHz: 0,
    viewStart: 0,
    viewEnd: 0,
    followLive: true,
    yAuto: true,
    yMin: -2,
    yMax: 2,
    cursorEnabled: false,
    cursorA: 0,
    cursorB: 0,
    tunerItems: createDefaultTunerItems(),
    tunerExpanded: false,
  };
}

/**
 * Convert logical chronological index `0 <= logicalIdx < sampleCount`
 * to physical ring-buffer index.
 */
export function logicalToRingIndex(
  logicalIdx: number,
  headIndex: number,
  sampleCount: number,
  maxPoints: number
): number {
  const start = sampleCount < maxPoints ? 0 : headIndex;
  return (start + logicalIdx) % maxPoints;
}

/**
 * Read a single channel value at logical chronological index.
 */
export function readSampleAt(
  session: WaveformSessionState,
  channel: number,
  logicalIdx: number
): number {
  if (logicalIdx < 0 || logicalIdx >= session.sampleCount) return Number.NaN;
  const ringIdx = logicalToRingIndex(
    logicalIdx,
    session.headIndex,
    session.sampleCount,
    session.maxPoints
  );
  return session.channelBuffers[channel][ringIdx];
}

/**
 * Read a timestamp (ms) at logical chronological index.
 */
export function readTimestampAt(
  session: WaveformSessionState,
  logicalIdx: number
): number {
  if (logicalIdx < 0 || logicalIdx >= session.sampleCount) return 0;
  const ringIdx = logicalToRingIndex(
    logicalIdx,
    session.headIndex,
    session.sampleCount,
    session.maxPoints
  );
  return session.timestamps[ringIdx];
}

/**
 * Extract visible/active channels in chronological order for CSV export.
 */
export function extractRowsForExport(session: WaveformSessionState): {
  headers: string[];
  rows: number[][];
  timestampsMs: number[];
} {
  const activeChannels = session.channels.filter((ch) => ch.hasData && ch.visible);
  const channelsToExport =
    activeChannels.length > 0
      ? activeChannels
      : session.channels.filter((ch) => ch.hasData);

  const headers = channelsToExport.map((ch) => ch.name);
  const count = session.sampleCount;
  const rows: number[][] = new Array(count);
  const timestampsMs: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const ringIdx = logicalToRingIndex(
      i,
      session.headIndex,
      count,
      session.maxPoints
    );
    timestampsMs[i] = Math.round(session.timestamps[ringIdx]);
    const row = new Array<number>(channelsToExport.length);
    for (let c = 0; c < channelsToExport.length; c++) {
      const v = session.channelBuffers[channelsToExport[c].index][ringIdx];
      row[c] = Number.isFinite(v) ? v : 0;
    }
    rows[i] = row;
  }

  return { headers, rows, timestampsMs };
}

interface InternalStatsTracker {
  sums: Float64Array;
  counts: Uint32Array;
  customNamed: boolean[];
  rateWindowStartMs: number;
  rateWindowSamples: number;
}

const trackers = new Map<string, InternalStatsTracker>();

function getTracker(sessionId: string): InternalStatsTracker {
  let t = trackers.get(sessionId);
  if (!t) {
    t = {
      sums: new Float64Array(MAX_WAVEFORM_CHANNELS),
      counts: new Uint32Array(MAX_WAVEFORM_CHANNELS),
      customNamed: new Array(MAX_WAVEFORM_CHANNELS).fill(false),
      rateWindowStartMs: 0,
      rateWindowSamples: 0,
    };
    trackers.set(sessionId, t);
  }
  return t;
}

function resetTracker(sessionId: string, preserveNames = false): void {
  const t = getTracker(sessionId);
  t.sums.fill(0);
  t.counts.fill(0);
  t.rateWindowStartMs = 0;
  t.rateWindowSamples = 0;
  if (!preserveNames) {
    t.customNamed.fill(false);
  }
}

export interface WaveformStoreState {
  sessions: Record<string, WaveformSessionState>;
  ensureSession: (sessionId: string) => void;
  removeSession: (sessionId: string) => void;
  setSource: (sessionId: string, source: WaveformSource) => void;
  setProtocol: (sessionId: string, protocol: WaveformProtocol) => void;
  setCustomConfig: (sessionId: string, config: CustomFrameConfig) => void;
  setMaxPoints: (sessionId: string, maxPoints: WaveformHistoryOption) => void;
  setPaused: (sessionId: string, paused: boolean) => void;
  pushSample: (
    sessionId: string,
    values: (number | null)[],
    timestampMs?: number,
    names?: string[]
  ) => void;
  pushSamplesBatch: (sessionId: string, samples: WaveformParsedSample[]) => void;
  clearData: (sessionId: string) => void;
  renameChannel: (sessionId: string, index: number, name: string) => void;
  toggleChannelVisible: (sessionId: string, index: number) => void;
  setAllChannelsVisible: (sessionId: string, visible: boolean) => void;
  cycleChannelColor: (sessionId: string, index: number) => void;
  setYAuto: (sessionId: string, yAuto: boolean) => void;
  setYBounds: (sessionId: string, yMin: number, yMax: number) => void;
  setViewport: (
    sessionId: string,
    viewStart: number,
    viewEnd: number,
    followLive: boolean
  ) => void;
  resetView: (sessionId: string) => void;
  setCursorEnabled: (sessionId: string, enabled: boolean) => void;
  setCursorPositions: (
    sessionId: string,
    cursorA: number,
    cursorB: number
  ) => void;
  addTunerItem: (sessionId: string, item?: Partial<WaveformTunerItem>) => void;
  updateTunerItem: (
    sessionId: string,
    id: string,
    patch: Partial<WaveformTunerItem>
  ) => void;
  removeTunerItem: (sessionId: string, id: string) => void;
  setTunerExpanded: (sessionId: string, expanded: boolean) => void;
}

function applyBatchInPlace(
  session: WaveformSessionState,
  samples: WaveformParsedSample[]
): boolean {
  if (session.paused || samples.length === 0) return false;

  const tracker = getTracker(session.sessionId);
  const { channelBuffers, timestamps, channels, maxPoints } = session;
  let { headIndex, sampleCount, totalReceived, sampleRateHz } = session;
  const nowFallback = Date.now();
  const prevSpan = Math.max(10, session.viewEnd - session.viewStart);

  for (let s = 0; s < samples.length; s++) {
    const sample = samples[s];
    const ts = sample.timestampMs ?? nowFallback;
    const isOverwriting = sampleCount === maxPoints;

    // Subtract overwritten sample from rolling average sums
    if (isOverwriting) {
      for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
        const oldVal = channelBuffers[ch][headIndex];
        if (Number.isFinite(oldVal) && tracker.counts[ch] > 0) {
          tracker.sums[ch] -= oldVal;
          tracker.counts[ch] -= 1;
        }
      }
    }

    timestamps[headIndex] = ts;

    const len = Math.min(sample.values.length, MAX_WAVEFORM_CHANNELS);
    for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
      const raw = ch < len ? sample.values[ch] : null;
      const val = raw !== null && Number.isFinite(raw) ? raw : Number.NaN;
      channelBuffers[ch][headIndex] = val;

      if (sample.names && sample.names[ch] && !tracker.customNamed[ch]) {
        channels[ch].name = sample.names[ch];
      }

      if (Number.isFinite(val)) {
        const meta = channels[ch];
        meta.hasData = true;
        meta.last = val;
        if (val < meta.min) meta.min = val;
        if (val > meta.max) meta.max = val;
        tracker.sums[ch] += val;
        tracker.counts[ch] += 1;
        meta.avg = tracker.sums[ch] / tracker.counts[ch];
      }
    }

    headIndex = (headIndex + 1) % maxPoints;
    if (sampleCount < maxPoints) {
      sampleCount++;
    }
    totalReceived++;

    // Sample rate estimation
    if (tracker.rateWindowStartMs === 0) {
      tracker.rateWindowStartMs = ts;
      tracker.rateWindowSamples = 1;
    } else {
      tracker.rateWindowSamples++;
      const dt = ts - tracker.rateWindowStartMs;
      if (dt >= 500) {
        const instant = ((tracker.rateWindowSamples - 1) * 1000) / dt;
        sampleRateHz =
          sampleRateHz > 0 ? sampleRateHz * 0.6 + instant * 0.4 : instant;
        tracker.rateWindowStartMs = ts;
        tracker.rateWindowSamples = 1;
      }
    }
  }

  session.headIndex = headIndex;
  session.sampleCount = sampleCount;
  session.totalReceived = totalReceived;
  session.sampleRateHz = sampleRateHz;
  session.dataVersion += 1;

  if (session.followLive) {
    session.viewEnd = sampleCount;
    session.viewStart = Math.max(0, sampleCount - Math.max(prevSpan, sampleCount < 500 ? sampleCount : prevSpan));
    if (session.viewStart === 0 && sampleCount <= 500) {
      session.viewStart = 0;
    }
    // Keep initial window sensible: show all until we reach 500 pts unless zoomed
    if (prevSpan <= 10 || session.viewEnd - session.viewStart < 2) {
      session.viewStart = 0;
      session.viewEnd = sampleCount;
    }
  } else {
    // Shift frozen view window when ring buffer rotates
    if (sampleCount === maxPoints) {
      const shift = samples.length;
      session.viewStart = Math.max(0, session.viewStart - shift);
      session.viewEnd = Math.max(session.viewStart + 2, session.viewEnd - shift);
    }
  }

  return true;
}

export const useWaveformStore = create<WaveformStoreState>((set) => ({
  sessions: {},

  ensureSession: (sessionId) =>
    set((state) => {
      if (state.sessions[sessionId]) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: createDefaultSession(sessionId),
        },
      };
    }),

  removeSession: (sessionId) =>
    set((state) => {
      if (!state.sessions[sessionId]) return state;
      trackers.delete(sessionId);
      const next = { ...state.sessions };
      delete next[sessionId];
      return { sessions: next };
    }),

  setSource: (sessionId, source) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, source },
        },
      };
    }),

  setProtocol: (sessionId, protocol) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, protocol },
        },
      };
    }),

  setCustomConfig: (sessionId, customConfig) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, customConfig },
        },
      };
    }),

  setMaxPoints: (sessionId, maxPoints) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      if (existing.maxPoints === maxPoints) return state;

      // Preserve most recent points when resizing ring buffer
      const copyCount = Math.min(existing.sampleCount, maxPoints);
      const startLogical = existing.sampleCount - copyCount;
      const { channelBuffers, timestamps } = createEmptyBuffers(maxPoints);

      const tracker = getTracker(sessionId);
      tracker.sums.fill(0);
      tracker.counts.fill(0);

      const channels = existing.channels.map((c) => ({
        ...c,
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
        avg: 0,
        last: Number.NaN,
        hasData: false,
      }));

      for (let i = 0; i < copyCount; i++) {
        const oldRing = logicalToRingIndex(
          startLogical + i,
          existing.headIndex,
          existing.sampleCount,
          existing.maxPoints
        );
        timestamps[i] = existing.timestamps[oldRing];
        for (let ch = 0; ch < MAX_WAVEFORM_CHANNELS; ch++) {
          const val = existing.channelBuffers[ch][oldRing];
          channelBuffers[ch][i] = val;
          if (Number.isFinite(val)) {
            const meta = channels[ch];
            meta.hasData = true;
            meta.last = val;
            if (val < meta.min) meta.min = val;
            if (val > meta.max) meta.max = val;
            tracker.sums[ch] += val;
            tracker.counts[ch] += 1;
            meta.avg = tracker.sums[ch] / tracker.counts[ch];
          }
        }
      }

      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            maxPoints,
            channelBuffers,
            timestamps,
            channels,
            headIndex: copyCount % maxPoints,
            sampleCount: copyCount,
            viewStart: 0,
            viewEnd: copyCount,
            followLive: true,
            cursorA: Math.min(existing.cursorA, Math.max(0, copyCount - 1)),
            cursorB: Math.min(existing.cursorB, Math.max(0, copyCount - 1)),
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  setPaused: (sessionId, paused) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, paused },
        },
      };
    }),

  pushSample: (sessionId, values, timestampMs, names) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      if (existing.paused) return state;
      const updated: WaveformSessionState = {
        ...existing,
        channels: existing.channels.map((c) => ({ ...c })),
      };
      const changed = applyBatchInPlace(updated, [{ values, timestampMs, names }]);
      if (!changed) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: updated,
        },
      };
    }),

  pushSamplesBatch: (sessionId, samples) =>
    set((state) => {
      if (samples.length === 0) return state;
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      if (existing.paused) return state;
      const updated: WaveformSessionState = {
        ...existing,
        channels: existing.channels.map((c) => ({ ...c })),
      };
      const changed = applyBatchInPlace(updated, samples);
      if (!changed) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: updated,
        },
      };
    }),

  clearData: (sessionId) =>
    set((state) => {
      const existing = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      resetTracker(sessionId, false);
      const { channelBuffers, timestamps } = createEmptyBuffers(existing.maxPoints);
      const channels = existing.channels.map((ch, idx) => ({
        ...ch,
        name: `CH${idx}`,
        min: Number.POSITIVE_INFINITY,
        max: Number.NEGATIVE_INFINITY,
        avg: 0,
        last: Number.NaN,
        hasData: false,
      }));
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            channelBuffers,
            timestamps,
            channels,
            headIndex: 0,
            sampleCount: 0,
            totalReceived: 0,
            sampleRateHz: 0,
            viewStart: 0,
            viewEnd: 0,
            followLive: true,
            cursorA: 0,
            cursorB: 0,
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  renameChannel: (sessionId, index, name) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing || index < 0 || index >= MAX_WAVEFORM_CHANNELS) return state;
      const trimmed = name.trim();
      if (!trimmed) return state;
      const tracker = getTracker(sessionId);
      tracker.customNamed[index] = true;
      const channels = existing.channels.map((ch, idx) =>
        idx === index ? { ...ch, name: trimmed } : ch
      );
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, channels, dataVersion: existing.dataVersion + 1 },
        },
      };
    }),

  toggleChannelVisible: (sessionId, index) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing || index < 0 || index >= MAX_WAVEFORM_CHANNELS) return state;
      const channels = existing.channels.map((ch, idx) =>
        idx === index ? { ...ch, visible: !ch.visible } : ch
      );
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, channels, dataVersion: existing.dataVersion + 1 },
        },
      };
    }),

  setAllChannelsVisible: (sessionId, visible) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      const channels = existing.channels.map((ch) => ({ ...ch, visible }));
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, channels, dataVersion: existing.dataVersion + 1 },
        },
      };
    }),

  cycleChannelColor: (sessionId, index) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing || index < 0 || index >= MAX_WAVEFORM_CHANNELS) return state;
      const current = existing.channels[index].color;
      const curIdx = WAVEFORM_COLORS.indexOf(current);
      const nextColor = WAVEFORM_COLORS[(curIdx + 1) % WAVEFORM_COLORS.length];
      const channels = existing.channels.map((ch, idx) =>
        idx === index ? { ...ch, color: nextColor } : ch
      );
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, channels, dataVersion: existing.dataVersion + 1 },
        },
      };
    }),

  setYAuto: (sessionId, yAuto) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, yAuto, dataVersion: existing.dataVersion + 1 },
        },
      };
    }),

  setYBounds: (sessionId, yMin, yMax) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing || !Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
        return state;
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            yAuto: false,
            yMin,
            yMax,
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  setViewport: (sessionId, viewStart, viewEnd, followLive) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      const count = existing.sampleCount;
      const clampedStart = Math.max(0, Math.min(viewStart, Math.max(0, count - 2)));
      const clampedEnd = Math.max(clampedStart + Math.min(2, count), Math.min(viewEnd, count));
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            viewStart: clampedStart,
            viewEnd: clampedEnd,
            followLive,
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  resetView: (sessionId) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            viewStart: 0,
            viewEnd: existing.sampleCount,
            followLive: true,
            yAuto: true,
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  setCursorEnabled: (sessionId, enabled) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      let cursorA = existing.cursorA;
      let cursorB = existing.cursorB;
      if (enabled && existing.sampleCount > 1 && cursorA === cursorB) {
        const span = Math.max(1, existing.viewEnd - existing.viewStart);
        cursorA = Math.round(existing.viewStart + span * 0.28);
        cursorB = Math.round(existing.viewStart + span * 0.72);
      }
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            cursorEnabled: enabled,
            cursorA,
            cursorB,
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  setCursorPositions: (sessionId, cursorA, cursorB) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      const maxIdx = Math.max(0, existing.sampleCount - 1);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            cursorA: Math.max(0, Math.min(maxIdx, cursorA)),
            cursorB: Math.max(0, Math.min(maxIdx, cursorB)),
            dataVersion: existing.dataVersion + 1,
          },
        },
      };
    }),

  addTunerItem: (sessionId, item) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      const idx = existing.tunerItems.length + 1;
      const created: WaveformTunerItem = {
        id: item?.id ?? `tuner-${Date.now()}-${idx}`,
        label: item?.label ?? `P${idx}`,
        min: item?.min ?? 0,
        max: item?.max ?? 100,
        step: item?.step ?? 1,
        value: item?.value ?? 0,
        template: item?.template ?? `p${idx}={{val}}\\r\\n`,
        targetKey: item?.targetKey ?? '',
        live: item?.live ?? false,
      };
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            tunerItems: [...existing.tunerItems, created],
            tunerExpanded: true,
          },
        },
      };
    }),

  updateTunerItem: (sessionId, id, patch) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            tunerItems: existing.tunerItems.map((it) =>
              it.id === id ? { ...it, ...patch } : it
            ),
          },
        },
      };
    }),

  removeTunerItem: (sessionId, id) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...existing,
            tunerItems: existing.tunerItems.filter((it) => it.id !== id),
          },
        },
      };
    }),

  setTunerExpanded: (sessionId, tunerExpanded) =>
    set((state) => {
      const existing = state.sessions[sessionId];
      if (!existing) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: { ...existing, tunerExpanded },
        },
      };
    }),
}));
