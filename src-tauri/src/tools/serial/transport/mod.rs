use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::Channel;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::protocol;
use crate::tools::serial::recorder::SerialFileRecorder;
use crate::tools::serial::types::{
    FrameParserConfig, SerialConnectResult, SerialFrame, SerialFrameDirection,
    SerialRecordingConfig, SerialRecordingStatus, SerialStreamEvent,
};

pub mod mock_backend;
pub mod tcp_client_backend;
pub mod tcp_server_backend;
pub mod uart_backend;
pub mod udp_backend;

/// Capacity of the raw RX broadcast tap used by Modbus Master transactions.
pub const RX_TAP_CAPACITY: usize = 256;

/// Maximum single IPC batch window in milliseconds.
pub const BATCH_INTERVAL_MS: u64 = 20;
/// Maximum buffered frames before forcing an immediate IPC batch flush.
pub const BATCH_MAX_FRAMES: usize = 256;
/// Interval for emitting live throughput stats events.
pub const STATS_INTERVAL_MS: u64 = 1000;
/// Interval for periodic recorder flush in milliseconds.
pub const RECORDER_FLUSH_MS: u64 = 250;
/// Bounded command queue capacity per active session.
pub const CMD_CHANNEL_CAPACITY: usize = 128;

/// Commands routed from `SerialSessionHandle` to the active transport worker.
pub enum SerialSessionCommand {
    Send {
        data: Vec<u8>,
        target_client_id: Option<String>,
        reply: oneshot::Sender<AppResult<()>>,
    },
    SetSignals {
        dtr: bool,
        rts: bool,
        reply: oneshot::Sender<AppResult<()>>,
    },
    UpdateParser(FrameParserConfig),
    DisconnectClient {
        client_id: String,
    },
    StartRecording {
        config: SerialRecordingConfig,
        reply: oneshot::Sender<AppResult<SerialRecordingStatus>>,
    },
    StopRecording {
        reply: oneshot::Sender<AppResult<SerialRecordingStatus>>,
    },
    Stop,
}

/// Sink for streaming serial events to either a Tauri v2 IPC `Channel` or a test callback.
#[derive(Clone)]
pub enum SerialEventSink {
    Channel(Channel<SerialStreamEvent>),
    Callback(Arc<dyn Fn(SerialStreamEvent) + Send + Sync + 'static>),
}

impl SerialEventSink {
    pub fn from_channel(channel: Channel<SerialStreamEvent>) -> Self {
        Self::Channel(channel)
    }

    pub fn from_fn<F>(callback: F) -> Self
    where
        F: Fn(SerialStreamEvent) + Send + Sync + 'static,
    {
        Self::Callback(Arc::new(callback))
    }

    pub fn emit(&self, event: SerialStreamEvent) {
        match self {
            Self::Channel(ch) => {
                let _ = ch.send(event);
            }
            Self::Callback(cb) => cb(event),
        }
    }
}

/// Handle returned when a transport backend starts a session.
pub struct SerialTransportHandle {
    pub connect_result: SerialConnectResult,
    pub cmd_tx: mpsc::Sender<SerialSessionCommand>,
    pub finished: Option<oneshot::Receiver<()>>,
}

/// Current wall-clock timestamp in epoch milliseconds.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Construct a `SerialFrame`, running checksum verification and protocol decoding.
pub fn make_frame(
    seq: u64,
    direction: SerialFrameDirection,
    bytes: Vec<u8>,
    client_id: Option<String>,
    parser_config: &FrameParserConfig,
) -> SerialFrame {
    let text = protocol::bytes_to_display_text(&bytes);
    let (checksum_valid, checksum_detail, protocol_summary, decoded_fields) =
        if matches!(direction, SerialFrameDirection::Sys) {
            (None, None, None, None)
        } else {
            protocol::decode_frame(&bytes, parser_config)
        };

    SerialFrame {
        seq,
        timestamp_ms: now_ms(),
        direction,
        bytes,
        text,
        client_id,
        checksum_valid,
        checksum_detail,
        protocol_summary,
        decoded_fields,
    }
}

/// Flush pending batched frames to the event sink.
pub fn flush_batch(
    sink: &SerialEventSink,
    session_id: &str,
    pending: &mut Vec<SerialFrame>,
) {
    if pending.is_empty() {
        return;
    }
    let frames = std::mem::take(pending);
    sink.emit(SerialStreamEvent::FrameBatch {
        session_id: session_id.to_string(),
        frames,
    });
}

/// Push a frame into the batch queue and flush immediately if the batch hits `BATCH_MAX_FRAMES`.
pub fn push_and_maybe_flush(
    sink: &SerialEventSink,
    session_id: &str,
    pending: &mut Vec<SerialFrame>,
    frame: SerialFrame,
) {
    pending.push(frame);
    if pending.len() >= BATCH_MAX_FRAMES {
        flush_batch(sink, session_id, pending);
    }
}

/// Handle `StartRecording` consistently across backends.
pub fn handle_start_recording(
    recorder: &mut Option<SerialFileRecorder>,
    sink: &SerialEventSink,
    session_id: &str,
    target_slug: &str,
    config: SerialRecordingConfig,
    reply: oneshot::Sender<AppResult<SerialRecordingStatus>>,
) {
    if let Some(old) = recorder.take() {
        let _ = old.finish();
    }
    match SerialFileRecorder::new(session_id.to_string(), target_slug.to_string(), config) {
        Ok(rec) => {
            let status = rec.status();
            *recorder = Some(rec);
            sink.emit(SerialStreamEvent::RecordingStatus(status.clone()));
            let _ = reply.send(Ok(status));
        }
        Err(err) => {
            let _ = reply.send(Err(err));
        }
    }
}

/// Handle `StopRecording` consistently across backends.
pub fn handle_stop_recording(
    recorder: &mut Option<SerialFileRecorder>,
    sink: &SerialEventSink,
    session_id: &str,
    reply: oneshot::Sender<AppResult<SerialRecordingStatus>>,
) {
    let res = if let Some(rec) = recorder.take() {
        rec.finish()
    } else {
        Ok(SerialRecordingStatus::idle(session_id.to_string()))
    };
    if let Ok(ref status) = res {
        sink.emit(SerialStreamEvent::RecordingStatus(status.clone()));
    }
    let _ = reply.send(res);
}

/// Sanitize a target label for use in recording filenames.
pub fn sanitize_target_slug(label: &str) -> String {
    label
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

/// Broadcast raw RX bytes to any active tap subscribers without allocating when idle.
pub fn tap_rx(rx_tap: &broadcast::Sender<Vec<u8>>, bytes: &[u8]) {
    if !bytes.is_empty() && rx_tap.receiver_count() > 0 {
        let _ = rx_tap.send(bytes.to_vec());
    }
}

/// Helper to create an `AppError::Serial`.
pub fn serial_err(msg: impl Into<String>) -> AppError {
    AppError::Serial(msg.into())
}
