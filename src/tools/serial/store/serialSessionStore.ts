import { create } from 'zustand';
import { hasStreamListeners, publishStreamData } from '@/core/stream-bus';
import type { RttEncoding } from '@/tools/rtt/types';
import { loadStoredRttEncoding, storeRttEncoding } from '@/tools/rtt/utils/encoding';
import type {
  FileSendProgress,
  FrameParserConfig,
  ScriptLogLevel,
  SerialConnectionStatus,
  SerialFrame,
  SerialRecordingConfig,
  SerialRecordingStatus,
  SerialSessionState,
  SerialStats,
  SerialStreamEvent,
  SerialTransportConfig,
  SerialTxTaskKind,
} from '../types';

export const MAX_FRAMES = 50_000;
export const MAX_HISTORY = 100;
export const MAX_SCRIPT_LOGS = 500;
export const SERIAL_ENCODING_STORAGE_KEY = 'toolsuite.serial.encoding';

let nextScriptLogId = 1;

export function createDefaultSerialTransportConfig(): SerialTransportConfig {
  return {
    kind: 'mock',
    profile: 'modbus_slave',
    interval_ms: 1500,
  };
}

export function createDefaultFrameParserConfig(): FrameParserConfig {
  return {
    framing: {
      mode: 'idle_timeout',
      timeout_ms: 20,
      max_frame_bytes: 4096,
    },
    checksum_mode: 'none',
    checksum_skip_bytes: 0,
    protocol_mode: 'none',
    template: null,
  };
}

export function createDefaultSerialRecordingConfig(
  outputDir = ''
): SerialRecordingConfig {
  return {
    output_dir: outputDir,
    filename_prefix: null,
    format: 'plain_log',
    record_rx: true,
    record_tx: true,
    include_timestamp: true,
    max_file_size_mb: 50,
    auto_record_on_connect: false,
  };
}

export function createEmptySerialRecordingStatus(
  sessionId: string
): SerialRecordingStatus {
  return {
    session_id: sessionId,
    is_recording: false,
    current_file_path: null,
    bytes_written: 0,
    frames_written: 0,
    part_index: 0,
    error: null,
  };
}

export function createEmptySerialStats(): SerialStats {
  return {
    rx_bytes_per_sec: 0,
    tx_bytes_per_sec: 0,
    total_rx_bytes: 0,
    total_tx_bytes: 0,
    rx_frames: 0,
    tx_frames: 0,
  };
}

export function formatSerialTargetLabel(config: SerialTransportConfig): string {
  switch (config.kind) {
    case 'uart':
      return `${config.port_name || 'UART'} @ ${config.baud_rate}`;
    case 'tcp_client':
      return `TCP ${config.host}:${config.port}`;
    case 'tcp_server':
      return `TCP Server ${config.bind_host}:${config.port}`;
    case 'udp':
      return config.remote_host && config.remote_port
        ? `UDP ${config.bind_port} ↔ ${config.remote_host}:${config.remote_port}`
        : `UDP :${config.bind_port}`;
    case 'mock':
      return config.profile === 'modbus_slave'
        ? 'Mock Modbus RTU'
        : 'Mock AT Device';
  }
}

function createDefaultSession(
  sessionId: string,
  config?: SerialTransportConfig
): SerialSessionState {
  const cfg = config ?? createDefaultSerialTransportConfig();
  return {
    sessionId,
    status: 'disconnected',
    targetLabel: formatSerialTargetLabel(cfg),
    isServer: cfg.kind === 'tcp_server',
    config: cfg,
    parserConfig: createDefaultFrameParserConfig(),
    encoding: loadStoredRttEncoding(SERIAL_ENCODING_STORAGE_KEY),
    dtr: cfg.kind === 'uart' ? cfg.dtr : false,
    rts: cfg.kind === 'uart' ? cfg.rts : false,
    clients: [],
    frames: [],
    evictedFrames: 0,
    selectedFrameSeq: null,
    stats: createEmptySerialStats(),
    recording: createEmptySerialRecordingStatus(sessionId),
    recordingConfig: createDefaultSerialRecordingConfig(),
    lastError: null,
    sendHistory: [],
    scriptRunning: false,
    scriptLogs: [],
    autoReplyEnabled: false,
    autoReplyHits: {},
    activeTxTask: null,
    fileSendProgress: null,
  };
}

