import { create } from 'zustand';
import { hasStreamListeners, publishStreamData } from '@/core/stream-bus';
import { stripAnsi } from '../utils/ansi';
import type {
  ChannelBuffer,
  LogLine,
  RawHexBuffer,
  RecordingConfig,
  RecordingStatus,
  RttConnectionStatus,
  RttDataChunk,
  RttSessionState,
  RttStreamEvent,
  RttTransportConfig,
} from '../types';

export const MAX_LINES_PER_CHANNEL = 100_000;
export const MAX_HEX_BYTES_PER_CHANNEL = 64 * 1024;
export const MAX_COMMAND_HISTORY = 100;

export function createDefaultTransportConfig(): RttTransportConfig {
  return {
    kind: 'mock',
    interval_ms: 250,
    burst_lines: 1,
    with_ansi: true,
  };
}

export function createDefaultRecordingConfig(outputDir = ''): RecordingConfig {
  return {
    output_dir: outputDir,
    filename_prefix: null,
    format: 'plain_log',
    strip_ansi: true,
    include_timestamp: true,
    channels_filter: null,
    max_file_size_mb: 50,
    auto_record_on_connect: false,
  };
}

export function createEmptyRecordingStatus(sessionId: string): RecordingStatus {
  return {
    session_id: sessionId,
    is_recording: false,
    current_file_path: null,
    bytes_written: 0,
    lines_written: 0,
    part_index: 0,
    error: null,
  };
}

export function createEmptyChannelBuffer(): ChannelBuffer {
  return {
    lines: [],
    partialLine: null,
    evictedCount: 0,
    nextLineId: 1,
    unreadActivity: 0,
  };
}

export function createEmptyHexBuffer(): RawHexBuffer {
  return {
    bytes: new Uint8Array(0),
    baseOffset: 0,
    totalBytes: 0,
  };
}

function createDefaultSession(
  sessionId: string,
  config?: RttTransportConfig
): RttSessionState {
  const cfg = config ?? createDefaultTransportConfig();
  return {
    sessionId,
    status: 'disconnected',
    targetLabel: formatTargetLabel(cfg),
    config: cfg,
    upChannels: [{ number: 0, name: 'Terminal', buffer_size: null }],
    downChannels: [{ number: 0, name: 'Terminal', buffer_size: null }],
    controlBlockAddr: null,
    activeChannel: 0,
    channelBuffers: {
      0: createEmptyChannelBuffer(),
    },
    rawHexChunks: {
      0: createEmptyHexBuffer(),
    },
    recording: createEmptyRecordingStatus(sessionId),
    recordingConfig: createDefaultRecordingConfig(),
    stats: {
      rx_bytes_per_sec: 0,
      total_rx_bytes: 0,
      dropped_chunks: 0,
    },
    lastError: null,
    commandHistory: [],
  };
}

export function formatTargetLabel(config: RttTransportConfig): string {
  switch (config.kind) {
    case 'probe_rs':
      return `${config.chip || 'Target'} (${config.protocol.toUpperCase()} ${config.speed_khz}kHz)`;
    case 'tcp':
      return `TCP ${config.host}:${config.port}`;
    case 'mock':
      return `Mock (${config.interval_ms}ms)`;
  }
}

function appendChunkToBuffer(
  existing: ChannelBuffer,
  chunk: RttDataChunk,
  isActiveChannel: boolean
): ChannelBuffer {
  let partial = existing.partialLine;
  let nextLineId = existing.nextLineId;
  const newLines: LogLine[] = [];

  const text = chunk.text;
  if (text.length > 0) {
    // Normalize \r\n -> \n and standalone \r -> \n? Keep splitting carefully on \r\n or \n
    let start = 0;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '\n') {
        let segment = text.slice(start, i);
        if (segment.endsWith('\r')) {
          segment = segment.slice(0, -1);
        }
        const combined = partial ? partial.text + segment : segment;
        // Handle trailing \r carried from previous partial chunk
        const cleaned = combined.endsWith('\r') ? combined.slice(0, -1) : combined;
        const line: LogLine = {
          id: partial ? partial.id : nextLineId++,
          timestamp_ms: partial ? partial.timestamp_ms : chunk.timestamp_ms,
          channel: chunk.channel,
          text: cleaned,
          plain: stripAnsi(cleaned),
        };
        newLines.push(line);
        partial = null;
        start = i + 1;
      }
    }

    if (start < text.length) {
      const remainder = text.slice(start);
      const combined = partial ? partial.text + remainder : remainder;
      partial = {
        id: partial ? partial.id : nextLineId++,
        timestamp_ms: partial ? partial.timestamp_ms : chunk.timestamp_ms,
        channel: chunk.channel,
        text: combined,
        plain: stripAnsi(combined),
        isPartial: true,
      };
    }
  }

  let lines = existing.lines;
  let evictedCount = existing.evictedCount;

  if (newLines.length > 0) {
    const mergedLen = lines.length + newLines.length;
    if (mergedLen <= MAX_LINES_PER_CHANNEL) {
      lines = lines.concat(newLines);
    } else {
      const overflow = mergedLen - MAX_LINES_PER_CHANNEL;
      evictedCount += overflow;
      if (overflow >= lines.length) {
        lines = newLines.slice(newLines.length - MAX_LINES_PER_CHANNEL);
      } else {
        lines = lines.slice(overflow).concat(newLines);
      }
    }
  }

  return {
    lines,
    partialLine: partial,
    evictedCount,
    nextLineId,
    unreadActivity: isActiveChannel
      ? 0
      : existing.unreadActivity + Math.max(1, newLines.length),
  };
}

