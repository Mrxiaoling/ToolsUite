use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use tokio::sync::{mpsc, oneshot};

use crate::core::error::AppError;
use crate::tools::rtt::types::{
    RecordingConfig, RecordingStatus, RttConnectResult, RttDataChunk, RttStreamEvent,
};

pub mod mock_backend;
pub mod probe_rs_backend;
pub mod tcp_backend;

/// Maximum single IPC batch window in milliseconds.
pub const BATCH_INTERVAL_MS: u64 = 20;
/// Maximum buffered payload bytes before forcing an immediate IPC batch flush.
pub const BATCH_MAX_BYTES: usize = 64 * 1024;
/// Interval for emitting live throughput stats events.
pub const STATS_INTERVAL_MS: u64 = 1000;
/// Bounded command queue capacity per active session.
pub const CMD_CHANNEL_CAPACITY: usize = 64;

/// Commands routed from `RttSessionHandle` to the active transport worker.
pub enum SessionCommand {
    SendDown {
        channel: usize,
        data: Vec<u8>,
        reply: oneshot::Sender<Result<(), AppError>>,
    },
    StartRecording {
        config: RecordingConfig,
        reply: oneshot::Sender<Result<RecordingStatus, AppError>>,
    },
    StopRecording {
        reply: oneshot::Sender<Result<RecordingStatus, AppError>>,
    },
    Disconnect {
        reply: oneshot::Sender<()>,
    },
}

/// Callback sink for streaming RTT events to Tauri IPC or unit-test collectors.
pub type EventSink = Arc<dyn Fn(RttStreamEvent) + Send + Sync + 'static>;

/// Handle returned when a transport backend starts a session.
pub struct TransportHandle {
    pub connect_result: RttConnectResult,
    pub cmd_tx: mpsc::Sender<SessionCommand>,
}

/// Current wall-clock timestamp in epoch milliseconds.
pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Build an `RttDataChunk` from raw bytes with lossy UTF-8 decoding.
pub fn make_chunk(channel: usize, bytes: Vec<u8>) -> RttDataChunk {
    let text = String::from_utf8_lossy(&bytes).into_owned();
    RttDataChunk {
        channel,
        timestamp_ms: now_ms(),
        text,
        bytes,
    }
}

/// Flush pending batched chunks to the event sink and reset accumulator state.
pub fn flush_batch(
    sink: &EventSink,
    session_id: &str,
    pending: &mut Vec<RttDataChunk>,
    pending_bytes: &mut usize,
) {
    if pending.is_empty() {
        return;
    }
    let chunks = std::mem::take(pending);
    *pending_bytes = 0;
    sink(RttStreamEvent::DataBatch {
        session_id: session_id.to_string(),
        chunks,
    });
}
