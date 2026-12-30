use std::fs::File;
use std::io::Read;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::{mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::transport::{SerialEventSink, SerialSessionCommand};
use crate::tools::serial::types::{
    FileSendProgress, FileSendRequest, FileSendState, SerialStreamEvent,
};

pub const MIN_CHUNK_SIZE: usize = 64;
pub const MAX_CHUNK_SIZE: usize = 4096;
pub const MAX_INTERVAL_MS: u64 = 5000;
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
const PROGRESS_THROTTLE_MS: u64 = 80;
const CANCEL_SLICE_MS: u64 = 10;

/// Compute the total number of chunks required to transfer `total_bytes`.
pub fn compute_total_chunks(total_bytes: u64, chunk_size: usize) -> u64 {
    if total_bytes == 0 || chunk_size == 0 {
        return 0;
    }
    total_bytes.div_ceil(chunk_size as u64)
}

/// Estimate remaining transfer time in milliseconds based on current throughput.
pub fn compute_eta_ms(bytes_sent: u64, total_bytes: u64, elapsed: Duration) -> Option<u64> {
    if bytes_sent == 0 || bytes_sent >= total_bytes {
        return if bytes_sent >= total_bytes {
            Some(0)
        } else {
            None
        };
    }
    let elapsed_secs = elapsed.as_secs_f64();
    if elapsed_secs <= 0.0 {
        return None;
    }
    let rate = (bytes_sent as f64) / elapsed_secs;
    if rate <= 0.0 {
        return None;
    }
    let remaining = (total_bytes - bytes_sent) as f64;
    Some(((remaining / rate) * 1000.0).round() as u64)
}

/// Validate chunk size, interval, and file metadata before spawning a sender task.
pub fn validate_file_send_params(chunk_size: usize, interval_ms: u64, total_bytes: u64) -> AppResult<u64> {
    if !(MIN_CHUNK_SIZE..=MAX_CHUNK_SIZE).contains(&chunk_size) {
        return Err(AppError::InvalidConfig(format!(
            "chunk_size must be between {MIN_CHUNK_SIZE} and {MAX_CHUNK_SIZE} bytes (got {chunk_size})"
        )));
    }
    if interval_ms > MAX_INTERVAL_MS {
        return Err(AppError::InvalidConfig(format!(
            "interval_ms must be between 0 and {MAX_INTERVAL_MS} ms (got {interval_ms})"
        )));
    }
    if total_bytes == 0 {
        return Err(AppError::InvalidConfig(
            "File is empty; cannot start file transfer".to_string(),
        ));
    }
    if total_bytes > MAX_FILE_BYTES {
        return Err(AppError::InvalidConfig(format!(
            "File size ({total_bytes} bytes) exceeds 32 MiB limit ({MAX_FILE_BYTES} bytes)"
        )));
    }
    Ok(compute_total_chunks(total_bytes, chunk_size))
}

struct PreparedFileSend {
    file: File,
    file_name: String,
    total_bytes: u64,
    total_chunks: u64,
}

fn open_and_validate(request: &FileSendRequest) -> AppResult<PreparedFileSend> {
    if request.file_path.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "file_path must not be empty".to_string(),
        ));
    }
    let path = Path::new(&request.file_path);
    let file = File::open(path)
        .map_err(|e| AppError::Io(format!("Failed to open '{}': {e}", request.file_path)))?;
    let metadata = file
        .metadata()
        .map_err(|e| AppError::Io(format!("Failed to stat '{}': {e}", request.file_path)))?;
    if !metadata.is_file() {
        return Err(AppError::InvalidConfig(format!(
            "'{}' is not a regular file",
            request.file_path
        )));
    }
    let total_bytes = metadata.len();
    let total_chunks = validate_file_send_params(request.chunk_size, request.interval_ms, total_bytes)?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or(&request.file_path)
        .to_string();

    Ok(PreparedFileSend {
        file,
        file_name,
        total_bytes,
        total_chunks,
    })
}

async fn sleep_interruptible(interval_ms: u64, cancel_flag: &AtomicBool) -> bool {
    if interval_ms == 0 {
        return cancel_flag.load(Ordering::Relaxed);
    }
    let deadline = Instant::now() + Duration::from_millis(interval_ms);
    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            return true;
        }
        let now = Instant::now();
        if now >= deadline {
            return false;
        }
        let remaining = deadline.duration_since(now);
        let step = remaining.min(Duration::from_millis(CANCEL_SLICE_MS));
        tokio::time::sleep(step).await;
    }
}

