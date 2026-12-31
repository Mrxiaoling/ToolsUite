import type { RttEncoding } from '@/tools/rtt/types';

export type SerialDataBits = 'five' | 'six' | 'seven' | 'eight';
export type SerialParity = 'none' | 'odd' | 'even';
export type SerialStopBits = 'one' | 'two';
export type SerialFlowControl = 'none' | 'software' | 'hardware';
export type MockSerialProfile = 'modbus_slave' | 'at_device';

export type SerialConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'reconnecting'
  | 'error';

export type FrameEndian = 'little' | 'big';

export type FrameChecksumMode =
  | 'none'
  | 'crc16_modbus_le'
  | 'crc16_modbus_be'
  | 'crc16_ccitt_be'
  | 'crc32_le'
  | 'crc32_be'
  | 'checksum8'
  | 'xor8';

export type FrameProtocolMode = 'none' | 'modbus_rtu' | 'custom_template';

export type SerialFrameDirection = 'rx' | 'tx' | 'sys';

export type SerialRecordFormat = 'plain_log' | 'jsonl' | 'raw_bin';

export type SerialFrameFieldType =
  | 'u8'
  | 'u16'
  | 'u32'
  | 'u64'
  | 'i8'
  | 'i16'
  | 'i32'
  | 'i64'
  | 'f32'
  | 'f64'
  | 'bytes'
  | 'ascii'
  | 'utf8'
  | 'bitfield';

export type QuickSendMode = 'hex' | 'ascii';
export type QuickSendEol = 'none' | 'cr_lf' | 'lf' | 'cr';
export type AutoReplyMatchMode = 'hex' | 'text' | 'regex';

export interface SerialPortInfo {
  port_name: string;
  port_type: string;
  description: string | null;
  manufacturer: string | null;
  product: string | null;
  vid: number | null;
  pid: number | null;
  serial_number: string | null;
}

export type SerialTransportConfig =
  | {
      kind: 'uart';
      port_name: string;
      baud_rate: number;
      data_bits: SerialDataBits;
      parity: SerialParity;
      stop_bits: SerialStopBits;
      flow_control: SerialFlowControl;
      dtr: boolean;
      rts: boolean;
    }
  | {
      kind: 'tcp_client';
      host: string;
      port: number;
      auto_reconnect: boolean;
    }
  | {
      kind: 'tcp_server';
      bind_host: string;
      port: number;
    }
  | {
      kind: 'udp';
      bind_host: string;
      bind_port: number;
      remote_host: string | null;
      remote_port: number | null;
    }
  | {
      kind: 'mock';
      profile: MockSerialProfile;
      interval_ms: number;
    };

export type FramingConfig =
  | {
      mode: 'idle_timeout';
      timeout_ms: number;
      max_frame_bytes: number;
    }
  | {
      mode: 'delimiter';
      delimiter_hex: string;
      include_delimiter: boolean;
      max_frame_bytes: number;
    }
  | {
      mode: 'header_length_tail';
      header_hex: string;
      length_offset: number;
      length_bytes: number;
      length_endian: FrameEndian;
      length_adjustment: number;
      tail_hex: string | null;
      max_frame_bytes: number;
    }
  | {
      mode: 'fixed_length';
      length: number;
    };

export interface SerialFrameFieldDef {
  name: string;
  field_type: SerialFrameFieldType;
  offset: number | null;
  length: number | null;
  length_ref: string | null;
  endian: FrameEndian | null;
  expected_magic: string | null;
  description: string | null;
  bit_labels: string[] | null;
}

export interface SerialFrameTemplate {
  id: string;
  name: string;
  description: string | null;
  default_endian: FrameEndian;
  base_offset: number;
  fields: SerialFrameFieldDef[];
  builtin: boolean;
  updated_at: string;
}

export interface FrameParserConfig {
  framing: FramingConfig;
  checksum_mode: FrameChecksumMode;
  checksum_skip_bytes?: number;
  protocol_mode: FrameProtocolMode;
  template: SerialFrameTemplate | null;
}

export interface DecodedFrameField {
  name: string;
  field_type: string;
  offset: number;
  length: number;
  raw_hex: string;
  value: string;
  description: string | null;
  magic_matched: boolean | null;
  bit_details: string[] | null;
  error: string | null;
}

export interface SerialFrame {
  seq: number;
  timestamp_ms: number;
  direction: SerialFrameDirection;
  bytes: number[];
  text: string;
  client_id: string | null;
  checksum_valid: boolean | null;
  checksum_detail: string | null;
  protocol_summary: string | null;
  decoded_fields: DecodedFrameField[] | null;
}

export interface TcpPeerInfo {
  id: string;
  addr: string;
  connected_at_ms: number;
}

export interface SerialRecordingConfig {
  output_dir: string;
  filename_prefix: string | null;
  format: SerialRecordFormat;
  record_rx: boolean;
  record_tx: boolean;
  include_timestamp: boolean;
  max_file_size_mb: number;
  auto_record_on_connect: boolean;
}

export interface SerialRecordingStatus {
  session_id: string;
  is_recording: boolean;
  current_file_path: string | null;
  bytes_written: number;
  frames_written: number;
  part_index: number;
  error: string | null;
}

export interface SerialConnectResult {
  session_id: string;
  target_label: string;
  is_server: boolean;
  dtr: boolean;
  rts: boolean;
}

export interface SerialExportFrame {
  timestamp_ms: number;
  direction: SerialFrameDirection;
  bytes: number[];
  text: string;
  checksum_valid: boolean | null;
  protocol_summary: string | null;
}

export interface SerialExportResult {
  path: string;
  bytes_written: number;
  frames_written: number;
}

