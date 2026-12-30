use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialDataBits {
    Five,
    Six,
    Seven,
    Eight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialParity {
    None,
    Odd,
    Even,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialStopBits {
    One,
    Two,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialFlowControl {
    None,
    Software,
    Hardware,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MockSerialProfile {
    ModbusSlave,
    AtDevice,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialConnectionStatus {
    Disconnected,
    Connecting,
    Connected,
    Listening,
    Reconnecting,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FrameEndian {
    Little,
    Big,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FrameChecksumMode {
    None,
    Crc16ModbusLe,
    Crc16ModbusBe,
    Crc16CcittBe,
    Crc32Le,
    Crc32Be,
    Checksum8,
    Xor8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FrameProtocolMode {
    None,
    ModbusRtu,
    CustomTemplate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialFrameDirection {
    Rx,
    Tx,
    Sys,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialRecordFormat {
    PlainLog,
    Jsonl,
    RawBin,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SerialFrameFieldType {
    U8,
    U16,
    U32,
    U64,
    I8,
    I16,
    I32,
    I64,
    F32,
    F64,
    Bytes,
    Ascii,
    Utf8,
    Bitfield,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialPortInfo {
    pub port_name: String,
    pub port_type: String,
    pub description: Option<String>,
    pub manufacturer: Option<String>,
    pub product: Option<String>,
    pub vid: Option<u16>,
    pub pid: Option<u16>,
    pub serial_number: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SerialTransportConfig {
    Uart {
        port_name: String,
        baud_rate: u32,
        data_bits: SerialDataBits,
        parity: SerialParity,
        stop_bits: SerialStopBits,
        flow_control: SerialFlowControl,
        dtr: bool,
        rts: bool,
    },
    TcpClient {
        host: String,
        port: u16,
        auto_reconnect: bool,
    },
    TcpServer {
        bind_host: String,
        port: u16,
    },
    Udp {
        bind_host: String,
        bind_port: u16,
        remote_host: Option<String>,
        remote_port: Option<u16>,
    },
    Mock {
        profile: MockSerialProfile,
        interval_ms: u64,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum FramingConfig {
    IdleTimeout {
        timeout_ms: u64,
        max_frame_bytes: usize,
    },
    Delimiter {
        delimiter_hex: String,
        include_delimiter: bool,
        max_frame_bytes: usize,
    },
    HeaderLengthTail {
        header_hex: String,
        length_offset: usize,
        length_bytes: u8,
        length_endian: FrameEndian,
        length_adjustment: i32,
        tail_hex: Option<String>,
        max_frame_bytes: usize,
    },
    FixedLength {
        length: usize,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialFrameFieldDef {
    pub name: String,
    pub field_type: SerialFrameFieldType,
    pub offset: Option<u64>,
    pub length: Option<u64>,
    pub length_ref: Option<String>,
    pub endian: Option<FrameEndian>,
    pub expected_magic: Option<String>,
    pub description: Option<String>,
    pub bit_labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialFrameTemplate {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub default_endian: FrameEndian,
    pub base_offset: u64,
    pub fields: Vec<SerialFrameFieldDef>,
    pub builtin: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FrameParserConfig {
    pub framing: FramingConfig,
    pub checksum_mode: FrameChecksumMode,
    #[serde(default)]
    pub checksum_skip_bytes: usize,
    pub protocol_mode: FrameProtocolMode,
    pub template: Option<SerialFrameTemplate>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DecodedFrameField {
    pub name: String,
    pub field_type: String,
    pub offset: u64,
    pub length: u64,
    pub raw_hex: String,
    pub value: String,
    pub description: Option<String>,
    pub magic_matched: Option<bool>,
    pub bit_details: Option<Vec<String>>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialFrame {
    pub seq: u64,
    pub timestamp_ms: u64,
    pub direction: SerialFrameDirection,
    pub bytes: Vec<u8>,
    pub text: String,
    pub client_id: Option<String>,
    pub checksum_valid: Option<bool>,
    pub checksum_detail: Option<String>,
    pub protocol_summary: Option<String>,
    pub decoded_fields: Option<Vec<DecodedFrameField>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TcpPeerInfo {
    pub id: String,
    pub addr: String,
    pub connected_at_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialRecordingConfig {
    pub output_dir: String,
    pub filename_prefix: Option<String>,
    pub format: SerialRecordFormat,
    pub record_rx: bool,
    pub record_tx: bool,
    pub include_timestamp: bool,
    pub max_file_size_mb: u64,
    pub auto_record_on_connect: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialRecordingStatus {
    pub session_id: String,
    pub is_recording: bool,
    pub current_file_path: Option<String>,
    pub bytes_written: u64,
    pub frames_written: u64,
    pub part_index: u32,
    pub error: Option<String>,
}

impl SerialRecordingStatus {
    pub fn idle(session_id: impl Into<String>) -> Self {
        Self {
            session_id: session_id.into(),
            is_recording: false,
            current_file_path: None,
            bytes_written: 0,
            frames_written: 0,
            part_index: 0,
            error: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialConnectResult {
    pub session_id: String,
    pub target_label: String,
    pub is_server: bool,
    pub dtr: bool,
    pub rts: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialExportFrame {
    pub timestamp_ms: u64,
    pub direction: SerialFrameDirection,
    pub bytes: Vec<u8>,
    pub text: String,
    pub checksum_valid: Option<bool>,
    pub protocol_summary: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialExportResult {
    pub path: String,
    pub bytes_written: u64,
    pub frames_written: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SerialPreset {
    pub id: String,
    pub name: String,
    pub config: SerialTransportConfig,
    pub parser_config: FrameParserConfig,
    pub default_recording: Option<SerialRecordingConfig>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuickSendMode {
    Hex,
    Ascii,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QuickSendEol {
    None,
    CrLf,
    Lf,
    Cr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickSendItem {
    pub id: String,
    pub name: String,
    pub mode: QuickSendMode,
    pub payload: String,
    pub eol: QuickSendEol,
    pub checksum_mode: FrameChecksumMode,
    #[serde(default)]
    pub checksum_skip_bytes: usize,
    pub delay_ms: u64,
    pub interval_ms: u64,
    pub checked: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct QuickSendGroup {
    pub id: String,
    pub name: String,
    pub items: Vec<QuickSendItem>,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoReplyMatchMode {
    Hex,
    Text,
    Regex,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutoReplyRule {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub match_mode: AutoReplyMatchMode,
    pub pattern: String,
    pub case_sensitive: bool,
    pub reply_mode: QuickSendMode,
    pub reply_payload: String,
    pub reply_eol: QuickSendEol,
    pub reply_checksum_mode: FrameChecksumMode,
    #[serde(default)]
    pub checksum_skip_bytes: usize,
    pub delay_ms: u64,
    pub updated_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AutomationScript {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub code: String,
    pub builtin: bool,
    pub updated_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileSendState {
    Running,
    Completed,
    Stopped,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileSendRequest {
    pub session_id: String,
    pub file_path: String,
    pub chunk_size: usize,
    pub interval_ms: u64,
    pub target_client_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileSendProgress {
    pub session_id: String,
    pub file_name: String,
    pub bytes_sent: u64,
    pub total_bytes: u64,
    pub chunks_sent: u64,
    pub total_chunks: u64,
    pub eta_ms: Option<u64>,
    pub state: FileSendState,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModbusProtocol {
    Rtu,
    Tcp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModbusRequest {
    pub protocol: ModbusProtocol,
    pub unit_id: u8,
    pub function_code: u8,
    pub address: u16,
    pub quantity: u16,
    pub values: Vec<u16>,
    pub coils: Vec<bool>,
    pub timeout_ms: u64,
    pub transaction_id: Option<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModbusPreviewResult {
    pub tx_bytes: Vec<u8>,
    pub tx_hex: String,
    pub summary: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ModbusTxnStatus {
    Ok,
    Exception,
    Timeout,
    CrcError,
    MbapError,
    Mismatch,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ModbusTransactionResult {
    pub status: ModbusTxnStatus,
    pub protocol: ModbusProtocol,
    pub unit_id: u8,
    pub function_code: u8,
    pub transaction_id: Option<u16>,
    pub tx_hex: String,
    pub rx_hex: String,
    pub latency_ms: u64,
    pub exception_code: Option<u8>,
    pub exception_name: Option<String>,
    pub coils: Option<Vec<bool>>,
    pub registers: Option<Vec<u16>>,
    pub detail: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "event", content = "data", rename_all = "snake_case")]
pub enum SerialStreamEvent {
    Connected(SerialConnectResult),
    FrameBatch {
        session_id: String,
        frames: Vec<SerialFrame>,
    },
    RecordingStatus(SerialRecordingStatus),
    FileSendProgress(FileSendProgress),
    Stats {
        session_id: String,
        rx_bytes_per_sec: u64,
        tx_bytes_per_sec: u64,
        total_rx_bytes: u64,
        total_tx_bytes: u64,
        rx_frames: u64,
        tx_frames: u64,
    },
    ClientListChanged {
        session_id: String,
        clients: Vec<TcpPeerInfo>,
    },
    SignalsChanged {
        session_id: String,
        dtr: bool,
        rts: bool,
    },
    StatusChanged {
        session_id: String,
        status: SerialConnectionStatus,
        message: Option<String>,
    },
    Error {
        session_id: String,
        code: String,
        message: String,
    },
}
