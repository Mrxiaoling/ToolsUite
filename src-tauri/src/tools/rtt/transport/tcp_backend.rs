use std::time::Duration;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot};

use crate::core::error::AppError;
use crate::tools::rtt::recorder::RttFileRecorder;
use crate::tools::rtt::transport::{
    flush_batch, make_chunk, EventSink, SessionCommand, TransportHandle, BATCH_INTERVAL_MS,
    BATCH_MAX_BYTES, CMD_CHANNEL_CAPACITY, STATS_INTERVAL_MS,
};
use crate::tools::rtt::types::{
    RecordingStatus, RttChannelInfo, RttConnectResult, RttConnectionStatus, RttDataChunk,
    RttStreamEvent,
};

const READ_BUF_SIZE: usize = 8192;
const INITIAL_BACKOFF_MS: u64 = 500;
const MAX_BACKOFF_MS: u64 = 10_000;

/// Connect to a TCP RTT server (e.g. J-Link RTT Server on port 19021 or OpenOCD).
pub async fn start_tcp_session(
    session_id: String,
    host: String,
    port: u16,
    auto_reconnect: bool,
    sink: EventSink,
) -> Result<TransportHandle, AppError> {
    let addr = format!("{host}:{port}");
    let stream = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr))
        .await
        .map_err(|_| AppError::Rtt(format!("TCP connect timeout to {addr}")))?
        .map_err(|e| AppError::Rtt(format!("Failed to connect TCP {addr}: {e}")))?;
    let _ = stream.set_nodelay(true);

    let connect_result = RttConnectResult {
        session_id: session_id.clone(),
        target_label: format!("TCP {addr}"),
        up_channels: vec![RttChannelInfo {
            number: 0,
            name: "TCP Stream".to_string(),
            buffer_size: None,
        }],
        down_channels: vec![RttChannelInfo {
            number: 0,
            name: "TCP TX".to_string(),
            buffer_size: None,
        }],
        control_block_addr: None,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let task_session_id = session_id.clone();

    tokio::spawn(async move {
        run_tcp_loop(task_session_id, addr, auto_reconnect, stream, sink, cmd_rx).await;
    });

    Ok(TransportHandle {
        connect_result,
        cmd_tx,
    })
}