export interface SerialSessionStore {
  sessions: Record<string, SerialSessionState>;
  ensureSession: (sessionId: string, config?: SerialTransportConfig) => SerialSessionState;
  removeSession: (sessionId: string) => void;
  handleStreamEvent: (sessionId: string, event: SerialStreamEvent) => void;
  clearFrames: (sessionId: string) => void;
  setSelectedFrame: (sessionId: string, seq: number | null) => void;
  updateConfig: (sessionId: string, config: SerialTransportConfig) => void;
  updateParserConfig: (sessionId: string, parserConfig: FrameParserConfig) => void;
  setEncoding: (sessionId: string, encoding: RttEncoding) => void;
  updateRecordingConfig: (sessionId: string, config: SerialRecordingConfig) => void;
  setSignalsLocal: (sessionId: string, dtr: boolean, rts: boolean) => void;
  setRecordingStatus: (sessionId: string, status: SerialRecordingStatus) => void;
  setStatus: (
    sessionId: string,
    status: SerialConnectionStatus,
    message?: string | null
  ) => void;
  setError: (sessionId: string, error: string | null) => void;
  addSendHistory: (sessionId: string, entry: string) => void;
  setScriptRunning: (sessionId: string, running: boolean) => void;
  appendScriptLog: (
    sessionId: string,
    level: ScriptLogLevel,
    message: string,
    timestampMs?: number
  ) => void;
  clearScriptLogs: (sessionId: string) => void;
  setAutoReplyEnabled: (sessionId: string, enabled: boolean) => void;
  incrementAutoReplyHit: (sessionId: string, ruleId: string) => void;
  resetAutoReplyHits: (sessionId: string) => void;
  tryAcquireTxTask: (
    sessionId: string,
    kind: Exclude<SerialTxTaskKind, null>
  ) => boolean;
  releaseTxTask: (sessionId: string, kind?: SerialTxTaskKind) => void;
  setFileSendProgress: (sessionId: string, progress: FileSendProgress | null) => void;
}

function appendFrames(
  existing: SerialFrame[],
  incoming: SerialFrame[],
  evictedFrames: number
): { frames: SerialFrame[]; evictedFrames: number } {
  if (incoming.length === 0) return { frames: existing, evictedFrames };
  const mergedLen = existing.length + incoming.length;
  if (mergedLen <= MAX_FRAMES) {
    return {
      frames: existing.concat(incoming),
      evictedFrames,
    };
  }
  const overflow = mergedLen - MAX_FRAMES;
  if (overflow >= existing.length) {
    return {
      frames: incoming.slice(incoming.length - MAX_FRAMES),
      evictedFrames: evictedFrames + overflow,
    };
  }
  return {
    frames: existing.slice(overflow).concat(incoming),
    evictedFrames: evictedFrames + overflow,
  };
}

