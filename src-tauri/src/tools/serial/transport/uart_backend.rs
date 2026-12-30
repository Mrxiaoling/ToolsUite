use std::io::{self, Read, Write};
use std::time::{Duration, Instant};

use serialport::{DataBits, FlowControl, Parity, SerialPortType, StopBits};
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
    FrameParserConfig, SerialConnectResult, SerialConnectionStatus, SerialDataBits,
    SerialFlowControl, SerialFrame, SerialFrameDirection, SerialParity, SerialPortInfo,
    SerialRecordingStatus, SerialStopBits, SerialStreamEvent,
};

const UART_READ_BUF_SIZE: usize = 4096;
const UART_READ_TIMEOUT_MS: u64 = 5;

#[derive(Debug, Clone)]
pub struct UartParams {
    pub port_name: String,
    pub baud_rate: u32,
    pub data_bits: SerialDataBits,
    pub parity: SerialParity,
    pub stop_bits: SerialStopBits,
    pub flow_control: SerialFlowControl,
    pub dtr: bool,
    pub rts: bool,
}

/// Enumerate available OS serial ports, enriching USB device metadata when available.
pub fn list_serial_ports() -> AppResult<Vec<SerialPortInfo>> {
    let ports = serialport::available_ports()
        .map_err(|e| AppError::Serial(format!("Failed to enumerate serial ports: {e}")))?;

    let mut list: Vec<SerialPortInfo> = ports
        .into_iter()
        .map(|port| match port.port_type {
            SerialPortType::UsbPort(info) => {
                let description = info
                    .product
                    .clone()
                    .or_else(|| info.manufacturer.clone())
                    .or_else(|| Some("USB Serial".to_string()));
                SerialPortInfo {
                    port_name: port.port_name,
                    port_type: "usb".to_string(),
                    description,
                    manufacturer: info.manufacturer,
                    product: info.product,
                    vid: Some(info.vid),
                    pid: Some(info.pid),
                    serial_number: info.serial_number,
                }
            }
            SerialPortType::BluetoothPort => SerialPortInfo {
                port_name: port.port_name,
                port_type: "bluetooth".to_string(),
                description: Some("Bluetooth Serial".to_string()),
                manufacturer: None,
                product: None,
                vid: None,
                pid: None,
                serial_number: None,
            },
            SerialPortType::PciPort => SerialPortInfo {
                port_name: port.port_name,
                port_type: "pci".to_string(),
                description: Some("PCI Serial".to_string()),
                manufacturer: None,
                product: None,
                vid: None,
                pid: None,
                serial_number: None,
            },
            SerialPortType::Unknown => SerialPortInfo {
                port_name: port.port_name,
                port_type: "unknown".to_string(),
                description: None,
                manufacturer: None,
                product: None,
                vid: None,
                pid: None,
                serial_number: None,
            },
        })
        .collect();

    list.sort_by(|a, b| a.port_name.cmp(&b.port_name));
    Ok(list)
}

fn map_data_bits(bits: SerialDataBits) -> DataBits {
    match bits {
        SerialDataBits::Five => DataBits::Five,
        SerialDataBits::Six => DataBits::Six,
        SerialDataBits::Seven => DataBits::Seven,
        SerialDataBits::Eight => DataBits::Eight,
    }
}

fn map_parity(parity: SerialParity) -> Parity {
    match parity {
        SerialParity::None => Parity::None,
        SerialParity::Odd => Parity::Odd,
        SerialParity::Even => Parity::Even,
    }
}

fn map_stop_bits(stop_bits: SerialStopBits) -> StopBits {
    match stop_bits {
        SerialStopBits::One => StopBits::One,
        SerialStopBits::Two => StopBits::Two,
    }
}

fn map_flow_control(flow: SerialFlowControl) -> FlowControl {
    match flow {
        SerialFlowControl::None => FlowControl::None,
        SerialFlowControl::Software => FlowControl::Software,
        SerialFlowControl::Hardware => FlowControl::Hardware,
    }
}

