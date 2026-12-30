use std::time::{Duration, Instant};

use tokio::sync::{broadcast, mpsc, oneshot};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::protocol;
use crate::tools::serial::recorder::SerialFileRecorder;
use crate::tools::serial::transport::{
    flush_batch, handle_start_recording, handle_stop_recording, make_frame, push_and_maybe_flush,
    sanitize_target_slug, tap_rx, SerialEventSink, SerialSessionCommand, SerialTransportHandle,
    BATCH_INTERVAL_MS, CMD_CHANNEL_CAPACITY, RECORDER_FLUSH_MS, STATS_INTERVAL_MS,
};
use crate::tools::serial::types::{
    FrameParserConfig, MockSerialProfile, SerialConnectResult, SerialConnectionStatus, SerialFrame,
    SerialFrameDirection, SerialRecordingStatus, SerialStreamEvent,
};

/// Start an interactive mock serial device (`ModbusSlave` or `AtDevice`).
pub async fn start_mock_session(
    session_id: String,
    profile: MockSerialProfile,
    interval_ms: u64,
    parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
) -> AppResult<SerialTransportHandle> {
    let target_label = match profile {
        MockSerialProfile::ModbusSlave => "Mock Modbus RTU Slave (Addr 0x01)".to_string(),
        MockSerialProfile::AtDevice => "Mock AT Device (v1.2.0)".to_string(),
    };
    let connect_result = SerialConnectResult {
        session_id: session_id.clone(),
        target_label: target_label.clone(),
        is_server: false,
        dtr: false,
        rts: false,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (finished_tx, finished_rx) = oneshot::channel();
    let effective_interval = interval_ms.clamp(100, 60_000);

    tokio::spawn(async move {
        run_mock_loop(
            session_id,
            target_label,
            profile,
            effective_interval,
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

fn append_crc16_modbus(frame: &mut Vec<u8>) {
    let crc = protocol::crc16_modbus(frame);
    frame.extend_from_slice(&crc.to_le_bytes());
}

fn verify_modbus_crc(frame: &[u8]) -> bool {
    if frame.len() < 4 {
        return false;
    }
    let payload = &frame[..frame.len() - 2];
    let expected = protocol::crc16_modbus(payload);
    let actual = u16::from_le_bytes([frame[frame.len() - 2], frame[frame.len() - 1]]);
    expected == actual
}

struct ModbusSlaveState {
    holding_regs: Vec<u16>,
    input_regs: Vec<u16>,
    rx_buf: Vec<u8>,
    telemetry_seq: u16,
}

impl ModbusSlaveState {
    fn new() -> Self {
        // Default realistic sensor registers:
        // [0] temp * 10 (254 = 25.4 C)
        // [1] humidity * 10 (562 = 56.2 %)
        // [2] bus voltage mV (3302)
        // [3] current mA (145)
        // [4] status flags (0x0001 = OK)
        // [5] alarm threshold temp * 10 (600 = 60.0 C)
        let mut holding_regs = vec![0u16; 64];
        holding_regs[0] = 254;
        holding_regs[1] = 562;
        holding_regs[2] = 3302;
        holding_regs[3] = 145;
        holding_regs[4] = 0x0001;
        holding_regs[5] = 600;
        for i in 6..holding_regs.len() {
            holding_regs[i] = (i as u16) * 10;
        }

        let mut input_regs = vec![0u16; 64];
        input_regs[0] = 251;
        input_regs[1] = 558;
        input_regs[2] = 3298;
        input_regs[3] = 142;
        input_regs[4] = 1234;
        for i in 5..input_regs.len() {
            input_regs[i] = 100 + (i as u16) * 7;
        }

        Self {
            holding_regs,
            input_regs,
            rx_buf: Vec::new(),
            telemetry_seq: 0,
        }
    }

    fn feed_tx(&mut self, data: &[u8]) -> Vec<Vec<u8>> {
        self.rx_buf.extend_from_slice(data);
        if self.rx_buf.len() > 1024 {
            let drain = self.rx_buf.len() - 512;
            self.rx_buf.drain(..drain);
        }

        let mut responses = Vec::new();
        while self.rx_buf.len() >= 8 {
            let fc = self.rx_buf[1];
            if matches!(fc, 0x03 | 0x04 | 0x06) {
                let candidate = self.rx_buf[..8].to_vec();
                if verify_modbus_crc(&candidate) {
                    self.rx_buf.drain(..8);
                    if let Some(resp) = self.handle_request(&candidate) {
                        responses.push(resp);
                    }
                    continue;
                }
            }
            // Drop one byte to resync.
            self.rx_buf.remove(0);
        }
        responses
    }

    fn handle_request(&mut self, req: &[u8]) -> Option<Vec<u8>> {
        let slave = req[0];
        let fc = req[1];
        let addr = u16::from_be_bytes([req[2], req[3]]) as usize;
        let val_or_qty = u16::from_be_bytes([req[4], req[5]]);

        match fc {
            0x03 | 0x04 => {
                let qty = val_or_qty as usize;
                let regs = if fc == 0x03 {
                    &self.holding_regs
                } else {
                    &self.input_regs
                };
                if qty == 0 || qty > 125 || addr.saturating_add(qty) > regs.len() {
                    let mut exc = vec![slave, fc | 0x80, 0x02]; // Illegal Data Address
                    append_crc16_modbus(&mut exc);
                    return Some(exc);
                }
                let mut resp = Vec::with_capacity(5 + qty * 2);
                resp.push(slave);
                resp.push(fc);
                resp.push((qty * 2) as u8);
                for &r in &regs[addr..addr + qty] {
                    resp.extend_from_slice(&r.to_be_bytes());
                }
                append_crc16_modbus(&mut resp);
                Some(resp)
            }
            0x06 => {
                if addr >= self.holding_regs.len() {
                    let mut exc = vec![slave, fc | 0x80, 0x02];
                    append_crc16_modbus(&mut exc);
                    return Some(exc);
                }
                self.holding_regs[addr] = val_or_qty;
                // FC06 normal response echoes the exact 8-byte request.
                Some(req.to_vec())
            }
            _ => None,
        }
    }

    fn next_telemetry(&mut self) -> Vec<u8> {
        self.telemetry_seq = self.telemetry_seq.wrapping_add(1);
        let temp = 250u16.wrapping_add(self.telemetry_seq % 20);
        let humi = 550u16.wrapping_add((self.telemetry_seq.wrapping_mul(3)) % 30);
        let vbus = 3290u16.wrapping_add(self.telemetry_seq % 25);
        self.holding_regs[0] = temp;
        self.holding_regs[1] = humi;
        self.holding_regs[2] = vbus;
        self.holding_regs[4] = self.telemetry_seq;

        let mut resp = vec![0x01, 0x03, 0x08];
        for reg in [temp, humi, vbus, self.telemetry_seq] {
            resp.extend_from_slice(&reg.to_be_bytes());
        }
        append_crc16_modbus(&mut resp);
        resp
    }
}

struct AtDeviceState {
    started_at: Instant,
    rx_buf: String,
    heartbeat_seq: u64,
}

impl AtDeviceState {
    fn new() -> Self {
        Self {
            started_at: Instant::now(),
            rx_buf: String::new(),
            heartbeat_seq: 0,
        }
    }

    fn feed_tx(&mut self, data: &[u8]) -> Vec<Vec<u8>> {
        let text = String::from_utf8_lossy(data);
        let had_eol = text.contains('\r') || text.contains('\n');
        self.rx_buf.push_str(&text);
        if self.rx_buf.len() > 2048 {
            self.rx_buf.clear();
        }

        let mut responses = Vec::new();
        while let Some(pos) = self.rx_buf.find(['\r', '\n']) {
            let line = self.rx_buf[..pos].trim().to_string();
            let rest = self.rx_buf[pos + 1..].trim_start_matches(['\r', '\n']);
            self.rx_buf = rest.to_string();
            if !line.is_empty() {
                responses.push(self.handle_command(&line));
            }
        }

        // Also handle bare known commands sent without trailing CRLF.
        if !had_eol && !self.rx_buf.trim().is_empty() {
            let upper = self.rx_buf.trim().to_ascii_uppercase();
            if matches!(upper.as_str(), "AT" | "AT+VER" | "AT+INFO" | "PING") {
                let line = self.rx_buf.trim().to_string();
                self.rx_buf.clear();
                responses.push(self.handle_command(&line));
            }
        }

        responses
    }

    fn handle_command(&self, raw: &str) -> Vec<u8> {
        let upper = raw.trim().to_ascii_uppercase();
        let uptime_s = self.started_at.elapsed().as_secs();
        let resp = match upper.as_str() {
            "AT" => "OK\r\n".to_string(),
            "AT+VER" => "+VER:1.2.0\r\nOK\r\n".to_string(),
            "AT+INFO" => format!(
                "{{\"device\":\"EmbeddedUtils-AT-Mock\",\"fw\":\"1.2.0\",\"hw\":\"v2.1\",\"uptime_s\":{uptime_s},\"rssi\":-48}}\r\nOK\r\n"
            ),
            "PING" => "PONG\r\n".to_string(),
            _ => format!("ERROR: unknown command '{raw}'\r\n"),
        };
        resp.into_bytes()
    }

    fn next_heartbeat(&mut self) -> Vec<u8> {
        self.heartbeat_seq += 1;
        let uptime_s = self.started_at.elapsed().as_secs();
        let temp = 26.0 + ((self.heartbeat_seq % 12) as f32) * 0.1;
        let rssi = -46i32 - ((self.heartbeat_seq % 10) as i32);
        format!(
            "[HEARTBEAT] seq={} uptime={}s temp={temp:.1}C rssi={rssi}dBm\r\n",
            self.heartbeat_seq, uptime_s
        )
        .into_bytes()
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_mock_loop(
    session_id: String,
    target_label: String,
    profile: MockSerialProfile,
    interval_ms: u64,
    mut parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
    mut cmd_rx: mpsc::Receiver<SerialSessionCommand>,
) {
    let mut modbus = ModbusSlaveState::new();
    let mut at_dev = AtDeviceState::new();
    let mut recorder: Option<SerialFileRecorder> = None;
    let target_slug = sanitize_target_slug(&target_label);

    let mut pending: Vec<SerialFrame> = Vec::with_capacity(64);
    let mut next_seq: u64 = 1;
    let mut total_rx_bytes: u64 = 0;
    let mut total_tx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut window_tx_bytes: u64 = 0;
    let mut rx_frames: u64 = 0;
    let mut tx_frames: u64 = 0;

    let mut telemetry_tick = tokio::time::interval(Duration::from_millis(interval_ms));
    let mut batch_tick = tokio::time::interval(Duration::from_millis(BATCH_INTERVAL_MS));
    let mut rec_tick = tokio::time::interval(Duration::from_millis(RECORDER_FLUSH_MS));
    let mut stats_tick = tokio::time::interval(Duration::from_millis(STATS_INTERVAL_MS));
    telemetry_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    batch_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    rec_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    stats_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

    // Avoid firing an extra instant tick at t=0 before client is ready.
    telemetry_tick.reset();

    loop {
        tokio::select! {
            maybe_cmd = cmd_rx.recv() => {
                match maybe_cmd {
                    Some(SerialSessionCommand::Send { data, reply, .. }) => {
                        let tx_len = data.len() as u64;
                        total_tx_bytes += tx_len;
                        window_tx_bytes += tx_len;
                        tx_frames += 1;
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_raw(&data, SerialFrameDirection::Tx);
                        }
                        let tx_frame = make_frame(
                            next_seq,
                            SerialFrameDirection::Tx,
                            data.clone(),
                            None,
                            &parser_config,
                        );
                        next_seq += 1;
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_frame(&tx_frame);
                        }
                        push_and_maybe_flush(&sink, &session_id, &mut pending, tx_frame);

                        let _ = reply.send(Ok(()));

                        let replies = match profile {
                            MockSerialProfile::ModbusSlave => modbus.feed_tx(&data),
                            MockSerialProfile::AtDevice => at_dev.feed_tx(&data),
                        };
                        for resp in replies {
                            let len = resp.len() as u64;
                            total_rx_bytes += len;
                            window_rx_bytes += len;
                            rx_frames += 1;
                            tap_rx(&rx_tap, &resp);
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_raw(&resp, SerialFrameDirection::Rx);
                            }
                            let rx_frame = make_frame(
                                next_seq,
                                SerialFrameDirection::Rx,
                                resp,
                                None,
                                &parser_config,
                            );
                            next_seq += 1;
                            if let Some(rec) = recorder.as_mut() {
                                let _ = rec.write_frame(&rx_frame);
                            }
                            push_and_maybe_flush(&sink, &session_id, &mut pending, rx_frame);
                        }
                        flush_batch(&sink, &session_id, &mut pending);
                    }
                    Some(SerialSessionCommand::SetSignals { reply, .. }) => {
                        let _ = reply.send(Err(AppError::Serial("DTR/RTS not supported on Mock device".to_string())));
                    }
                    Some(SerialSessionCommand::UpdateParser(new_cfg)) => {
                        parser_config = new_cfg;
                    }
                    Some(SerialSessionCommand::DisconnectClient { .. }) => {}
                    Some(SerialSessionCommand::StartRecording { config, reply }) => {
                        handle_start_recording(&mut recorder, &sink, &session_id, &target_slug, config, reply);
                    }
                    Some(SerialSessionCommand::StopRecording { reply }) => {
                        handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                    }
                    Some(SerialSessionCommand::Stop) | None => break,
                }
            }
            _ = telemetry_tick.tick() => {
                let bytes = match profile {
                    MockSerialProfile::ModbusSlave => modbus.next_telemetry(),
                    MockSerialProfile::AtDevice => at_dev.next_heartbeat(),
                };
                let len = bytes.len() as u64;
                total_rx_bytes += len;
                window_rx_bytes += len;
                rx_frames += 1;
                tap_rx(&rx_tap, &bytes);
                if let Some(rec) = recorder.as_mut() {
                    let _ = rec.write_raw(&bytes, SerialFrameDirection::Rx);
                }
                let frame = make_frame(
                    next_seq,
                    SerialFrameDirection::Rx,
                    bytes,
                    None,
                    &parser_config,
                );
                next_seq += 1;
                if let Some(rec) = recorder.as_mut() {
                    let _ = rec.write_frame(&frame);
                }
                push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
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
    sink.emit(SerialStreamEvent::StatusChanged {
        session_id,
        status: SerialConnectionStatus::Disconnected,
        message: None,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use crate::tools::serial::types::{
        FrameChecksumMode, FrameProtocolMode, FramingConfig,
    };

    fn default_modbus_parser() -> FrameParserConfig {
        FrameParserConfig {
            framing: FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 4096,
            },
            checksum_mode: FrameChecksumMode::Crc16ModbusLe,
            protocol_mode: FrameProtocolMode::ModbusRtu,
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
    async fn modbus_slave_fc03_fc06_roundtrip() {
        let (sink, events) = collect_sink();
        let (rx_tap, _) = broadcast::channel(16);
        let handle = start_mock_session(
            "mock-mb".to_string(),
            MockSerialProfile::ModbusSlave,
            5000,
            default_modbus_parser(),
            sink,
            rx_tap,
        )
        .await
        .unwrap();

        // Build FC06 write single register: slave=1, addr=0x0000, value=0x012C (300)
        let mut fc06 = vec![0x01, 0x06, 0x00, 0x00, 0x01, 0x2C];
        append_crc16_modbus(&mut fc06);
        let (tx, rx) = oneshot::channel();
        handle
            .cmd_tx
            .send(SerialSessionCommand::Send {
                data: fc06.clone(),
                target_client_id: None,
                reply: tx,
            })
            .await
            .unwrap();
        rx.await.unwrap().unwrap();

        // Build FC03 read 2 holding registers from 0x0000
        let mut fc03 = vec![0x01, 0x03, 0x00, 0x00, 0x00, 0x02];
        append_crc16_modbus(&mut fc03);
        let (tx2, rx2) = oneshot::channel();
        handle
            .cmd_tx
            .send(SerialSessionCommand::Send {
                data: fc03,
                target_client_id: None,
                reply: tx2,
            })
            .await
            .unwrap();
        rx2.await.unwrap().unwrap();

        tokio::time::sleep(Duration::from_millis(40)).await;
        let _ = handle.cmd_tx.send(SerialSessionCommand::Stop).await;
        if let Some(done) = handle.finished {
            let _ = tokio::time::timeout(Duration::from_secs(2), done).await;
        }

        let rx_frames: Vec<SerialFrame> = events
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

        assert!(rx_frames.len() >= 2, "expected FC06 echo and FC03 reply");
        assert_eq!(rx_frames[0].bytes, fc06);
        assert_eq!(rx_frames[0].checksum_valid, Some(true));

        let resp = &rx_frames[1];
        assert_eq!(resp.bytes[0], 0x01);
        assert_eq!(resp.bytes[1], 0x03);
        assert_eq!(resp.bytes[2], 0x04);
        assert_eq!(&resp.bytes[3..5], &0x012Cu16.to_be_bytes());
        assert_eq!(resp.checksum_valid, Some(true));
        assert!(verify_modbus_crc(&resp.bytes));
    }

    #[tokio::test]
    async fn at_device_command_roundtrip() {
        let (sink, events) = collect_sink();
        let parser = FrameParserConfig {
            framing: FramingConfig::Delimiter {
                delimiter_hex: "0A".to_string(),
                include_delimiter: true,
                max_frame_bytes: 1024,
            },
            checksum_mode: FrameChecksumMode::None,
            protocol_mode: FrameProtocolMode::None,
            template: None,
            checksum_skip_bytes: 0,
        };
        let (rx_tap, _) = broadcast::channel(16);
        let handle = start_mock_session(
            "mock-at".to_string(),
            MockSerialProfile::AtDevice,
            5000,
            parser,
            sink,
            rx_tap,
        )
        .await
        .unwrap();

        for cmd in [b"AT\r\n".as_slice(), b"AT+VER\r\n", b"AT+INFO\r\n", b"PING\r\n"] {
            let (tx, rx) = oneshot::channel();
            handle
                .cmd_tx
                .send(SerialSessionCommand::Send {
                    data: cmd.to_vec(),
                    target_client_id: None,
                    reply: tx,
                })
                .await
                .unwrap();
            rx.await.unwrap().unwrap();
        }

        tokio::time::sleep(Duration::from_millis(40)).await;
        let _ = handle.cmd_tx.send(SerialSessionCommand::Stop).await;
        if let Some(done) = handle.finished {
            let _ = tokio::time::timeout(Duration::from_secs(2), done).await;
        }

        let rx_text: String = events
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .map(|f| f.text.clone())
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();

        assert!(rx_text.contains("OK\r\n"), "missing OK: {rx_text}");
        assert!(rx_text.contains("+VER:1.2.0"), "missing VER: {rx_text}");
        assert!(rx_text.contains("EmbeddedUtils-AT-Mock"), "missing INFO: {rx_text}");
        assert!(rx_text.contains("PONG"), "missing PONG: {rx_text}");
    }
}
