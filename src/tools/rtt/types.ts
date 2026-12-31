export type WireProtocol = 'swd' | 'jtag';

export type RttEncoding =
  | 'utf-8'
  | 'gbk'
  | 'gb18030'
  | 'big5'
  | 'shift_jis'
  | 'euc-kr'
  | 'windows-1252';

export type LogFileFormat = 'plain_log' | 'txt' | 'jsonl';

export type RttConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type RttScanMode =
  | { mode: 'auto_ram' }
  | { mode: 'exact_address'; address: number }
  | { mode: 'address_range'; start: number; end: number }
  | { mode: 'elf_symbol'; elf_path: string; symbol_name?: string | null };

export type RttTransportConfig =
  | {
      kind: 'probe_rs';
      probe_selector?: string | null;
      chip: string;
      protocol: WireProtocol;
      speed_khz: number;
      attach_under_reset: boolean;
      scan_mode: RttScanMode;
    }
  | {
      kind: 'tcp';
      host: string;
      port: number;
      auto_reconnect: boolean;
    }
  | {
      kind: 'mock';
      interval_ms: number;
      burst_lines: number;
      with_ansi: boolean;
    };

export interface ProbeInfo {
  id: string;
  name: string;
  vendor_id: number;
  product_id: number;
  serial_number?: string | null;
  probe_type: string;
}

export interface ChipInfo {
  name: string;
  family: string;
}

export interface ElfSymbolInfo {
  elf_path: string;
  symbol_name: string;
  address: number;
  size: number;
  section_name?: string | null;
}

export interface RttChannelInfo {
  number: number;
  name: string;
  buffer_size?: number | null;
}

export interface RttDataChunk {
  channel: number;
  timestamp_ms: number;
  text: string;
  bytes: number[];
}

export interface RecordingConfig {
  output_dir: string;
  filename_prefix?: string | null;
  format: LogFileFormat;
  strip_ansi: boolean;
  include_timestamp: boolean;
  channels_filter?: number[] | null;
  max_file_size_mb: number;
  auto_record_on_connect: boolean;
}

export interface RecordingStatus {
  session_id: string;
  is_recording: boolean;
  current_file_path?: string | null;
  bytes_written: number;
  lines_written: number;
  part_index: number;
  error?: string | null;
}

export interface RttConnectResult {
  session_id: string;
  target_label: string;
  up_channels: RttChannelInfo[];
  down_channels: RttChannelInfo[];
  control_block_addr?: number | null;
}

export interface ExportLogLine {
  timestamp_ms: number;
  channel: number;
  text: string;
}

export interface ExportResult {
  path: string;
  bytes_written: number;
  lines_written: number;
}

export interface RttPreset {
  id: string;
  name: string;
  config: RttTransportConfig;
  default_recording?: RecordingConfig | null;
  updated_at: string;
}

export interface AppSettings {
  default_log_dir: string;
  theme: string;
  locale: string;
}

export type RttStreamEvent =
  | { event: 'connected'; data: RttConnectResult }
  | { event: 'data_batch'; data: { session_id: string; chunks: RttDataChunk[] } }
  | { event: 'recording_status'; data: RecordingStatus }
  | {
      event: 'stats';
      data: {
        session_id: string;
        rx_bytes_per_sec: number;
        total_rx_bytes: number;
        dropped_chunks: number;
      };
    }
  | {
      event: 'status_changed';
      data: {
        session_id: string;
        status: RttConnectionStatus;
        message?: string | null;
      };
    }
  | {
      event: 'error';
      data: {
        session_id: string;
        code: string;
        message: string;
      };
    };

export interface AppErrorPayload {
  code: string;
  message: string;
}

export interface LogLine {
  id: number;
  timestamp_ms: number;
  channel: number;
  text: string;
  plain: string;
  isPartial?: boolean;
}

export interface ChannelBuffer {
  lines: LogLine[];
  partialLine: LogLine | null;
  evictedCount: number;
  nextLineId: number;
  unreadActivity: number;
}

export interface RawHexSegment {
  /** Absolute stream offset where this chunk starts. */
  offset: number;
  timestamp_ms: number;
}

export interface RawHexBuffer {
  bytes: Uint8Array;
  baseOffset: number;
  totalBytes: number;
  segments: RawHexSegment[];
}

export interface SessionStats {
  rx_bytes_per_sec: number;
  total_rx_bytes: number;
  dropped_chunks: number;
}

export type TimestampMode = 'off' | 'abs' | 'delta';
export type ViewMode = 'text' | 'hex';
export type LogLevelFilter = 'ALL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG';
export type LineEnding = '\r\n' | '\n' | '\r' | '';

export interface RttSessionState {
  sessionId: string;
  status: RttConnectionStatus;
  targetLabel: string;
  config: RttTransportConfig;
  upChannels: RttChannelInfo[];
  downChannels: RttChannelInfo[];
  controlBlockAddr: number | null;
  encoding: RttEncoding;
  activeChannel: number;
  channelBuffers: Record<number, ChannelBuffer>;
  rawHexChunks: Record<number, RawHexBuffer>;
  recording: RecordingStatus;
  recordingConfig: RecordingConfig;
  stats: SessionStats;
  lastError: string | null;
  commandHistory: string[];
}