/// Open a physical or virtual UART port and spawn a dedicated OS worker thread.
pub async fn start_uart_session(
    session_id: String,
    params: UartParams,
    parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
) -> AppResult<SerialTransportHandle> {
    if params.port_name.trim().is_empty() {
        return Err(AppError::InvalidConfig(
            "UART port_name must not be empty".to_string(),
        ));
    }
    if params.baud_rate == 0 {
        return Err(AppError::InvalidConfig(
            "UART baud_rate must be greater than 0".to_string(),
        ));
    }

    let open_params = params.clone();
    let (port, writer) = tokio::task::spawn_blocking(move || {
        let mut port = serialport::new(&open_params.port_name, open_params.baud_rate)
            .data_bits(map_data_bits(open_params.data_bits))
            .parity(map_parity(open_params.parity))
            .stop_bits(map_stop_bits(open_params.stop_bits))
            .flow_control(map_flow_control(open_params.flow_control))
            .timeout(Duration::from_millis(UART_READ_TIMEOUT_MS))
            .open()
            .map_err(|e| {
                AppError::Serial(format!(
                    "Failed to open serial port '{}': {e}",
                    open_params.port_name
                ))
            })?;

        if let Err(err) = port.write_data_terminal_ready(open_params.dtr) {
            tracing::debug!("Initial DTR set failed on {}: {err}", open_params.port_name);
        }
        if let Err(err) = port.write_request_to_send(open_params.rts) {
            tracing::debug!("Initial RTS set failed on {}: {err}", open_params.port_name);
        }

        let writer = port.try_clone().map_err(|e| {
            AppError::Serial(format!(
                "Failed to clone serial port '{}' handle: {e}",
                open_params.port_name
            ))
        })?;

        Ok::<_, AppError>((port, writer))
    })
    .await
    .map_err(|e| AppError::Serial(format!("UART open task failed: {e}")))??;

    let target_label = format!("{} @ {}", params.port_name, params.baud_rate);
    let connect_result = SerialConnectResult {
        session_id: session_id.clone(),
        target_label: target_label.clone(),
        is_server: false,
        dtr: params.dtr,
        rts: params.rts,
    };

    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (finished_tx, finished_rx) = oneshot::channel();
    let thread_name = format!("uart-{}", sanitize_target_slug(&params.port_name));

    std::thread::Builder::new()
        .name(thread_name)
        .spawn(move || {
            run_uart_loop(
                session_id,
                target_label,
                port,
                writer,
                parser_config,
                sink,
                rx_tap,
                cmd_rx,
            );
            let _ = finished_tx.send(());
        })
        .map_err(|e| AppError::Serial(format!("Failed to spawn UART worker thread: {e}")))?;

    Ok(SerialTransportHandle {
        connect_result,
        cmd_tx,
        finished: Some(finished_rx),
    })
}

