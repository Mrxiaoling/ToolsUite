use std::time::{Duration, Instant};

use tokio::sync::{mpsc, oneshot};

use crate::core::error::AppError;
use crate::tools::rtt::recorder::RttFileRecorder;
use crate::tools::rtt::transport::{
    flush_batch, make_chunk, now_ms, EventSink, SessionCommand, TransportHandle,
    BATCH_INTERVAL_MS, BATCH_MAX_BYTES, CMD_CHANNEL_CAPACITY, STATS_INTERVAL_MS,
};
use crate::tools::rtt::types::{
    RecordingStatus, RttChannelInfo, RttConnectResult, RttConnectionStatus, RttDataChunk,
    RttStreamEvent,
};

const MAX_BURST_LINES: u32 = 50_000;

/// Spawn an interactive mock RTT target with 2 Up channels and 1 Down channel.
pub async fn start_mock_session(
    session_id: String,
    interval_ms: u64,
    burst_lines: u32,
    with_ansi: bool,
    sink: EventSink,
) -> Result<TransportHandle, AppError> {
    let connect_result = RttConnectResult {
        session_id: session_id.clone(),
        target_label: "Mock MCU (STM32H743VI)".to_string(),
        up_channels: vec![
            RttChannelInfo {
                number: 0,
                name: "Terminal".to_string(),
                buffer_size: Some(4096),
            },
            RttChannelInfo {
                number: 1,
                name: "Telemetry".to_string(),
                buffer_size: Some(1024),
            },
        ],
        down_channels: vec![RttChannelInfo {
            number: 0,
            name: "CLI".to_string(),
            buffer_size: Some(512),
        }],
        control_block_addr: Some(0x2000_0400),
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let task_session_id = session_id.clone();
    let effective_interval = interval_ms.clamp(20, 10_000);
    let initial_burst = burst_lines.min(MAX_BURST_LINES);

    tokio::spawn(async move {
        run_mock_loop(
            task_session_id,
            effective_interval,
            initial_burst,
            with_ansi,
            sink,
            cmd_rx,
        )
        .await;
    });

    Ok(TransportHandle {
        connect_result,
        cmd_tx,
    })
}

fn style_line(with_ansi: bool, code: &str, text: &str) -> String {
    if with_ansi {
        format!("\x1b[{code}m{text}\x1b[0m\r\n")
    } else {
        format!("{text}\r\n")
    }
}

fn build_sample_log(seq: u64, with_ansi: bool) -> String {
    let up_s = seq / 2;
    let phase = seq % 8;
    match phase {
        0 => style_line(
            with_ansi,
            "32",
            &format!("[INFO] [{up_s:>5}s] [SYS] 心跳正常 CPU: {}% Heap: {}KB 自由内存充足", 12 + (seq % 28), 184 - (seq % 19)),
        ),
        1 => style_line(
            with_ansi,
            "36",
            &format!("[DBG]  [{up_s:>5}s] [SENSOR] IMU 采样完成 ax={:.2} ay={:.2} az={:.2} temp={:.1}C", 0.02 * ((seq % 7) as f32), -0.01 * ((seq % 5) as f32), 9.81, 36.2 + ((seq % 10) as f32) * 0.1),
        ),
        2 => style_line(
            with_ansi,
            "33",
            &format!("[WARN] [{up_s:>5}s] [CAN] 总线负载偏高 load={}% rx_err=0 tx_retry={}", 68 + (seq % 20), seq % 3),
        ),
        3 => style_line(
            with_ansi,
            "32",
            &format!("[INFO] [{up_s:>5}s] [RTOS] Tasks: main(18%) comm(9%) sensor(14%) idle(59%) | tick={}", seq * 500),
        ),
        4 => style_line(
            with_ansi,
            "31;1",
            &format!("[ERR]  [{up_s:>5}s] [NET] MQTT 重连超时 (#{}), 等待下一次重试 (backoff=2s)", (seq % 9) + 1),
        ),
        5 => style_line(
            with_ansi,
            "35",
            &format!("[INFO] [{up_s:>5}s] [FW] DMA 环形缓冲水位 high={}B/4096B 丢包=0", 512 + ((seq * 73) % 1024)),
        ),
        6 => style_line(
            with_ansi,
            "90",
            &format!("[DBG]  [{up_s:>5}s] [SPI] Flash JEDEC ID=0xEF4018 read_page={} ok", 120 + (seq % 40)),
        ),
        _ => style_line(
            with_ansi,
            "32",
            &format!("[INFO] [{up_s:>5}s] [BLE] 广播包已发送 rssi=-{}dBm conn=1", 48 + (seq % 18)),
        ),
    }
}

fn build_telemetry_frame(seq: u64) -> Vec<u8> {
    let vbus = 3.29 + ((seq % 9) as f64) * 0.01;
    let temp = 37.5 + ((seq % 15) as f64) * 0.2;
    let rpm = 1480 + (seq % 120);
    format!(
        "{{\"seq\":{seq},\"ts\":{},\"vbus\":{vbus:.2},\"temp\":{temp:.1},\"rpm\":{rpm}}}\r\n",
        now_ms()
    )
    .into_bytes()
}

fn record_chunk(recorder: &mut Option<RttFileRecorder>, chunk: &RttDataChunk) {
    if let Some(rec) = recorder.as_mut() {
        let _ = rec.write_chunk(chunk);
    }
}

fn emit_cli_response(
    sink: &EventSink,
    session_id: &str,
    recorder: &mut Option<RttFileRecorder>,
    pending: &mut Vec<RttDataChunk>,
    pending_bytes: &mut usize,
    total_rx_bytes: &mut u64,
    window_rx_bytes: &mut u64,
    text: String,
) {
    let bytes = text.into_bytes();
    let len = bytes.len();
    *total_rx_bytes += len as u64;
    *window_rx_bytes += len as u64;
    let chunk = make_chunk(0, bytes);
    record_chunk(recorder, &chunk);
    *pending_bytes += len;
    pending.push(chunk);
    flush_batch(sink, session_id, pending, pending_bytes);
}

fn handle_cli_command(
    raw_cmd: &str,
    seq: &mut u64,
    with_ansi: bool,
    total_rx_bytes: u64,
    uptime_secs: u64,
) -> (Vec<String>, u32) {
    let cmd = raw_cmd.trim();
    if cmd.is_empty() {
        return (vec![], 0);
    }
    let lower = cmd.to_ascii_lowercase();
    let mut parts = lower.split_whitespace();
    match parts.next().unwrap_or("") {
        "help" => {
            let lines = vec![
                style_line(with_ansi, "1;36", "[CLI] 可用模拟命令 / Available mock commands:"),
                "  help              - 显示帮助信息\r\n".to_string(),
                "  status            - 打印当前系统运行状态\r\n".to_string(),
                "  burst <N>         - 快速突发发送 N 条日志 (最大 50000)\r\n".to_string(),
                "  echo <text>       - 原样回显输入文本\r\n".to_string(),
                "  reboot            - 模拟 MCU 软复位重启日志\r\n".to_string(),
            ];
            (lines, 0)
        }
        "status" => {
            let lines = vec![style_line(
                with_ansi,
                "32",
                &format!(
                    "[STATUS] MCU=STM32H743VI uptime={}s seq={} rx_bytes={}B tasks=4 heap_free=172KB",
                    uptime_secs, seq, total_rx_bytes
                ),
            )];
            (lines, 0)
        }
        "burst" => {
            let n = parts
                .next()
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1000)
                .min(MAX_BURST_LINES);
            let lines = vec![style_line(
                with_ansi,
                "33",
                &format!("[CLI] Starting burst of {n} log lines..."),
            )];
            (lines, n)
        }
        "echo" => {
            let payload = cmd
                .split_once(char::is_whitespace)
                .map(|(_, rest)| rest.trim())
                .unwrap_or("");
            (vec![format!("[ECHO] {payload}\r\n")], 0)
        }
        "reboot" => {
            let lines = vec![
                style_line(with_ansi, "31", "[SYS] Software reset requested (NVIC_SystemReset)..."),
                style_line(with_ansi, "36", "[BOOT] EmbeddedUtils Mock MCU v2.4.0"),
                style_line(with_ansi, "32", "[BOOT] SEGGER RTT Control Block @ 0x20000400 READY"),
            ];
            (lines, 0)
        }
        _ => (
            vec![style_line(
                with_ansi,
                "33",
                &format!("[CLI] Unknown command: '{cmd}'. Type 'help' for usage."),
            )],
            0,
        ),
    }
}