export const useSerialSessionStore = create<SerialSessionStore>((set, get) => ({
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

  removeSession: (sessionId) => {
    set((state) => {
      if (!(sessionId in state.sessions)) return state;
      const next = { ...state.sessions };
      delete next[sessionId];
      return { sessions: next };
    });
  },

  handleStreamEvent: (sessionId, event) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);

      switch (event.event) {
        case 'connected': {
          const info = event.data;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                status: info.is_server ? 'listening' : 'connected',
                targetLabel: info.target_label,
                isServer: info.is_server,
                dtr: info.dtr,
                rts: info.rts,
                clients: info.is_server ? current.clients : [],
                lastError: null,
              },
            },
          };
        }

        case 'frame_batch': {
          const incoming = event.data.frames;
          if (!incoming || incoming.length === 0) return state;
          if (hasStreamListeners()) {
            for (const frame of incoming) {
              if (frame.direction !== 'rx') continue;
              publishStreamData({
                sourceType: 'serial',
                sessionId,
                peerId: frame.client_id,
                timestampMs: frame.timestamp_ms,
                bytes: new Uint8Array(frame.bytes),
                text: frame.text,
              });
            }
          }
          const appended = appendFrames(
            current.frames,
            incoming,
            current.evictedFrames
          );
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                frames: appended.frames,
                evictedFrames: appended.evictedFrames,
              },
            },
          };
        }

        case 'file_send_progress': {
          const prog = event.data;
          const isTerminal =
            prog.state === 'completed' ||
            prog.state === 'stopped' ||
            prog.state === 'error';
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                fileSendProgress: prog,
                activeTxTask:
                  isTerminal && current.activeTxTask === 'file_send'
                    ? null
                    : current.activeTxTask,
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
          const s = event.data;
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                stats: {
                  rx_bytes_per_sec: s.rx_bytes_per_sec,
                  tx_bytes_per_sec: s.tx_bytes_per_sec,
                  total_rx_bytes: s.total_rx_bytes,
                  total_tx_bytes: s.total_tx_bytes,
                  rx_frames: s.rx_frames,
                  tx_frames: s.tx_frames,
                },
              },
            },
          };
        }

        case 'client_list_changed': {
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                clients: event.data.clients,
              },
            },
          };
        }

        case 'signals_changed': {
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                dtr: event.data.dtr,
                rts: event.data.rts,
              },
            },
          };
        }

        case 'status_changed': {
          const nextStatus = event.data.status;
          const isDown = nextStatus === 'disconnected' || nextStatus === 'error';
          return {
            sessions: {
              ...state.sessions,
              [sessionId]: {
                ...current,
                status: nextStatus,
                clients: nextStatus === 'disconnected' ? [] : current.clients,
                activeTxTask: isDown ? null : current.activeTxTask,
                lastError:
                  nextStatus === 'error'
                    ? event.data.message ?? current.lastError
                    : nextStatus === 'connected' || nextStatus === 'listening'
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

  clearFrames: (sessionId) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            frames: [],
            evictedFrames: 0,
            selectedFrameSeq: null,
          },
        },
      };
    });
  },

  setSelectedFrame: (sessionId, seq) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            selectedFrameSeq: seq,
          },
        },
      };
    });
  },

  updateConfig: (sessionId, config) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId, config);
      const isLive =
        current.status === 'connected' || current.status === 'listening';
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            config,
            isServer: isLive ? current.isServer : config.kind === 'tcp_server',
            dtr: !isLive && config.kind === 'uart' ? config.dtr : current.dtr,
            rts: !isLive && config.kind === 'uart' ? config.rts : current.rts,
            targetLabel: isLive ? current.targetLabel : formatSerialTargetLabel(config),
          },
        },
      };
    });
  },

  updateParserConfig: (sessionId, parserConfig) => {
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            parserConfig,
          },
        },
      };
    });
  },

  setEncoding: (sessionId, encoding) => {
    storeRttEncoding(encoding, SERIAL_ENCODING_STORAGE_KEY);
    set((state) => {
      const current = state.sessions[sessionId] ?? createDefaultSession(sessionId);
      if (current.encoding === encoding) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            encoding,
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

  setSignalsLocal: (sessionId, dtr, rts) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            dtr,
            rts,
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
            clients: status === 'disconnected' ? [] : current.clients,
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

  addSendHistory: (sessionId, entry) => {
    if (!entry) return;
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      const deduped = current.sendHistory.filter((item) => item !== entry);
      deduped.push(entry);
      const bounded =
        deduped.length > MAX_HISTORY
          ? deduped.slice(deduped.length - MAX_HISTORY)
          : deduped;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            sendHistory: bounded,
          },
        },
      };
    });
  },

  setScriptRunning: (sessionId, scriptRunning) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            scriptRunning,
          },
        },
      };
    });
  },

  appendScriptLog: (sessionId, level, message, timestampMs) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      const entry = {
        id: nextScriptLogId++,
        timestamp_ms: timestampMs ?? Date.now(),
        level,
        message,
      };
      const nextLogs = current.scriptLogs.concat(entry);
      const bounded =
        nextLogs.length > MAX_SCRIPT_LOGS
          ? nextLogs.slice(nextLogs.length - MAX_SCRIPT_LOGS)
          : nextLogs;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            scriptLogs: bounded,
          },
        },
      };
    });
  },

  clearScriptLogs: (sessionId) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            scriptLogs: [],
          },
        },
      };
    });
  },

  setAutoReplyEnabled: (sessionId, autoReplyEnabled) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            autoReplyEnabled,
          },
        },
      };
    });
  },

  incrementAutoReplyHit: (sessionId, ruleId) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            autoReplyHits: {
              ...current.autoReplyHits,
              [ruleId]: (current.autoReplyHits[ruleId] ?? 0) + 1,
            },
          },
        },
      };
    });
  },

  resetAutoReplyHits: (sessionId) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            autoReplyHits: {},
          },
        },
      };
    });
  },

  tryAcquireTxTask: (sessionId, kind) => {
    const current = get().sessions[sessionId];
    if (!current) return false;
    if (current.activeTxTask !== null && current.activeTxTask !== kind) {
      return false;
    }
    if (current.activeTxTask === kind) {
      return false;
    }
    set((state) => {
      const s = state.sessions[sessionId];
      if (!s || s.activeTxTask !== null) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...s,
            activeTxTask: kind,
          },
        },
      };
    });
    return true;
  },

  releaseTxTask: (sessionId, kind) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      if (kind !== undefined && current.activeTxTask !== kind) return state;
      if (current.activeTxTask === null) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            activeTxTask: null,
          },
        },
      };
    });
  },

  setFileSendProgress: (sessionId, fileSendProgress) => {
    set((state) => {
      const current = state.sessions[sessionId];
      if (!current) return state;
      return {
        sessions: {
          ...state.sessions,
          [sessionId]: {
            ...current,
            fileSendProgress,
          },
        },
      };
    });
  },
}));
