import type { FrameChecksumMode } from '@/tools/serial/types';

export const MAX_WAVEFORM_CHANNELS = 16;

export const WAVEFORM_HISTORY_OPTIONS = [2000, 5000, 10000, 50000] as const;
export type WaveformHistoryOption = (typeof WAVEFORM_HISTORY_OPTIONS)[number];

export type WaveformSource =
  | { kind: 'mock' }
  | { kind: 'serial'; sessionId: string }
  | { kind: 'rtt'; sessionId: string; channel: number };

export type WaveformProtocol = 'firewater' | 'justfloat' | 'custom_frame';

export type CustomFrameFieldType =
  | 'u8'
  | 'i8'
  | 'u16_le'
  | 'u16_be'
  | 'i16_le'
  | 'i16_be'
  | 'u32_le'
  | 'i32_le'
  | 'f32_le'
  | 'f32_be';

export interface CustomFrameFieldDef {
  id: string;
  name: string;
  offset: number;
  type: CustomFrameFieldType;
  scale: number;
  bias: number;
}

export interface CustomFrameConfig {
  headerHex: string;
  totalLength: number;
  checksumMode: FrameChecksumMode;
  checksumSkipBytes: number;
  fields: CustomFrameFieldDef[];
}

export interface WaveformChannelMeta {
  index: number;
  name: string;
  color: string;
  visible: boolean;
  min: number;
  max: number;
  avg: number;
  last: number;
  hasData: boolean;
}

export interface WaveformTunerItem {
  id: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  template: string;
  targetKey: string;
  live?: boolean;
}

export interface WaveformParsedSample {
  values: (number | null)[];
  names?: string[];
  timestampMs?: number;
}

export interface WaveformSessionState {
  sessionId: string;
  source: WaveformSource;
  protocol: WaveformProtocol;
  customConfig: CustomFrameConfig;
  maxPoints: WaveformHistoryOption;
  paused: boolean;
  channels: WaveformChannelMeta[];
  /** Ring buffers: one Float64Array of length `maxPoints` per channel */
  channelBuffers: Float64Array[];
  /** Timestamps in ms ring buffer of length `maxPoints` */
  timestamps: Float64Array;
  /** Next write index in `[0, maxPoints)` */
  headIndex: number;
  /** Number of valid samples stored `[0, maxPoints]` */
  sampleCount: number;
  /** Monotonic total samples received since last clear */
  totalReceived: number;
  /** Monotonic mutation version for canvas rAF invalidation */
  dataVersion: number;
  /** Estimated sample rate in Hz */
  sampleRateHz: number;
  /** Viewport start index in logical chronological order `[0, sampleCount)` */
  viewStart: number;
  /** Viewport end index (exclusive) in logical chronological order `(viewStart, sampleCount]` */
  viewEnd: number;
  /** When true, live pushes keep viewport pinned to the latest tail */
  followLive: boolean;
  /** Whether Y axis auto-scales to visible samples */
  yAuto: boolean;
  yMin: number;
  yMax: number;
  /** Dual measurement cursors */
  cursorEnabled: boolean;
  /** Cursor A logical index in `[0, sampleCount)` */
  cursorA: number;
  /** Cursor B logical index in `[0, sampleCount)` */
  cursorB: number;
  /** Parameter tuner sliders */
  tunerItems: WaveformTunerItem[];
  tunerExpanded: boolean;
}

export const WAVEFORM_COLORS: readonly string[] = [
  '#38bdf8', // sky
  '#f43f5e', // rose
  '#22c55e', // emerald
  '#f59e0b', // amber
  '#a78bfa', // violet
  '#2dd4bf', // teal
  '#fb7185', // pink
  '#facc15', // yellow
  '#60a5fa', // blue
  '#fb923c', // orange
  '#4ade80', // green
  '#c084fc', // purple
  '#22d3ee', // cyan
  '#e879f9', // fuchsia
  '#a3e635', // lime
  '#94a3b8', // slate
] as const;

export const CUSTOM_FRAME_FIELD_TYPES: readonly CustomFrameFieldType[] = [
  'u8',
  'i8',
  'u16_le',
  'u16_be',
  'i16_le',
  'i16_be',
  'u32_le',
  'i32_le',
  'f32_le',
  'f32_be',
] as const;

export function getCustomFrameFieldSize(type: CustomFrameFieldType): number {
  switch (type) {
    case 'u8':
    case 'i8':
      return 1;
    case 'u16_le':
    case 'u16_be':
    case 'i16_le':
    case 'i16_be':
      return 2;
    case 'u32_le':
    case 'i32_le':
    case 'f32_le':
    case 'f32_be':
      return 4;
  }
}

export const DEFAULT_CUSTOM_FRAME_CONFIG: CustomFrameConfig = {
  headerHex: 'AA 55',
  totalLength: 16,
  checksumMode: 'crc16_modbus_le',
  checksumSkipBytes: 0,
  fields: [
    { id: 'f1', name: 'ch0', offset: 2, type: 'f32_le', scale: 1, bias: 0 },
    { id: 'f2', name: 'ch1', offset: 6, type: 'f32_le', scale: 1, bias: 0 },
    { id: 'f3', name: 'ch2', offset: 10, type: 'f32_le', scale: 1, bias: 0 },
  ],
};