async fn run_mock_loop(
    session_id: String,
    interval_ms: u64,
    initial_burst: u32,
    with_ansi: bool,
    sink: EventSink,
    mut cmd_rx: mpsc::Receiver<SessionCommand>,
) {
    let started_at = Instant::now();
    let mut seq: u64 = 0;
    let mut total_rx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut pending: Vec<RttDataChunk> = Vec::with_capacity(64);
    let mut pending_bytes: usize = 0;
    let mut recorder: Option<RttFileRecorder> = None;

    let mut log_tick = tokio::time::interval(Duration::from_millis(interval_ms));
    let mut telem_tick = tokio::time::interval(Duration::from_millis((interval_ms * 2).max(500)));
    let mut batch_tick = tokio::time::interval(Duration::from_millis(BATCH_INTERVAL_MS));
    let mut stats_tick = tokio::time::interval(Duration::from_millis(STATS_INTERVAL_MS));
    log_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    telem_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    batch_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    // Emit initial startup banner
    let banner = format!(
        "{}{}",
        style_line(with_ansi, "1;32", "[BOOT] EmbeddedUtils Mock RTT Target initialized"),
        style_line(with_ansi, "36", "[BOOT] Channels: Up0=Terminal, Up1=Telemetry, Down0=CLI (type 'help')"),
    );
    emit_cli_response(
        &sink,
        &session_id,
        &mut recorder,
        &mut pending,
        &mut pending_bytes,
        &mut total_rx_bytes,
        &mut window_rx_bytes,
        banner,
    );

    // Emit optional initial burst
    if initial_burst > 0 {
        emit_burst(
            initial_burst,
            &mut seq,
            with_ansi,
            &sink,
            &session_id,
            &mut recorder,
            &mut pending,
            &mut pending_bytes,
            &mut total_rx_bytes,
            &mut window_rx_bytes,
        );
    }

    let mut disconnect_reply: Option<oneshot::Sender<()>> = None;

    loop {
        tokio::select! {
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(SessionCommand::SendDown { channel, data, reply }) => {
                        if channel != 0 {
                            let _ = reply.send(Err(AppError::Rtt(format!("Mock down channel {channel} does not exist"))));
                            continue;
                        }
                        let text = String::from_utf8_lossy(&data).into_owned();
                        let _ = reply.send(Ok(()));
                        let (responses, burst_n) = handle_cli_command(
                            &text,
                            &mut seq,
                            with_ansi,
                            total_rx_bytes,
                            started_at.elapsed().as_secs(),
                        );
                        for line in responses {
                            emit_cli_response(
                                &sink,
                                &session_id,
                                &mut recorder,
                                &mut pending,
                                &mut pending_bytes,
                                &mut total_rx_bytes,
                                &mut window_rx_bytes,
                                line,
                            );
                        }
                        if burst_n > 0 {
                            emit_burst(
                                burst_n,
                                &mut seq,
                                with_ansi,
                                &sink,
                                &session_id,
                                &mut recorder,
                                &mut pending,
                                &mut pending_bytes,
                                &mut total_rx_bytes,
                                &mut window_rx_bytes,
                            );
                        }
                    }
                    Some(SessionCommand::StartRecording { config, reply }) => {
                        if let Some(old) = recorder.take() {
                            let _ = old.finish();
                        }
                        match RttFileRecorder::new(session_id.clone(), "mock_mcu".to_string(), config) {
                            Ok(rec) => {
                                let status = rec.status();
                                recorder = Some(rec);
                                sink(RttStreamEvent::RecordingStatus(status.clone()));
                                let _ = reply.send(Ok(status));
                            }
                            Err(err) => {
                                let _ = reply.send(Err(err));
                            }
                        }
                    }
                    Some(SessionCommand::StopRecording { reply }) => {
                        let res = if let Some(rec) = recorder.take() {
                            rec.finish()
                        } else {
                            Ok(RecordingStatus::idle(session_id.clone()))
                        };
                        if let Ok(ref status) = res {
                            sink(RttStreamEvent::RecordingStatus(status.clone()));
                        }
                        let _ = reply.send(res);
                    }
                    Some(SessionCommand::Disconnect { reply }) => {
                        disconnect_reply = Some(reply);
                        break;
                    }
                    None => break,
                }
            }
            _ = log_tick.tick() => {
                seq += 1;
                let line = build_sample_log(seq, with_ansi);
                let bytes = line.into_bytes();
                let len = bytes.len();
                total_rx_bytes += len as u64;
                window_rx_bytes += len as u64;
                let chunk = make_chunk(0, bytes);
                record_chunk(&mut recorder, &chunk);
                pending_bytes += len;
                pending.push(chunk);
                if pending_bytes >= BATCH_MAX_BYTES {
                    flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                }
            }
            _ = telem_tick.tick() => {
                let bytes = build_telemetry_frame(seq);
                let len = bytes.len();
                total_rx_bytes += len as u64;
                window_rx_bytes += len as u64;
                let chunk = make_chunk(1, bytes);
                record_chunk(&mut recorder, &chunk);
                pending_bytes += len;
                pending.push(chunk);
                if pending_bytes >= BATCH_MAX_BYTES {
                    flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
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

#[allow(clippy::too_many_arguments)]
fn emit_burst(
    count: u32,
    seq: &mut u64,
    with_ansi: bool,
    sink: &EventSink,
    session_id: &str,
    recorder: &mut Option<RttFileRecorder>,
    pending: &mut Vec<RttDataChunk>,
    pending_bytes: &mut usize,
    total_rx_bytes: &mut u64,
    window_rx_bytes: &mut u64,
) {
    for i in 0..count {
        *seq += 1;
        let line = style_line(
            with_ansi,
            match i % 4 {
                0 => "32",
                1 => "36",
                2 => "33",
                _ => "31",
            },
            &format!(
                "[BURST] #{:>05}/{} seq={} payload=0x{:08X} 快速压力测试日志",
                i + 1,
                count,
                *seq,
                (*seq as u32).wrapping_mul(2654435761)
            ),
        );
        let bytes = line.into_bytes();
        let len = bytes.len();
        *total_rx_bytes += len as u64;
        *window_rx_bytes += len as u64;
        let chunk = make_chunk(0, bytes);
        record_chunk(recorder, &chunk);
        *pending_bytes += len;
        pending.push(chunk);
        if *pending_bytes >= BATCH_MAX_BYTES {
            flush_batch(sink, session_id, pending, pending_bytes);
        }
    }
    flush_batch(sink, session_id, pending, pending_bytes);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[tokio::test]
    async fn mock_help_echo_and_disconnect() {
        let events: Arc<Mutex<Vec<RttStreamEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let sink_events = Arc::clone(&events);
        let sink: EventSink = Arc::new(move |ev| {
            sink_events.lock().unwrap().push(ev);
        });

        let handle = start_mock_session("s-mock-1".to_string(), 500, 0, false, sink)
            .await
            .expect("mock start should succeed");
        assert_eq!(handle.connect_result.up_channels.len(), 2);
        assert_eq!(handle.connect_result.down_channels.len(), 1);

        let (tx_help, rx_help) = oneshot::channel();
        handle
            .cmd_tx
            .send(SessionCommand::SendDown {
                channel: 0,
                data: b"help\n".to_vec(),
                reply: tx_help,
            })
            .await
            .unwrap();
        rx_help.await.unwrap().unwrap();

        let (tx_echo, rx_echo) = oneshot::channel();
        handle
            .cmd_tx
            .send(SessionCommand::SendDown {
                channel: 0,
                data: b"echo hello_rtt\n".to_vec(),
                reply: tx_echo,
            })
            .await
            .unwrap();
        rx_echo.await.unwrap().unwrap();

        // Give the task a moment to deliver batched events
        tokio::time::sleep(Duration::from_millis(40)).await;

        let (tx_disc, rx_disc) = oneshot::channel();
        handle
            .cmd_tx
            .send(SessionCommand::Disconnect { reply: tx_disc })
            .await
            .unwrap();
        rx_disc.await.unwrap();

        let collected = events.lock().unwrap();
        let all_text: String = collected
            .iter()
            .filter_map(|ev| match ev {
                RttStreamEvent::DataBatch { chunks, .. } => {
                    Some(chunks.iter().map(|c| c.text.as_str()).collect::<String>())
                }
                _ => None,
            })
            .collect();

        assert!(all_text.contains("Available mock commands"), "help output missing: {all_text}");
        assert!(all_text.contains("[ECHO] hello_rtt"), "echo output missing: {all_text}");

        let saw_disconnected = collected.iter().any(|ev| {
            matches!(
                ev,
                RttStreamEvent::StatusChanged {
                    status: RttConnectionStatus::Disconnected,
                    ..
                }
            )
        });
        assert!(saw_disconnected, "expected Disconnected status event");
    }
}
