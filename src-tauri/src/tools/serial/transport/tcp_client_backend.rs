use std::time::{Duration, Instant};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::framer::StreamFramer;
use crate::tools::serial::recorder::SerialFileRecorder;
use crate::tools::serial::transport::{
    flush_batch, handle_start_recording, handle_stop_recording, make_frame, push_and_maybe_flush,
    sanitize_target_slug, tap_rx, SerialEventSink, SerialSessionCommand, SerialTransportHandle,
    BATCH_INTERVAL_MS, CMD_CHANNEL_CAPACITY, RECORDER_FLUSH_MS, STATS_INTERVAL_MS,
};
use crate::tools::serial::types::{
    FrameParserConfig, SerialConnectResult, SerialConnectionStatus, SerialFrame,
    SerialFrameDirection, SerialRecordingStatus, SerialStreamEvent,
};

const READ_BUF_SIZE: usize = 8192;
const INITIAL_BACKOFF_MS: u64 = 500;
const MAX_BACKOFF_MS: u64 = 10_000;
const FRAMER_POLL_MS: u64 = 5;

/// Connect to a remote TCP server in full-duplex mode with optional exponential backoff reconnect.
#[allow(clippy::too_many_arguments)]
pub async fn start_tcp_client_session(
    session_id: String,
    host: String,
    port: u16,
    auto_reconnect: bool,
    parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
) -> AppResult<SerialTransportHandle> {
    if host.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "TCP host must not be empty".to_string(),
        ));
    }
    let addr = format!("{host}:{port}");
    let stream = tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr))
        .await
        .map_err(|_| AppError::Serial(format!("TCP connect timeout to {addr}")))?
        .map_err(|e| AppError::Serial(format!("Failed to connect TCP {addr}: {e}")))?;
    let _ = stream.set_nodelay(true);

    let connect_result = SerialConnectResult {
        session_id: session_id.clone(),
        target_label: format!("TCP {addr}"),
        is_server: false,
        dtr: false,
        rts: false,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (finished_tx, finished_rx) = oneshot::channel();
    let task_session_id = session_id.clone();

    tokio::spawn(async move {
        run_tcp_client_loop(
            task_session_id,
            addr,
            auto_reconnect,
            stream,
            parser_config,
            sink,
            rx_tap,
            cmd_rx,
        )
        .await;
        let _ = finished_tx.send(());
    });

    Ok(SerialTransportHandle {
        connect_result,
        cmd_tx,
        finished: Some(finished_rx),
    })
}

