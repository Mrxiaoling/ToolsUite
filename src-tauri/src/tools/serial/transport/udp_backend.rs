use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::net::UdpSocket;
use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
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

const UDP_MAX_DATAGRAM: usize = 65_535;

async fn resolve_remote_addr(host: Option<String>, port: Option<u16>) -> AppResult<Option<SocketAddr>> {
    match (host.as_deref().map(str::trim).filter(|s| !s.is_empty()), port) {
        (Some(h), Some(p)) => {
            if let Ok(addr) = format!("{h}:{p}").parse::<SocketAddr>() {
                return Ok(Some(addr));
            }
            let mut addrs = tokio::net::lookup_host((h, p))
                .await
                .map_err(|e| AppError::InvalidConfig(format!("Failed to resolve UDP remote '{h}:{p}': {e}")))?;
            addrs
                .next()
                .map(Some)
                .ok_or_else(|| AppError::InvalidConfig(format!("UDP remote '{h}:{p}' resolved to no addresses")))
        }
        (None, None) => Ok(None),
        _ => Err(AppError::InvalidConfig(
            "Both remote_host and remote_port must be provided together (or both omitted)".to_string(),
        )),
    }
}

/// Start a datagram-boundary-preserving UDP session.
#[allow(clippy::too_many_arguments)]
pub async fn start_udp_session(
    session_id: String,
    bind_host: String,
    bind_port: u16,
    remote_host: Option<String>,
    remote_port: Option<u16>,
    parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
) -> AppResult<SerialTransportHandle> {
    let bind_host_trimmed = bind_host.trim();
    if bind_host_trimmed.is_empty() {
        return Err(AppError::InvalidConfig(
            "UDP bind_host must not be empty".to_string(),
        ));
    }

    let default_remote = resolve_remote_addr(remote_host, remote_port).await?;
    let bind_addr = format!("{bind_host_trimmed}:{bind_port}");
    let socket = UdpSocket::bind(&bind_addr)
        .await
        .map_err(|e| AppError::Serial(format!("Failed to bind UDP socket on {bind_addr}: {e}")))?;
    let local_addr = socket
        .local_addr()
        .map_err(|e| AppError::Serial(format!("Failed to read UDP local address: {e}")))?;

    let target_label = match default_remote {
        Some(rem) => format!("UDP {local_addr} → {rem}"),
        None => format!("UDP {local_addr}"),
    };

    let connect_result = SerialConnectResult {
        session_id: session_id.clone(),
        target_label,
        is_server: true,
        dtr: false,
        rts: false,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (finished_tx, finished_rx) = oneshot::channel();
    let task_session_id = session_id.clone();

    tokio::spawn(async move {
        run_udp_loop(
            task_session_id,
            local_addr,
            Arc::new(socket),
            default_remote,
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
async fn run_udp_loop(
    session_id: String,
    local_addr: SocketAddr,
    socket: Arc<UdpSocket>,
    default_remote: Option<SocketAddr>,
    mut parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
    mut cmd_rx: mpsc::Receiver<SerialSessionCommand>,
) {
    let mut recorder: Option<SerialFileRecorder> = None;
    let target_slug = sanitize_target_slug(&format!("udp_{local_addr}"));
    let mut buf = vec![0u8; UDP_MAX_DATAGRAM];
    let mut pending: Vec<SerialFrame> = Vec::with_capacity(64);
    let mut next_seq: u64 = 1;

    let mut total_rx_bytes: u64 = 0;
    let mut total_tx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut window_tx_bytes: u64 = 0;
    let mut rx_frames: u64 = 0;
    let mut tx_frames: u64 = 0;

    let mut batch_tick = tokio::time::interval(Duration::from_millis(BATCH_INTERVAL_MS));
    let mut rec_tick = tokio::time::interval(Duration::from_millis(RECORDER_FLUSH_MS));
    let mut stats_tick = tokio::time::interval(Duration::from_millis(STATS_INTERVAL_MS));
    batch_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    rec_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    let mut fatal_error: Option<String> = None;

    loop {
        tokio::select! {
            recv_res = socket.recv_from(&mut buf) => {
                match recv_res {
                    Ok((n, peer)) => {
                        let bytes = buf[..n].to_vec();
                        total_rx_bytes += n as u64;
                        window_rx_bytes += n as u64;
                        rx_frames += 1;
                        tap_rx(&rx_tap, &bytes);
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_raw(&bytes, SerialFrameDirection::Rx);
                        }
                        // Strict datagram boundary: emit directly without stream merging.
                        let frame = make_frame(
                            next_seq,
                            SerialFrameDirection::Rx,
                            bytes,
                            Some(peer.to_string()),
                            &parser_config,
                        );
                        next_seq += 1;
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_frame(&frame);
                        }
                        push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                    }
                    Err(e) => {
                        // On Windows, ICMP port unreachable can trigger WSAECONNRESET (10054) on UDP sockets;
                        // ignore transient connection-reset errors on connectionless sockets.
                        #[cfg(windows)]
                        if e.raw_os_error() == Some(10054) {
                            tracing::debug!("Ignoring UDP WSAECONNRESET on {local_addr}");
                            continue;
                        }
                        fatal_error = Some(format!("UDP recv error on {local_addr}: {e}"));
                        break;
                    }
                }
            }
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(SerialSessionCommand::Send { data, target_client_id, reply }) => {
                        let dest_res = match target_client_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                            Some(target) => target
                                .parse::<SocketAddr>()
                                .map_err(|e| AppError::InvalidConfig(format!("Invalid UDP target address '{target}': {e}"))),
                            None => default_remote.ok_or_else(|| {
                                AppError::InvalidConfig(
                                    "No UDP remote target configured and no target_client_id provided".to_string(),
                                )
                            }),
                        };
                        let res = match dest_res {
                            Ok(dest) => match socket.send_to(&data, dest).await {
                                Ok(_) => {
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
                                        Some(dest.to_string()),
                                        &parser_config,
                                    );
                                    next_seq += 1;
                                    if let Some(rec) = recorder.as_mut() {
                                        let _ = rec.write_frame(&frame);
                                    }
                                    push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
                                    Ok(())
                                }
                                Err(e) => Err(AppError::Serial(format!("UDP send error to {dest}: {e}"))),
                            },
                            Err(e) => Err(e),
                        };
                        let _ = reply.send(res);
                    }
                    Some(SerialSessionCommand::SetSignals { reply, .. }) => {
                        let _ = reply.send(Err(AppError::Serial("DTR/RTS not supported on UDP".to_string())));
                    }
                    Some(SerialSessionCommand::UpdateParser(new_cfg)) => {
                        parser_config = new_cfg;
                    }
                    Some(SerialSessionCommand::DisconnectClient { .. }) => {
                        // UDP is connectionless.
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
    let _ = Instant::now();
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    use crate::tools::serial::types::{FrameChecksumMode, FrameProtocolMode, FramingConfig};

    fn default_parser() -> FrameParserConfig {
        FrameParserConfig {
            framing: FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 4096,
            },
            checksum_mode: FrameChecksumMode::None,
            protocol_mode: FrameProtocolMode::None,
            template: None,
            checksum_skip_bytes: 0,
        }
    }

    fn collect_sink() -> (SerialEventSink, Arc<Mutex<Vec<SerialStreamEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let clone = Arc::clone(&events);
        let sink = SerialEventSink::from_fn(move |ev| {
            clone.lock().unwrap().push(ev);
        });
        (sink, events)
    }

    #[tokio::test]
    async fn udp_dual_socket_loopback_preserves_datagram_boundaries() {
        let (sink_a, events_a) = collect_sink();
        let (sink_b, events_b) = collect_sink();
        let (tap_a, mut tap_rx_a) = broadcast::channel(16);
        let (tap_b, _) = broadcast::channel(16);

        let handle_a = start_udp_session(
            "udp-a".to_string(),
            "127.0.0.1".to_string(),
            0,
            None,
            None,
            default_parser(),
            sink_a,
            tap_a,
        )
        .await
        .unwrap();
        assert!(handle_a.connect_result.is_server);

        let port_a: u16 = handle_a
            .connect_result
            .target_label
            .rsplit(':')
            .next()
            .unwrap()
            .parse()
            .unwrap();

        let handle_b = start_udp_session(
            "udp-b".to_string(),
            "127.0.0.1".to_string(),
            0,
            Some("127.0.0.1".to_string()),
            Some(port_a),
            default_parser(),
            sink_b,
            tap_b,
        )
        .await
        .unwrap();

        // Unconfigured remote on A without target_client_id must fail with InvalidConfig.
        let (tx_err, rx_err) = oneshot::channel();
        handle_a
            .cmd_tx
            .send(SerialSessionCommand::Send {
                data: b"NO_DEST".to_vec(),
                target_client_id: None,
                reply: tx_err,
            })
            .await
            .unwrap();
        let err = rx_err.await.unwrap().unwrap_err();
        assert!(matches!(err, AppError::InvalidConfig(_)));

        // Send two distinct datagrams rapidly from B -> A.
        for payload in [b"PKT_ONE".as_slice(), b"PKT_TWO".as_slice()] {
            let (tx, rx) = oneshot::channel();
            handle_b
                .cmd_tx
                .send(SerialSessionCommand::Send {
                    data: payload.to_vec(),
                    target_client_id: None,
                    reply: tx,
                })
                .await
                .unwrap();
            rx.await.unwrap().unwrap();
        }

        // Verify rx_tap received raw datagrams on A.
        let tapped1 = tokio::time::timeout(Duration::from_secs(2), tap_rx_a.recv())
            .await
            .unwrap()
            .unwrap();
        let tapped2 = tokio::time::timeout(Duration::from_secs(2), tap_rx_a.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(tapped1, b"PKT_ONE");
        assert_eq!(tapped2, b"PKT_TWO");

        tokio::time::sleep(Duration::from_millis(60)).await;

        let rx_a: Vec<SerialFrame> = events_a
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .cloned()
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();
        assert_eq!(rx_a.len(), 2, "expected 2 separate datagram frames");
        assert_eq!(rx_a[0].bytes, b"PKT_ONE");
        assert_eq!(rx_a[1].bytes, b"PKT_TWO");
        let peer_b = rx_a[0].client_id.clone().expect("expected peer SocketAddr");

        // Reply from A -> B using target_client_id.
        let (tx_reply, rx_reply) = oneshot::channel();
        handle_a
            .cmd_tx
            .send(SerialSessionCommand::Send {
                data: b"ACK_FROM_A".to_vec(),
                target_client_id: Some(peer_b),
                reply: tx_reply,
            })
            .await
            .unwrap();
        rx_reply.await.unwrap().unwrap();

        tokio::time::sleep(Duration::from_millis(60)).await;

        let rx_b: Vec<SerialFrame> = events_b
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .cloned()
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();
        assert_eq!(rx_b.len(), 1);
        assert_eq!(rx_b[0].bytes, b"ACK_FROM_A");

        let _ = handle_a.cmd_tx.send(SerialSessionCommand::Stop).await;
        let _ = handle_b.cmd_tx.send(SerialSessionCommand::Stop).await;
        if let Some(done) = handle_a.finished {
            let _ = tokio::time::timeout(Duration::from_secs(2), done).await;
        }
        if let Some(done) = handle_b.finished {
            let _ = tokio::time::timeout(Duration::from_secs(2), done).await;
        }
    }
}