function appendRawBytes(existing: RawHexBuffer, incoming: number[]): RawHexBuffer {
  if (!incoming || incoming.length === 0) return existing;
  const totalBytes = existing.totalBytes + incoming.length;
  const combinedLen = existing.bytes.length + incoming.length;

  if (combinedLen <= MAX_HEX_BYTES_PER_CHANNEL) {
    const next = new Uint8Array(combinedLen);
    next.set(existing.bytes, 0);
    next.set(incoming, existing.bytes.length);
    return {
      bytes: next,
      baseOffset: existing.baseOffset,
      totalBytes,
    };
  }

  if (incoming.length >= MAX_HEX_BYTES_PER_CHANNEL) {
    const startIdx = incoming.length - MAX_HEX_BYTES_PER_CHANNEL;
    const next = new Uint8Array(incoming.slice(startIdx));
    return {
      bytes: next,
      baseOffset: totalBytes - MAX_HEX_BYTES_PER_CHANNEL,
      totalBytes,
    };
  }

  const drop = combinedLen - MAX_HEX_BYTES_PER_CHANNEL;
  const next = new Uint8Array(MAX_HEX_BYTES_PER_CHANNEL);
  next.set(existing.bytes.subarray(drop), 0);
  next.set(incoming, existing.bytes.length - drop);
  return {
    bytes: next,
    baseOffset: existing.baseOffset + drop,
    totalBytes,
  };
}

export interface RttSessionStore {
  sessions: Record<string, RttSessionState>;
  ensureSession: (sessionId: string, config?: RttTransportConfig) => RttSessionState;
  handleStreamEvent: (sessionId: string, event: RttStreamEvent) => void;
  setActiveChannel: (sessionId: string, channel: number) => void;
  clearChannel: (sessionId: string, channel: number) => void;
  addCommandHistory: (sessionId: string, command: string) => void;
  updateConfig: (sessionId: string, config: RttTransportConfig) => void;
  updateRecordingConfig: (sessionId: string, config: RecordingConfig) => void;
  setRecordingStatus: (sessionId: string, recording: RecordingStatus) => void;
  setStatus: (
    sessionId: string,
    status: RttConnectionStatus,
    message?: string | null
  ) => void;
  setError: (sessionId: string, error: string | null) => void;
  removeSession: (sessionId: string) => void;
}