async fn run_tcp_loop(
    session_id: String,
    addr: String,
    auto_reconnect: bool,
    initial_stream: TcpStream,
    sink: EventSink,
    mut cmd_rx: mpsc::Receiver<SessionCommand>,
) {
    let mut current_stream = Some(initial_stream);
    let mut backoff_ms = INITIAL_BACKOFF_MS;
    let mut total_rx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut pending: Vec<RttDataChunk> = Vec::with_capacity(64);
    let mut pending_bytes: usize = 0;
    let mut recorder: Option<RttFileRecorder> = None;
    let mut disconnect_reply: Option<oneshot::Sender<()>> = None;
    let target_slug = addr.replace([':', '.'], "_");

    let mut batch_tick = tokio::time::interval(Duration::from_millis(BATCH_INTERVAL_MS));
    let mut stats_tick = tokio::time::interval(Duration::from_millis(STATS_INTERVAL_MS));
    batch_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    'outer: loop {
        let stream = match current_stream.take() {
            Some(s) => s,
            None => {
                if !auto_reconnect {
                    break 'outer;
                }
                sink(RttStreamEvent::StatusChanged {
                    session_id: session_id.clone(),
                    status: RttConnectionStatus::Reconnecting,
                    message: Some(format!("Reconnecting to {addr} in {backoff_ms}ms...")),
                });

                let sleep = tokio::time::sleep(Duration::from_millis(backoff_ms));
                tokio::pin!(sleep);
                loop {
                    tokio::select! {
                        _ = &mut sleep => break,
                        maybe_cmd = cmd_rx.recv() => {
                            match maybe_cmd {
                                Some(SessionCommand::Disconnect { reply }) => {
                                    disconnect_reply = Some(reply);
                                    break 'outer;
                                }
                                Some(SessionCommand::SendDown { reply, .. }) => {
                                    let _ = reply.send(Err(AppError::Rtt("TCP session is reconnecting".to_string())));
                                }
                                Some(SessionCommand::StartRecording { config, reply }) => {
                                    handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                                }
                                Some(SessionCommand::StopRecording { reply }) => {
                                    handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                                }
                                None => break 'outer,
                            }
                        }
                    }
                }

                match tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr)).await {
                    Ok(Ok(s)) => {
                        let _ = s.set_nodelay(true);
                        backoff_ms = INITIAL_BACKOFF_MS;
                        sink(RttStreamEvent::StatusChanged {
                            session_id: session_id.clone(),
                            status: RttConnectionStatus::Connected,
                            message: Some(format!("Reconnected to {addr}")),
                        });
                        s
                    }
                    Ok(Err(e)) => {
                        tracing::debug!("TCP reconnect failed for {addr}: {e}");
                        backoff_ms = (backoff_ms * 2).min(MAX_BACKOFF_MS);
                        continue 'outer;
                    }
                    Err(_) => {
                        backoff_ms = (backoff_ms * 2).min(MAX_BACKOFF_MS);
                        continue 'outer;
                    }
                }
            }
        };

        let (mut reader, mut writer) = stream.into_split();
        let mut buf = vec![0u8; READ_BUF_SIZE];

        loop {
            tokio::select! {
                read_res = reader.read(&mut buf) => {
                    match read_res {
                        Ok(0) => {
                            flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                            if auto_reconnect {
                                break;
                            }
                            sink(RttStreamEvent::Error {
                                session_id: session_id.clone(),
                                code: "RTT_ERROR".to_string(),
                                message: format!("Remote TCP peer {addr} closed connection"),
                            });
                            break 'outer;
                        }
                        Ok(n) => {
                            let bytes = buf[..n].to_vec();
                            total_rx_bytes += n as u64;
                            window_rx_bytes += n as u64;
                            let chunk = make_chunk(0, bytes);
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_chunk(&chunk);
                            }
                            pending_bytes += n;
                            pending.push(chunk);
                            if pending_bytes >= BATCH_MAX_BYTES {
                                flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                            }
                        }
                        Err(e) => {
                            flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                            if auto_reconnect {
                                sink(RttStreamEvent::StatusChanged {
                                    session_id: session_id.clone(),
                                    status: RttConnectionStatus::Reconnecting,
                                    message: Some(format!("Read error: {e}")),
                                });
                                break;
                            }
                            sink(RttStreamEvent::Error {
                                session_id: session_id.clone(),
                                code: "RTT_ERROR".to_string(),
                                message: format!("TCP read error: {e}"),
                            });
                            break 'outer;
                        }
                    }
                }
                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SessionCommand::SendDown { channel, data, reply }) => {
                            if channel != 0 {
                                let _ = reply.send(Err(AppError::Rtt(format!("TCP transport only supports down channel 0 (got {channel})"))));
                                continue;
                            }
                            let res = writer
                                .write_all(&data)
                                .await
                                .map_err(|e| AppError::Rtt(format!("TCP write error: {e}")));
                            let _ = writer.flush().await;
                            let _ = reply.send(res);
                        }
                        Some(SessionCommand::StartRecording { config, reply }) => {
                            handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                        }
                        Some(SessionCommand::StopRecording { reply }) => {
                            handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                        }
                        Some(SessionCommand::Disconnect { reply }) => {
                            let _ = writer.shutdown().await;
                            disconnect_reply = Some(reply);
                            break 'outer;
                        }
                        None => break 'outer,
                    }
                }
                _ = batch_tick.tick() => {
                    flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                    if let Some(rec) = recorder.as_mut() {
                        let _ = rec.flush();
                    }
                }
                _ = stats_tick.tick() => {
                    sink(RttStreamEvent::Stats {
                        session_id: session_id.clone(),
                        rx_bytes_per_sec: window_rx_bytes,
                        total_rx_bytes,
                        dropped_chunks: 0,
                    });
                    window_rx_bytes = 0;
                    if let Some(rec) = recorder.as_ref() {
                        sink(RttStreamEvent::RecordingStatus(rec.status()));
                    }
                }
            }
        }
    }

    flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
    if let Some(rec) = recorder.take() {
        let st = rec
            .finish()
            .unwrap_or_else(|_| RecordingStatus::idle(session_id.clone()));
        sink(RttStreamEvent::RecordingStatus(st));
    }
    sink(RttStreamEvent::StatusChanged {
        session_id,
        status: RttConnectionStatus::Disconnected,
        message: None,
    });
    if let Some(reply) = disconnect_reply {
        let _ = reply.send(());
    }
}

fn handle_start_recording(
    recorder: &mut Option<RttFileRecorder>,
    sink: &EventSink,
    session_id: &str,
    target_slug: &str,
    config: crate::tools::rtt::types::RecordingConfig,
    reply: oneshot::Sender<Result<RecordingStatus, AppError>>,
) {
    if let Some(old) = recorder.take() {
        let _ = old.finish();
    }
    match RttFileRecorder::new(session_id.to_string(), target_slug.to_string(), config) {
        Ok(rec) => {
            let status = rec.status();
            *recorder = Some(rec);
            sink(RttStreamEvent::RecordingStatus(status.clone()));
            let _ = reply.send(Ok(status));
        }
        Err(err) => {
            let _ = reply.send(Err(err));
        }
    }
}

fn handle_stop_recording(
    recorder: &mut Option<RttFileRecorder>,
    sink: &EventSink,
    session_id: &str,
    reply: oneshot::Sender<Result<RecordingStatus, AppError>>,
) {
    let res = if let Some(rec) = recorder.take() {
        rec.finish()
    } else {
        Ok(RecordingStatus::idle(session_id.to_string()))
    };
    if let Ok(ref status) = res {
        sink(RttStreamEvent::RecordingStatus(status.clone()));
    }
    let _ = reply.send(res);
}
