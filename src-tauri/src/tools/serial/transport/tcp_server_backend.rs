use std::collections::HashMap;
use std::net::SocketAddr;
use std::time::{Duration, Instant};

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::framer::StreamFramer;
use crate::tools::serial::recorder::SerialFileRecorder;
use crate::tools::serial::transport::{
    flush_batch, handle_start_recording, handle_stop_recording, make_frame, now_ms,
    push_and_maybe_flush, sanitize_target_slug, tap_rx, SerialEventSink, SerialSessionCommand,
    SerialTransportHandle, BATCH_INTERVAL_MS, CMD_CHANNEL_CAPACITY, RECORDER_FLUSH_MS,
    STATS_INTERVAL_MS,
};
use crate::tools::serial::types::{
    FrameParserConfig, SerialConnectResult, SerialConnectionStatus, SerialFrame,
    SerialFrameDirection, SerialRecordingStatus, SerialStreamEvent, TcpPeerInfo,
};

const READ_BUF_SIZE: usize = 8192;
const FRAMER_POLL_MS: u64 = 5;
const CLIENT_TX_CAPACITY: usize = 128;

struct ClientEntry {
    addr: SocketAddr,
    info: TcpPeerInfo,
    tx: mpsc::Sender<Vec<u8>>,
    framer: StreamFramer,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

enum ClientEvent {
    Data { client_id: String, bytes: Vec<u8> },
    Disconnected { client_id: String },
}

/// Start a multi-client TCP server session.
pub async fn start_tcp_server_session(
    session_id: String,
    bind_host: String,
    port: u16,
    parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
) -> AppResult<SerialTransportHandle> {
    let bind_addr = format!("{bind_host}:{port}");
    let listener = TcpListener::bind(&bind_addr)
        .await
        .map_err(|e| AppError::Serial(format!("Failed to bind TCP server on {bind_addr}: {e}")))?;
    let local_addr = listener
        .local_addr()
        .map_err(|e| AppError::Serial(format!("Failed to read TCP server local addr: {e}")))?;

    let target_label = format!("Listen {local_addr}");
    let connect_result = SerialConnectResult {
        session_id: session_id.clone(),
        target_label: target_label.clone(),
        is_server: true,
        dtr: false,
        rts: false,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (finished_tx, finished_rx) = oneshot::channel();
    let task_session_id = session_id.clone();

    tokio::spawn(async move {
        run_tcp_server_loop(
            task_session_id,
            local_addr,
            listener,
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

fn emit_client_list(sink: &SerialEventSink, session_id: &str, clients: &HashMap<String, ClientEntry>) {
    let mut list: Vec<TcpPeerInfo> = clients.values().map(|c| c.info.clone()).collect();
    list.sort_by_key(|c| (c.connected_at_ms, c.id.clone()));
    sink.emit(SerialStreamEvent::ClientListChanged {
        session_id: session_id.to_string(),
        clients: list,
    });
}

async fn run_tcp_server_loop(
    session_id: String,
    local_addr: SocketAddr,
    listener: TcpListener,
    mut parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
    mut cmd_rx: mpsc::Receiver<SerialSessionCommand>,
) {
    let mut clients: HashMap<String, ClientEntry> = HashMap::new();
    let (client_ev_tx, mut client_ev_rx) = mpsc::channel::<ClientEvent>(256);
    let mut next_client_num: u64 = 1;

    let mut recorder: Option<SerialFileRecorder> = None;
    let target_slug = sanitize_target_slug(&format!("tcp_srv_{local_addr}"));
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

    emit_client_list(&sink, &session_id, &clients);

    loop {
        tokio::select! {
            accept_res = listener.accept() => {
                match accept_res {
                    Ok((stream, peer_addr)) => {
                        let _ = stream.set_nodelay(true);
                        let client_id = format!("client-{next_client_num}");
                        next_client_num += 1;

                        let (tx, mut rx) = mpsc::channel::<Vec<u8>>(CLIENT_TX_CAPACITY);
                        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();
                        let ev_tx = client_ev_tx.clone();
                        let task_client_id = client_id.clone();

                        tokio::spawn(async move {
                            let (mut reader, mut writer) = stream.into_split();
                            let mut buf = vec![0u8; READ_BUF_SIZE];
                            loop {
                                tokio::select! {
                                    _ = &mut shutdown_rx => {
                                        let _ = writer.shutdown().await;
                                        break;
                                    }
                                    maybe_out = rx.recv() => {
                                        match maybe_out {
                                            Some(bytes) => {
                                                if writer.write_all(&bytes).await.is_err() {
                                                    break;
                                                }
                                                let _ = writer.flush().await;
                                            }
                                            None => break,
                                        }
                                    }
                                    read_res = reader.read(&mut buf) => {
                                        match read_res {
                                            Ok(0) | Err(_) => break,
                                            Ok(n) => {
                                                if ev_tx
                                                    .send(ClientEvent::Data {
                                                        client_id: task_client_id.clone(),
                                                        bytes: buf[..n].to_vec(),
                                                    })
                                                    .await
                                                    .is_err()
                                                {
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            let _ = ev_tx
                                .send(ClientEvent::Disconnected {
                                    client_id: task_client_id,
                                })
                                .await;
                        });

                        let info = TcpPeerInfo {
                            id: client_id.clone(),
                            addr: peer_addr.to_string(),
                            connected_at_ms: now_ms(),
                        };
                        clients.insert(
                            client_id,
                            ClientEntry {
                                addr: peer_addr,
                                info,
                                tx,
                                framer: StreamFramer::new(parser_config.framing.clone()),
                                shutdown_tx: Some(shutdown_tx),
                            },
                        );
                        emit_client_list(&sink, &session_id, &clients);
                    }
                    Err(e) => {
                        tracing::debug!("TCP server accept error on {local_addr}: {e}");
                    }
                }
            }
            maybe_ev = client_ev_rx.recv() => {
                match maybe_ev {
                    Some(ClientEvent::Data { client_id, bytes }) => {
                        if let Some(entry) = clients.get_mut(&client_id) {
                            let len = bytes.len() as u64;
                            total_rx_bytes += len;
                            window_rx_bytes += len;
                            tap_rx(&rx_tap, &bytes);
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_raw(&bytes, SerialFrameDirection::Rx);
                            }
                            let chunks = entry.framer.push(&bytes, Instant::now());
                            for chunk in chunks {
                                let frame = make_frame(
                                    next_seq,
                                    SerialFrameDirection::Rx,
                                    chunk,
                                    Some(client_id.clone()),
                                    &parser_config,
                                );
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                        }
                    }
                    Some(ClientEvent::Disconnected { client_id }) => {
                        if let Some(mut entry) = clients.remove(&client_id) {
                            tracing::debug!("TCP client {} ({}) disconnected", entry.info.id, entry.addr);
                            if let Some(rem) = entry.framer.flush() {
                                let frame = make_frame(
                                    next_seq,
                                    SerialFrameDirection::Rx,
                                    rem,
                                    Some(client_id),
                                    &parser_config,
                                );
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                            emit_client_list(&sink, &session_id, &clients);
                        }
                    }
                    None => break,
                }
            }
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(SerialSessionCommand::Send { data, target_client_id, reply }) => {
                        let res = match target_client_id.as_deref() {
                            Some(cid) => {
                                if let Some(entry) = clients.get(cid) {
                                    entry
                                        .tx
                                        .try_send(data.clone())
                                        .map_err(|e| AppError::Serial(format!("Failed to queue TX to {cid}: {e}")))
                                } else {
                                    Err(AppError::Serial(format!("TCP client '{cid}' not found")))
                                }
                            }
                            None => {
                                if clients.is_empty() {
                                    Err(AppError::Serial("No TCP clients connected".to_string()))
                                } else {
                                    let mut sent = 0usize;
                                    for entry in clients.values() {
                                        if entry.tx.try_send(data.clone()).is_ok() {
                                            sent += 1;
                                        }
                                    }
                                    if sent == 0 {
                                        Err(AppError::Serial("Failed to send to any TCP client".to_string()))
                                    } else {
                                        Ok(())
                                    }
                                }
                            }
                        };

                        if res.is_ok() {
                            let len = data.len() as u64;
                            total_tx_bytes += len;
                            window_tx_bytes += len;
                            tx_frames += 1;
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_raw(&data, SerialFrameDirection::Tx);
                            }
                            let frame = make_frame(
                                next_seq,
                                SerialFrameDirection::Tx,
                                data,
                                target_client_id,
                                &parser_config,
                            );
                            next_seq += 1;
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_frame(&frame);
                            }
                            push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                        }
                        let _ = reply.send(res);
                    }
                    Some(SerialSessionCommand::SetSignals { reply, .. }) => {
                        let _ = reply.send(Err(AppError::Serial("DTR/RTS not supported on TCP server".to_string())));
                    }
                    Some(SerialSessionCommand::UpdateParser(new_cfg)) => {
                        for (cid, entry) in clients.iter_mut() {
                            if let Some(rem) = entry.framer.flush() {
                                let frame = make_frame(
                                    next_seq,
                                    SerialFrameDirection::Rx,
                                    rem,
                                    Some(cid.clone()),
                                    &parser_config,
                                );
                                next_seq += 1;
                                rx_frames += 1;
                                if let Some(rec) = recorder.as_mut() {
                                    let _ = rec.write_frame(&frame);
                                }
                                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                            }
                            entry.framer.update_config(new_cfg.framing.clone());
                        }
                        parser_config = new_cfg;
                    }
                    Some(SerialSessionCommand::DisconnectClient { client_id }) => {
                        if let Some(mut entry) = clients.remove(&client_id) {
                            if let Some(tx) = entry.shutdown_tx.take() {
                                let _ = tx.send(());
                            }
                            emit_client_list(&sink, &session_id, &clients);
                        }
                    }
                    Some(SerialSessionCommand::StartRecording { config, reply }) => {
                        handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                    }
                    Some(SerialSessionCommand::StopRecording { reply }) => {
                        handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                    }
                    Some(SerialSessionCommand::Stop) | None => break,
                }
            }
            _ = poll_tick.tick() => {
                let now = Instant::now();
                let mut timed_out = Vec::new();
                for (cid, entry) in clients.iter_mut() {
                    if let Some(chunk) = entry.framer.poll_timeout(now) {
                        timed_out.push((cid.clone(), chunk));
                    }
                }
                for (cid, chunk) in timed_out {
                    let frame = make_frame(
                        next_seq,
                        SerialFrameDirection::Rx,
                        chunk,
                        Some(cid),
                        &parser_config,
                    );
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

    // Shutdown all connected clients cleanly.
    for (_, mut entry) in clients.drain() {
        if let Some(tx) = entry.shutdown_tx.take() {
            let _ = tx.send(());
        }
    }
    emit_client_list(&sink, &session_id, &clients);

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
    sink.emit(SerialStreamEvent::StatusChanged {
        session_id,
        status: SerialConnectionStatus::Disconnected,
        message: None,
    });
}