#[allow(clippy::too_many_arguments)]
async fn run_tcp_client_loop(
    session_id: String,
    addr: String,
    auto_reconnect: bool,
    initial_stream: TcpStream,
    mut parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
    mut cmd_rx: mpsc::Receiver<SerialSessionCommand>,
) {
    let mut current_stream = Some(initial_stream);
    let mut backoff_ms = INITIAL_BACKOFF_MS;
    let mut framer = StreamFramer::new(parser_config.framing.clone());
    let mut recorder: Option<SerialFileRecorder> = None;
    let target_slug = sanitize_target_slug(&format!("tcp_{addr}"));

    let mut pending: Vec<SerialFrame> = Vec::with_capacity(64);
    let mut next_seq: u64 = 1;
    let mut total_rx_bytes: u64 = 0;
    let mut total_tx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut window_tx_bytes: u64 = 0;
    let mut rx_frames: u64 = 0;
    let mut tx_frames: u64 = 0;

    let mut poll_tick = tokio::time::interval(Duration::from_millis(FRAMER_POLL_MS));
    let mut batch_tick = tokio::time::interval(Duration::from_millis(BATCH_INTERVAL_MS));
    let mut rec_tick = tokio::time::interval(Duration::from_millis(RECORDER_FLUSH_MS));
    let mut stats_tick = tokio::time::interval(Duration::from_millis(STATS_INTERVAL_MS));
    poll_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    batch_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    rec_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    let mut fatal_error: Option<String> = None;

    'outer: loop {
        let stream = match current_stream.take() {
            Some(s) => s,
            None => {
                if !auto_reconnect {
                    break 'outer;
                }
                sink.emit(SerialStreamEvent::StatusChanged {
                    session_id: session_id.clone(),
                    status: SerialConnectionStatus::Reconnecting,
                    message: Some(format!("Reconnecting to {addr} in {backoff_ms}ms...")),
                });

                let sleep = tokio::time::sleep(Duration::from_millis(backoff_ms));
                tokio::pin!(sleep);
                loop {
                    tokio::select! {
                        _ = &mut sleep => break,
                        maybe_cmd = cmd_rx.recv() => {
                            match maybe_cmd {
                                Some(SerialSessionCommand::Stop) | None => break 'outer,
                                Some(SerialSessionCommand::Send { reply, .. }) => {
                                    let _ = reply.send(Err(AppError::Serial("TCP client is reconnecting".to_string())));
                                }
                                Some(SerialSessionCommand::SetSignals { reply, .. }) => {
                                    let _ = reply.send(Err(AppError::Serial("DTR/RTS not supported on TCP".to_string())));
                                }
                                Some(SerialSessionCommand::UpdateParser(new_cfg)) => {
                                    framer.update_config(new_cfg.framing.clone());
                                    parser_config = new_cfg;
                                }
                                Some(SerialSessionCommand::DisconnectClient { .. }) => {}
                                Some(SerialSessionCommand::StartRecording { config, reply }) => {
                                    handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                                }
                                Some(SerialSessionCommand::StopRecording { reply }) => {
                                    handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                                }
                            }
                        }
                    }
                }

                match tokio::time::timeout(Duration::from_secs(5), TcpStream::connect(&addr)).await {
                    Ok(Ok(s)) => {
                        let _ = s.set_nodelay(true);
                        backoff_ms = INITIAL_BACKOFF_MS;
                        sink.emit(SerialStreamEvent::StatusChanged {
                            session_id: session_id.clone(),
                            status: SerialConnectionStatus::Connected,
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
                            if let Some(rem) = framer.flush() {
                                let frame = make_frame(next_seq, SerialFrameDirection::Rx, rem, None, &parser_config);
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                pending.push(frame);
                            }
                            flush_batch(&sink, &session_id, &mut pending);
                            if auto_reconnect {
                                break;
                            }
                            fatal_error = Some(format!("Remote TCP peer {addr} closed connection"));
                            break 'outer;
                        }
                        Ok(n) => {
                            let slice = &buf[..n];
                            total_rx_bytes += n as u64;
                            window_rx_bytes += n as u64;
                            tap_rx(&rx_tap, slice);
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_raw(slice, SerialFrameDirection::Rx);
                            }
                            let chunks = framer.push(slice, Instant::now());
                            for chunk in chunks {
                                let frame = make_frame(next_seq, SerialFrameDirection::Rx, chunk, None, &parser_config);
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                        }
                        Err(e) => {
                            flush_batch(&sink, &session_id, &mut pending);
                            if auto_reconnect {
                                sink.emit(SerialStreamEvent::StatusChanged {
                                    session_id: session_id.clone(),
                                    status: SerialConnectionStatus::Reconnecting,
                                    message: Some(format!("TCP read error: {e}")),
                                });
                                break;
                            }
                            fatal_error = Some(format!("TCP read error on {addr}: {e}"));
                            break 'outer;
                        }
                    }
                }
                maybe_cmd = cmd_rx.recv() => {
                    match maybe_cmd {
                        Some(SerialSessionCommand::Send { data, reply, .. }) => {
                            let res = writer
                                .write_all(&data)
                                .await
                                .map_err(|e| AppError::Serial(format!("TCP write error: {e}")));
                            let _ = writer.flush().await;
                            if res.is_ok() {
                                let len = data.len() as u64;
                                total_tx_bytes += len;
                                window_tx_bytes += len;
                                tx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_raw(&data, SerialFrameDirection::Tx);
                                }
                                let frame = make_frame(next_seq, SerialFrameDirection::Tx, data, None, &parser_config);
                                next_seq += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                            let _ = reply.send(res);
                        }
                        Some(SerialSessionCommand::SetSignals { reply, .. }) => {
                            let _ = reply.send(Err(AppError::Serial("DTR/RTS not supported on TCP".to_string())));
                        }
                        Some(SerialSessionCommand::UpdateParser(new_cfg)) => {
                            if let Some(rem) = framer.flush() {
                                let frame = make_frame(next_seq, SerialFrameDirection::Rx, rem, None, &parser_config);
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                            framer.update_config(new_cfg.framing.clone());
                            parser_config = new_cfg;
                        }
                        Some(SerialSessionCommand::DisconnectClient { .. }) => {}
                        Some(SerialSessionCommand::StartRecording { config, reply }) => {
                            handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                        }
                        Some(SerialSessionCommand::StopRecording { reply }) => {
                            handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                        }
                        Some(SerialSessionCommand::Stop) | None => {
                            let _ = writer.shutdown().await;
                            break 'outer;
                        }
                    }
                }
                _ = poll_tick.tick() => {
                    if let Some(chunk) = framer.poll_timeout(Instant::now()) {
                        let frame = make_frame(next_seq, SerialFrameDirection::Rx, chunk, None, &parser_config);
                        next_seq += 1;
                        rx_frames += 1;
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_frame(&frame);
                        }
                        push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                    }
                }
                _ = batch_tick.tick() => {
                    flush_batch(&sink, &session_id, &mut pending);
                }
                _ = rec_tick.tick() => {
                    if let Some(rec) = recorder.as_mut() {
                        let _ = rec.flush();
                    }
                }
                _ = stats_tick.tick() => {
                    sink.emit(SerialStreamEvent::Stats {
                        session_id: session_id.clone(),
                        rx_bytes_per_sec: window_rx_bytes,
                        tx_bytes_per_sec: window_tx_bytes,
                        total_rx_bytes,
                        total_tx_bytes,
                        rx_frames,
                        tx_frames,
                    });
                    window_rx_bytes = 0;
                    window_tx_bytes = 0;
                    if let Some(rec) = recorder.as_ref() {
                        sink.emit(SerialStreamEvent::RecordingStatus(rec.status()));
                    }
                }
            }
        }
    }

    if let Some(rem) = framer.flush() {
        let frame = make_frame(next_seq, SerialFrameDirection::Rx, rem, None, &parser_config);
        rx_frames += 1;
        if let Some(rec) = recorder.as_mut() {
            let _ = rec.write_frame(&frame);
        }
        pending.push(frame);
    }
    flush_batch(&sink, &session_id, &mut pending);

    if let Some(rec) = recorder.take() {
        let st = rec
            .finish()
            .unwrap_or_else(|_| SerialRecordingStatus::idle(session_id.clone()));
        sink.emit(SerialStreamEvent::RecordingStatus(st));
    }

    sink.emit(SerialStreamEvent::Stats {
        session_id: session_id.clone(),
        rx_bytes_per_sec: window_rx_bytes,
        tx_bytes_per_sec: window_tx_bytes,
        total_rx_bytes,
        total_tx_bytes,
        rx_frames,
        tx_frames,
    });

    if let Some(msg) = fatal_error {
        sink.emit(SerialStreamEvent::Error {
            session_id: session_id.clone(),
            code: AppError::Serial(String::new()).code().to_string(),
            message: msg.clone(),
        });
        sink.emit(SerialStreamEvent::StatusChanged {
            session_id,
            status: SerialConnectionStatus::Error,
            message: Some(msg),
        });
    } else {
        sink.emit(SerialStreamEvent::StatusChanged {
            session_id,
            status: SerialConnectionStatus::Disconnected,
            message: None,
        });
    }
}