#[allow(clippy::too_many_arguments)]
fn run_uart_loop(
    session_id: String,
    target_label: String,
    mut reader: Box<dyn serialport::SerialPort>,
    mut writer: Box<dyn serialport::SerialPort>,
    mut parser_config: FrameParserConfig,
    sink: SerialEventSink,
    rx_tap: broadcast::Sender<Vec<u8>>,
    mut cmd_rx: mpsc::Receiver<SerialSessionCommand>,
) {
    let mut framer = StreamFramer::new(parser_config.framing.clone());
    let mut recorder: Option<SerialFileRecorder> = None;
    let target_slug = sanitize_target_slug(&target_label);

    let mut read_buf = vec![0u8; UART_READ_BUF_SIZE];
    let mut pending: Vec<SerialFrame> = Vec::with_capacity(64);
    let mut next_seq: u64 = 1;

    let mut total_rx_bytes: u64 = 0;
    let mut total_tx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut window_tx_bytes: u64 = 0;
    let mut rx_frames: u64 = 0;
    let mut tx_frames: u64 = 0;

    let mut last_batch_flush = Instant::now();
    let mut last_stats_emit = Instant::now();
    let mut last_rec_flush = Instant::now();
    let mut fatal_error: Option<String> = None;

    'main: loop {
        // 1. Drain pending control commands without blocking reads.
        loop {
            match cmd_rx.try_recv() {
                Ok(SerialSessionCommand::Send { data, reply, .. }) => {
                    let res = writer
                        .write_all(&data)
                        .and_then(|_| writer.flush())
                        .map_err(|e| AppError::Serial(format!("UART write error: {e}")));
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
                            None,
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
                Ok(SerialSessionCommand::SetSignals {
                    dtr: new_dtr,
                    rts: new_rts,
                    reply,
                }) => {
                    let res = writer
                        .write_data_terminal_ready(new_dtr)
                        .and_then(|_| writer.write_request_to_send(new_rts))
                        .map_err(|e| AppError::Serial(format!("Failed to set DTR/RTS: {e}")));
                    if res.is_ok() {
                        sink.emit(SerialStreamEvent::SignalsChanged {
                            session_id: session_id.clone(),
                            dtr: new_dtr,
                            rts: new_rts,
                        });
                    }
                    let _ = reply.send(res);
                }
                Ok(SerialSessionCommand::UpdateParser(new_cfg)) => {
                    if let Some(rem) = framer.flush() {
                        let frame = make_frame(
                            next_seq,
                            SerialFrameDirection::Rx,
                            rem,
                            None,
                            &parser_config,
                        );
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
                Ok(SerialSessionCommand::DisconnectClient { .. }) => {
                    // Not applicable to UART.
                }
                Ok(SerialSessionCommand::StartRecording { config, reply }) => {
                    handle_start_recording(
                        &mut recorder,
                        &sink,
                        &session_id,
                        &target_slug,
                        config,
                        reply,
                    );
                }
                Ok(SerialSessionCommand::StopRecording { reply }) => {
                    handle_stop_recording(&mut recorder, &sink, &session_id, reply);
                }
                Ok(SerialSessionCommand::Stop) => break 'main,
                Err(mpsc::error::TryRecvError::Empty) => break,
                Err(mpsc::error::TryRecvError::Disconnected) => break 'main,
            }
        }

        // 2. Read available bytes (blocks at most UART_READ_TIMEOUT_MS).
        match reader.read(&mut read_buf) {
            Ok(0) => {
                // No bytes read; check framing timeout below.
            }
            Ok(n) => {
                let slice = &read_buf[..n];
                total_rx_bytes += n as u64;
                window_rx_bytes += n as u64;
                tap_rx(&rx_tap, slice);
                if let Some(rec) = recorder.as_mut() {
                    let _ = rec.write_raw(slice, SerialFrameDirection::Rx);
                }
                let chunks = framer.push(slice, Instant::now());
                for chunk in chunks {
                    let frame = make_frame(
                        next_seq,
                        SerialFrameDirection::Rx,
                        chunk,
                        None,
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
            Err(ref e)
                if e.kind() == io::ErrorKind::TimedOut
                    || e.kind() == io::ErrorKind::WouldBlock => {}
            Err(e) => {
                let msg = format!("Serial read error on {target_label}: {e}");
                fatal_error = Some(msg);
                break 'main;
            }
        }

        let now = Instant::now();

        // 3. Poll framer idle timeout.
        if let Some(chunk) = framer.poll_timeout(now) {
            let frame = make_frame(
                next_seq,
                SerialFrameDirection::Rx,
                chunk,
                None,
                &parser_config,
            );
            next_seq += 1;
            rx_frames += 1;
            if let Some(rec) = recorder.as_mut() {
                let _ = rec.write_frame(&frame);
            }
            push_and_maybe_flush(&sink, &session_id, &mut pending, frame);
        }

        // 4. Periodic IPC batch flush.
        if !pending.is_empty()
            && now.duration_since(last_batch_flush) >= Duration::from_millis(BATCH_INTERVAL_MS)
        {
            flush_batch(&sink, &session_id, &mut pending);
            last_batch_flush = now;
        }

        // 5. Periodic recorder flush.
        if now.duration_since(last_rec_flush) >= Duration::from_millis(RECORDER_FLUSH_MS) {
            if let Some(rec) = recorder.as_mut() {
                let _ = rec.flush();
            }
            last_rec_flush = now;
        }

        // 6. Periodic throughput stats.
        if now.duration_since(last_stats_emit) >= Duration::from_millis(STATS_INTERVAL_MS) {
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
            last_stats_emit = now;
        }
    }

    // Flush any remaining framed bytes on exit.
    if let Some(chunk) = framer.flush() {
        let frame = make_frame(
            next_seq,
            SerialFrameDirection::Rx,
            chunk,
            None,
            &parser_config,
        );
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