/// Validate and spawn a lazy chunk-by-chunk file transfer task.
/// Returns `Ok(())` once validated and started; progress and completion arrive via `sink`.
pub fn spawn_file_send<F>(
    request: FileSendRequest,
    cmd_tx: mpsc::Sender<SerialSessionCommand>,
    sink: SerialEventSink,
    cancel_flag: Arc<AtomicBool>,
    on_done: F,
) -> AppResult<()>
where
    F: FnOnce() + Send + 'static,
{
    let prepared = open_and_validate(&request)?;

    tokio::spawn(async move {
        struct DoneGuard<G: FnOnce()>(Option<G>);
        impl<G: FnOnce()> Drop for DoneGuard<G> {
            fn drop(&mut self) {
                if let Some(cb) = self.0.take() {
                    cb();
                }
            }
        }
        let _guard = DoneGuard(Some(on_done));

        run_file_send_loop(request, prepared, cmd_tx, sink, cancel_flag).await;
    });

    Ok(())
}

async fn run_file_send_loop(
    request: FileSendRequest,
    mut prepared: PreparedFileSend,
    cmd_tx: mpsc::Sender<SerialSessionCommand>,
    sink: SerialEventSink,
    cancel_flag: Arc<AtomicBool>,
) {
    let started_at = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_millis(PROGRESS_THROTTLE_MS);
    let mut buf = vec![0u8; request.chunk_size];
    let mut bytes_sent: u64 = 0;
    let mut chunks_sent: u64 = 0;

    let emit = |bytes_sent: u64,
                chunks_sent: u64,
                state: FileSendState,
                error: Option<String>,
                elapsed: Duration| {
        sink.emit(SerialStreamEvent::FileSendProgress(FileSendProgress {
            session_id: request.session_id.clone(),
            file_name: prepared.file_name.clone(),
            bytes_sent,
            total_bytes: prepared.total_bytes,
            chunks_sent,
            total_chunks: prepared.total_chunks,
            eta_ms: compute_eta_ms(bytes_sent, prepared.total_bytes, elapsed),
            state,
            error,
        }));
    };

    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            emit(
                bytes_sent,
                chunks_sent,
                FileSendState::Stopped,
                None,
                started_at.elapsed(),
            );
            return;
        }

        let read_res = prepared.file.read(&mut buf);
        let n = match read_res {
            Ok(0) => {
                emit(
                    bytes_sent,
                    chunks_sent,
                    FileSendState::Completed,
                    None,
                    started_at.elapsed(),
                );
                return;
            }
            Ok(n) => n,
            Err(e) => {
                emit(
                    bytes_sent,
                    chunks_sent,
                    FileSendState::Error,
                    Some(format!("File read error: {e}")),
                    started_at.elapsed(),
                );
                return;
            }
        };

        let chunk = buf[..n].to_vec();
        let (reply_tx, reply_rx) = oneshot::channel();
        if cmd_tx
            .send(SerialSessionCommand::Send {
                data: chunk,
                target_client_id: request.target_client_id.clone(),
                reply: reply_tx,
            })
            .await
            .is_err()
        {
            emit(
                bytes_sent,
                chunks_sent,
                FileSendState::Error,
                Some("Serial session is no longer running".to_string()),
                started_at.elapsed(),
            );
            return;
        }

        match reply_rx.await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => {
                emit(
                    bytes_sent,
                    chunks_sent,
                    FileSendState::Error,
                    Some(e.to_string()),
                    started_at.elapsed(),
                );
                return;
            }
            Err(_) => {
                emit(
                    bytes_sent,
                    chunks_sent,
                    FileSendState::Error,
                    Some("Serial session dropped Send reply".to_string()),
                    started_at.elapsed(),
                );
                return;
            }
        }

        bytes_sent += n as u64;
        chunks_sent += 1;

        let now = Instant::now();
        if chunks_sent == 1
            || bytes_sent >= prepared.total_bytes
            || now.duration_since(last_emit) >= Duration::from_millis(PROGRESS_THROTTLE_MS)
        {
            emit(
                bytes_sent,
                chunks_sent,
                FileSendState::Running,
                None,
                now.duration_since(started_at),
            );
            last_emit = now;
        }

        if bytes_sent >= prepared.total_bytes {
            emit(
                bytes_sent,
                chunks_sent,
                FileSendState::Completed,
                None,
                started_at.elapsed(),
            );
            return;
        }

        if sleep_interruptible(request.interval_ms, &cancel_flag).await {
            emit(
                bytes_sent,
                chunks_sent,
                FileSendState::Stopped,
                None,
                started_at.elapsed(),
            );
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::Mutex;

    #[test]
    fn validates_chunk_math_and_limits() {
        assert_eq!(compute_total_chunks(0, 64), 0);
        assert_eq!(compute_total_chunks(64, 64), 1);
        assert_eq!(compute_total_chunks(65, 64), 2);
        assert_eq!(compute_total_chunks(4096, 1024), 4);

        assert!(validate_file_send_params(63, 0, 100).is_err());
        assert!(validate_file_send_params(4097, 0, 100).is_err());
        assert!(validate_file_send_params(256, 5001, 100).is_err());
        assert!(validate_file_send_params(256, 0, 0).is_err());
        assert!(validate_file_send_params(256, 0, MAX_FILE_BYTES + 1).is_err());
        assert_eq!(validate_file_send_params(128, 10, 300).unwrap(), 3);
    }

    #[tokio::test]
    async fn lazy_file_send_completes_all_chunks() {
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        let payload: Vec<u8> = (0..300u32).map(|i| (i % 251) as u8).collect();
        tmp.write_all(&payload).unwrap();
        tmp.flush().unwrap();

        let (cmd_tx, mut cmd_rx) = mpsc::channel(16);
        let received = Arc::new(Mutex::new(Vec::<u8>::new()));
        let recv_clone = Arc::clone(&received);
        tokio::spawn(async move {
            while let Some(cmd) = cmd_rx.recv().await {
                if let SerialSessionCommand::Send { data, reply, .. } = cmd {
                    recv_clone.lock().unwrap().extend_from_slice(&data);
                    let _ = reply.send(Ok(()));
                }
            }
        });

        let events = Arc::new(Mutex::new(Vec::new()));
        let ev_clone = Arc::clone(&events);
        let sink = SerialEventSink::from_fn(move |ev| {
            ev_clone.lock().unwrap().push(ev);
        });

        let done = Arc::new(AtomicBool::new(false));
        let done_clone = Arc::clone(&done);
        let req = FileSendRequest {
            session_id: "s-1".to_string(),
            file_path: tmp.path().to_string_lossy().into_owned(),
            chunk_size: 128,
            interval_ms: 0,
            target_client_id: None,
        };
        spawn_file_send(req, cmd_tx, sink, Arc::new(AtomicBool::new(false)), move || {
            done_clone.store(true, Ordering::SeqCst);
        })
        .unwrap();

        tokio::time::timeout(Duration::from_secs(2), async {
            while !done.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();

        assert_eq!(*received.lock().unwrap(), payload);
        let last = events.lock().unwrap().last().cloned().unwrap();
        match last {
            SerialStreamEvent::FileSendProgress(p) => {
                assert_eq!(p.state, FileSendState::Completed);
                assert_eq!(p.bytes_sent, 300);
                assert_eq!(p.total_bytes, 300);
                assert_eq!(p.chunks_sent, 3);
                assert_eq!(p.total_chunks, 3);
            }
            _ => panic!("expected FileSendProgress"),
        }
    }

    #[tokio::test]
    async fn file_send_stops_cleanly_on_cancel() {
        let mut tmp = tempfile::NamedTempFile::new().unwrap();
        tmp.write_all(&vec![0x5Au8; 640]).unwrap();
        tmp.flush().unwrap();

        let (cmd_tx, mut cmd_rx) = mpsc::channel(16);
        let chunks = Arc::new(Mutex::new(0usize));
        let chunks_clone = Arc::clone(&chunks);
        tokio::spawn(async move {
            while let Some(cmd) = cmd_rx.recv().await {
                if let SerialSessionCommand::Send { reply, .. } = cmd {
                    *chunks_clone.lock().unwrap() += 1;
                    let _ = reply.send(Ok(()));
                }
            }
        });

        let events = Arc::new(Mutex::new(Vec::new()));
        let ev_clone = Arc::clone(&events);
        let sink = SerialEventSink::from_fn(move |ev| {
            ev_clone.lock().unwrap().push(ev);
        });

        let cancel = Arc::new(AtomicBool::new(false));
        let done = Arc::new(AtomicBool::new(false));
        let done_clone = Arc::clone(&done);
        let req = FileSendRequest {
            session_id: "s-cancel".to_string(),
            file_path: tmp.path().to_string_lossy().into_owned(),
            chunk_size: 64,
            interval_ms: 200,
            target_client_id: None,
        };
        spawn_file_send(req, cmd_tx, sink, Arc::clone(&cancel), move || {
            done_clone.store(true, Ordering::SeqCst);
        })
        .unwrap();

        tokio::time::sleep(Duration::from_millis(40)).await;
        cancel.store(true, Ordering::Relaxed);

        tokio::time::timeout(Duration::from_secs(2), async {
            while !done.load(Ordering::SeqCst) {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();

        assert!(*chunks.lock().unwrap() < 10, "should cancel before finishing all 10 chunks");
        let last = events.lock().unwrap().last().cloned().unwrap();
        match last {
            SerialStreamEvent::FileSendProgress(p) => {
                assert_eq!(p.state, FileSendState::Stopped);
            }
            _ => panic!("expected FileSendProgress::Stopped"),
        }
    }
}