export const useRttSessionStore = create<RttSessionStore>((set, get) => ({
  sessions: {},

  ensureSession: (sessionId, config) => {
    const existing = get().sessions[sessionId];
    if (existing) return existing;
    const created = createDefaultSession(sessionId, config);
    set((state) => ({
      sessions: {
        ...state.sessions,
        [sessionId]: created,
      },
    }));
    return created;
  },

  handleStreamEvent: (sessionId, event) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);

      switch (event.event) {
        case 'connected': {
          const info = event.data;
          const upChannels =
            info.up_channels.length > 0
              ? info.up_channels
              : [{ number: 0, name: 'Terminal', buffer_size: null }];
          const channelBuffers = { ...current.channelBuffers };
          const rawHexChunks = { ...current.rawHexChunks };
          for (const ch of upChannels) {
            if (!channelBuffers[ch.number]) {
              channelBuffers[ch.number] = createEmptyChannelBuffer();
            }
            if (!rawHexChunks[ch.number]) {
              rawHexChunks[ch.number] = createEmptyHexBuffer();
            }
          }
          const activeChannel = upChannels.some((c) => c.number === current.activeChannel)
            ? current.activeChannel
            : upChannels[0].number;

          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                status: 'connected',
                targetLabel: info.target_label,
                upChannels,
                downChannels: info.down_channels,
                controlBlockAddr: info.control_block_addr ?? null,
                activeChannel,
                channelBuffers,
                rawHexChunks,
                lastError: null,
              },
            },
          };
        }

        case 'data_batch': {
          const chunks = event.data.chunks;
          if (!chunks || chunks.length === 0) return state;

          const nextBuffers = { ...current.channelBuffers };
          const nextHex = { ...current.rawHexChunks };
          let nextUpChannels = current.upChannels;
          let addedChannel = false;

          for (const chunk of chunks) {
            const ch = chunk.channel;
            const prevBuf = nextBuffers[ch] ?? createEmptyChannelBuffer();
            nextBuffers[ch] = appendChunkToBuffer(
              prevBuf,
              chunk,
              ch === current.activeChannel
            );

            if (chunk.bytes && chunk.bytes.length > 0) {
              const prevHex = nextHex[ch] ?? createEmptyHexBuffer();
              nextHex[ch] = appendRawBytes(prevHex, chunk.bytes);
            }

            if (hasStreamListeners()) {
              publishStreamData({
                sourceType: 'rtt',
                sessionId,
                channel: ch,
                timestampMs: chunk.timestamp_ms,
                bytes: new Uint8Array(chunk.bytes),
                text: chunk.text,
              });
            }

            if (!nextUpChannels.some((c) => c.number === ch)) {
              if (!addedChannel) {
                nextUpChannels = [...nextUpChannels];
                addedChannel = true;
              }
              nextUpChannels.push({
                number: ch,
                name: `CH ${ch}`,
                buffer_size: null,
              });
            }
          }

          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                upChannels: nextUpChannels,
                channelBuffers: nextBuffers,
                rawHexChunks: nextHex,
              },
            },
          };
        }

        case 'recording_status': {
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                recording: event.data,
              },
            },
          };
        }

        case 'stats': {
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                stats: {
                  rx_bytes_per_sec: event.data.rx_bytes_per_sec,
                  total_rx_bytes: event.data.total_rx_bytes,
                  dropped_chunks: event.data.dropped_chunks,
                },
              },
            },
          };
        }

        case 'status_changed': {
          const nextStatus = event.data.status;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                status: nextStatus,
                lastError:
                  nextStatus === 'error'
                    ? event.data.message ?? current.lastError
                    : nextStatus === 'connected'
                      ? null
                      : current.lastError,
              },
            },
          };
        }

        case 'error': {
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                lastError: `[${event.data.code}] ${event.data.message}`,
              },
            },
          };
        }
      }
    });
  },

  setActiveChannel: (sessionId, channel) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      const buf = current.channelBuffers[channel] ?? createEmptyChannelBuffer();
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            activeChannel: channel,
            channelBuffers: {
              ...current.channelBuffers,
              [channel]: {
                ...buf,
                unreadActivity: 0,
              },
            },
          },
        },
      };
    });
  },

  clearChannel: (sessionId, channel) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            channelBuffers: {
              ...current.channelBuffers,
              [channel]: createEmptyChannelBuffer(),
            },
            rawHexChunks: {
              ...current.rawHexChunks,
              [channel]: createEmptyHexBuffer(),
            },
          },
        },
      };
    });
  },

  addCommandHistory: (sessionId, command) => {
    const trimmed = command;
    if (!trimmed) return;
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      const deduped = current.commandHistory.filter((c) => c !== trimmed);
      deduped.push(trimmed);
      const bounded =
        deduped.length > MAX_COMMAND_HISTORY
          ? deduped.slice(deduped.length - MAX_COMMAND_HISTORY)
          : deduped;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            commandHistory: bounded,
          },
        },
      };
    });
  },

  updateConfig: (sessionId, config) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId, config);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            config,
            targetLabel:
              current.status === 'connected' ? current.targetLabel : formatTargetLabel(config),
          },
        },
      };
    });
  },

  updateRecordingConfig: (sessionId, recordingConfig) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            recordingConfig,
          },
        },
      };
    });
  },

  setRecordingStatus: (sessionId, recording) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            recording,
          },
        },
      };
    });
  },

  setStatus: (sessionId, status, message) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            status,
            lastError: message !== undefined ? message : current.lastError,
          },
        },
      };
    });
  },

  setError: (sessionId, error) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            lastError: error,
          },
        },
      };
    });
  },

  removeSession: (sessionId) => {
    set((state) => {
      if (!(sessionId in state.sessions)) return state;
      const next = { ...state.sessions };
      delete next[sessionId];
      return { sessions: next };
    });
  },
}));
