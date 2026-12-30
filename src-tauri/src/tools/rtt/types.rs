use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WireProtocol {
    Swd,
    Jtag,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LogFileFormat {
    PlainLog,
    Txt,
    Jsonl,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RttConnectionStatus {
    Disconnected,
    Connecting,
    Connected,
    Reconnecting,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum RttScanMode {
    AutoRam,
    ExactAddress {
        address: u64,
    },
    AddressRange {
        start: u64,
        end: u64,
    },
    ElfSymbol {
        elf_path: String,
        symbol_name: Option<String>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RttTransportConfig {
    ProbeRs {
        probe_selector: Option<String>,
        chip: String,
        protocol: WireProtocol,
        speed_khz: u32,
        attach_under_reset: bool,
        scan_mode: RttScanMode,
    },
    Tcp {
        host: String,
        port: u16,
        auto_reconnect: bool,
    },
    Mock {
        interval_ms: u64,
        burst_lines: u32,
        with_ansi: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProbeInfo {
    pub id: String,
    pub name: String,
    pub vendor_id: u16,
    pub product_id: u16,
    pub serial_number: Option<String>,
    pub probe_type: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChipInfo {
    pub name: String,
    pub family: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ElfSymbolInfo {
    pub elf_path: String,
    pub symbol_name: String,
    pub address: u64,
    pub size: u64,
    pub section_name: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RttChannelInfo {
    pub number: usize,
    pub name: String,
    pub buffer_size: Option<usize>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RttDataChunk {
    pub channel: usize,
    pub timestamp_ms: u64,
    pub text: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordingConfig {
    pub output_dir: String,
    pub filename_prefix: Option<String>,
    pub format: LogFileFormat,
    pub strip_ansi: bool,
    pub include_timestamp: bool,
    pub channels_filter: Option<Vec<usize>>,
    pub max_file_size_mb: u64,
    pub auto_record_on_connect: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecordingStatus {
    pub session_id: String,
    pub is_recording: bool,
    pub current_file_path: Option<String>,
    pub bytes_written: u64,
    pub lines_written: u64,
    pub part_index: u32,
    pub error: Option<String>,
}

impl RecordingStatus {
    pub fn idle(session_id: impl Into<String>) -> Self {
        Self {
            session_id: session_id.into(),
            is_recording: false,
            current_file_path: None,
            bytes_written: 0,
            lines_written: 0,
            part_index: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RttConnectResult {
    pub session_id: String,
    pub target_label: String,
    pub up_channels: Vec<RttChannelInfo>,
    pub down_channels: Vec<RttChannelInfo>,
    pub control_block_addr: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportLogLine {
    pub timestamp_ms: u64,
    pub channel: usize,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExportResult {
    pub path: String,
    pub bytes_written: u64,
    pub lines_written: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RttPreset {
    pub id: String,
    pub name: String,
    pub config: RttTransportConfig,
    pub default_recording: Option<RecordingConfig>,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppSettings {
    pub default_log_dir: String,
    pub theme: String,
    pub locale: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", content = "data", rename_all = "snake_case")]
pub enum RttStreamEvent {
    Connected(RttConnectResult),
    DataBatch {
        session_id: String,
        chunks: Vec<RttDataChunk>,
    },
    RecordingStatus(RecordingStatus),
    Stats {
        session_id: String,
        rx_bytes_per_sec: u64,
        total_rx_bytes: u64,
        dropped_chunks: u64,
    },
    StatusChanged {
        session_id: String,
        status: RttConnectionStatus,
        message: Option<String>,
    },
    Error {
        session_id: String,
        code: String,
        message: String,
    },
}