export interface SerialPreset {
  id: string;
  name: string;
  config: SerialTransportConfig;
  parser_config: FrameParserConfig;
  default_recording: SerialRecordingConfig | null;
  updated_at: string;
}

export interface QuickSendItem {
  id: string;
  name: string;
  mode: QuickSendMode;
  payload: string;
  eol: QuickSendEol;
  checksum_mode: FrameChecksumMode;
  checksum_skip_bytes?: number;
  delay_ms: number;
  interval_ms: number;
  checked: boolean;
}

export interface QuickSendGroup {
  id: string;
  name: string;
  items: QuickSendItem[];
  updated_at: string;
}

export interface AutoReplyRule {
  id: string;
  name: string;
  enabled: boolean;
  match_mode: AutoReplyMatchMode;
  pattern: string;
  case_sensitive: boolean;
  reply_mode: QuickSendMode;
  reply_payload: string;
  reply_eol: QuickSendEol;
  reply_checksum_mode: FrameChecksumMode;
  checksum_skip_bytes?: number;
  delay_ms: number;
  updated_at: string;
}

export interface AutomationScript {
  id: string;
  name: string;
  description: string | null;
  code: string;
  builtin: boolean;
  updated_at: string;
}

export type FileSendState = 'running' | 'completed' | 'stopped' | 'error';

export interface FileSendRequest {
  session_id: string;
  file_path: string;
  chunk_size: number;
  interval_ms: number;
  target_client_id: string | null;
}

export interface FileSendProgress {
  session_id: string;
  file_name: string;
  bytes_sent: number;
  total_bytes: number;
  chunks_sent: number;
  total_chunks: number;
  eta_ms: number | null;
  state: FileSendState;
  error: string | null;
}

export type ModbusProtocol = 'rtu' | 'tcp';

export interface ModbusRequest {
  protocol: ModbusProtocol;
  unit_id: number;
  function_code: number;
  address: number;
  quantity: number;
  values: number[];
  coils: boolean[];
  timeout_ms: number;
  transaction_id: number | null;
}

export interface ModbusPreviewResult {
  tx_bytes: number[];
  tx_hex: string;
  summary: string;
}

export type ModbusTxnStatus =
  | 'ok'
  | 'exception'
  | 'timeout'
  | 'crc_error'
  | 'mbap_error'
  | 'mismatch'
  | 'error';

export interface ModbusTransactionResult {
  status: ModbusTxnStatus;
  protocol: ModbusProtocol;
  unit_id: number;
  function_code: number;
  transaction_id: number | null;
  tx_hex: string;
  rx_hex: string;
  latency_ms: number;
  exception_code: number | null;
  exception_name: string | null;
  coils: boolean[] | null;
  registers: number[] | null;
  detail: string;
}

export type SerialStreamEvent =
  | { event: 'connected'; data: SerialConnectResult }
  | {
      event: 'frame_batch';
      data: {
        session_id: string;
        frames: SerialFrame[];
      };
    }
  | { event: 'recording_status'; data: SerialRecordingStatus }
  | { event: 'file_send_progress'; data: FileSendProgress }
  | {
      event: 'stats';
      data: {
        session_id: string;
        rx_bytes_per_sec: number;
        tx_bytes_per_sec: number;
        total_rx_bytes: number;
        total_tx_bytes: number;
        rx_frames: number;
        tx_frames: number;
      };
    }
  | {
      event: 'client_list_changed';
      data: {
        session_id: string;
        clients: TcpPeerInfo[];
      };
    }
  | {
      event: 'signals_changed';
      data: {
        session_id: string;
        dtr: boolean;
        rts: boolean;
      };
    }
  | {
      event: 'status_changed';
      data: {
        session_id: string;
        status: SerialConnectionStatus;
        message: string | null;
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

// Frontend-only types

export type ScriptLogLevel = 'info' | 'tx' | 'rx' | 'warn' | 'error';

export interface ScriptLogEntry {
  id: number;
  timestamp_ms: number;
  level: ScriptLogLevel;
  message: string;
}

export interface SerialStats {
  rx_bytes_per_sec: number;
  tx_bytes_per_sec: number;
  total_rx_bytes: number;
  total_tx_bytes: number;
  rx_frames: number;
  tx_frames: number;
}

export type SerialTxTaskKind =
  | 'cyclic'
  | 'sequence'
  | 'file_send'
  | 'script'
  | 'modbus'
  | null;

export type SerialDrawerTab = 'quick' | 'inspector' | 'autoReply' | 'script' | 'modbus';
export type SerialViewMode = 'frames' | 'stream' | 'plain';
export type PlainTimestampMode = 'off' | 'all' | 'rx' | 'tx';
export type SerialDirectionFilter = 'ALL' | 'RX' | 'TX';

export interface SerialSessionState {
  sessionId: string;
  status: SerialConnectionStatus;
  targetLabel: string;
  isServer: boolean;
  config: SerialTransportConfig;
  parserConfig: FrameParserConfig;
  encoding: RttEncoding;
  dtr: boolean;
  rts: boolean;
  clients: TcpPeerInfo[];
  frames: SerialFrame[];
  evictedFrames: number;
  selectedFrameSeq: number | null;
  stats: SerialStats;
  recording: SerialRecordingStatus;
  recordingConfig: SerialRecordingConfig;
  lastError: string | null;
  sendHistory: string[];
  scriptRunning: boolean;
  scriptLogs: ScriptLogEntry[];
  autoReplyEnabled: boolean;
  autoReplyHits: Record<string, number>;
  activeTxTask: SerialTxTaskKind;
  fileSendProgress: FileSendProgress | null;
}
