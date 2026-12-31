use std::time::{Duration, Instant};

use probe_rs::config::families;
use probe_rs::probe::list::Lister;
use probe_rs::probe::{
    DebugProbeError, DebugProbeInfo, DebugProbeSelector, WireProtocol as ProbeWireProtocol,
};
use probe_rs::rtt::{Rtt, ScanRegion};
use probe_rs::Permissions;
use tokio::sync::{mpsc, oneshot};

use crate::core::error::AppError;
use crate::tools::rtt::elf::resolve_elf_symbol;
use crate::tools::rtt::recorder::RttFileRecorder;
use crate::tools::rtt::transport::{
    flush_batch, make_chunk, EventSink, SessionCommand, TransportHandle, BATCH_INTERVAL_MS,
    BATCH_MAX_BYTES, CMD_CHANNEL_CAPACITY, STATS_INTERVAL_MS,
};
use crate::tools::rtt::types::{
    ChipInfo, ProbeInfo, RecordingStatus, RttChannelInfo, RttConnectResult, RttConnectionStatus,
    RttDataChunk, RttScanMode, RttStreamEvent, WireProtocol,
};

const READ_BUF_SIZE: usize = 4096;

/// Enumerate connected debug probes (ST-Link, J-Link, CMSIS-DAP, etc.).
pub fn list_probes() -> Result<Vec<ProbeInfo>, AppError> {
    let lister = Lister::new();
    let probes = lister.list_all();
    Ok(probes
        .into_iter()
        .map(|p| {
            let id = match &p.serial_number {
                Some(sn) if !sn.is_empty() => format!("{:04x}:{:04x}:{}", p.vendor_id, p.product_id, sn),
                _ => format!("{:04x}:{:04x}", p.vendor_id, p.product_id),
            };
            let probe_type = infer_probe_type(&p);
            ProbeInfo {
                id,
                name: p.identifier.clone(),
                vendor_id: p.vendor_id,
                product_id: p.product_id,
                serial_number: p.serial_number.clone(),
                probe_type,
            }
        })
        .collect())
}

fn infer_probe_type(info: &DebugProbeInfo) -> String {
    let lower = info.identifier.to_ascii_lowercase();
    if lower.contains("st-link") || lower.contains("stlink") {
        "ST-Link".to_string()
    } else if lower.contains("j-link") || lower.contains("jlink") {
        "J-Link".to_string()
    } else if lower.contains("cmsis-dap") || lower.contains("dap") {
        "CMSIS-DAP".to_string()
    } else if lower.contains("picoprobe") || lower.contains("debugprobe") {
        "CMSIS-DAP".to_string()
    } else if lower.contains("ftdi") {
        "FTDI".to_string()
    } else if lower.contains("esp") {
        "ESP-USB-JTAG".to_string()
    } else {
        "DebugProbe".to_string()
    }
}

/// Search built-in `probe-rs` target definitions case-insensitively.
pub fn search_chips(query: &str, limit: usize) -> Result<Vec<ChipInfo>, AppError> {
    let max_items = if limit == 0 { 50 } else { limit.min(500) };
    let needle = query.trim().to_ascii_lowercase();
    let mut results = Vec::new();

    for family in families() {
        let family_name = &family.name;
        let family_matches = !needle.is_empty() && family_name.to_ascii_lowercase().contains(&needle);
        for variant in &family.variants {
            let chip_name = &variant.name;
            if needle.is_empty()
                || family_matches
                || chip_name.to_ascii_lowercase().contains(&needle)
            {
                results.push(ChipInfo {
                    name: chip_name.clone(),
                    family: family_name.clone(),
                });
                if results.len() >= max_items {
                    return Ok(results);
                }
            }
        }
    }

    Ok(results)
}

#[derive(Debug, Clone)]
pub struct ProbeRsParams {
    pub probe_selector: Option<String>,
    pub chip: String,
    pub protocol: WireProtocol,
    pub speed_khz: u32,
    pub attach_under_reset: bool,
    pub scan_mode: RttScanMode,
}

fn resolve_scan_region(scan_mode: &RttScanMode) -> Result<(ScanRegion, Option<u64>), AppError> {
    match scan_mode {
        RttScanMode::AutoRam => Ok((ScanRegion::Ram, None)),
        RttScanMode::ExactAddress { address } => Ok((ScanRegion::Exact(*address), Some(*address))),
        RttScanMode::AddressRange { start, end } => {
            if start >= end {
                return Err(AppError::InvalidConfig(format!(
                    "Invalid RTT scan range: start 0x{start:x} >= end 0x{end:x}"
                )));
            }
            Ok((ScanRegion::range(*start..*end), None))
        }
        RttScanMode::ElfSymbol {
            elf_path,
            symbol_name,
        } => {
            let info = resolve_elf_symbol(elf_path, symbol_name.as_deref())?;
            Ok((ScanRegion::Exact(info.address), Some(info.address)))
        }
    }
}

/// Start a blocking `probe-rs` RTT session on a dedicated OS thread.
pub async fn start_probe_rs_session(
    session_id: String,
    params: ProbeRsParams,
    sink: EventSink,
) -> Result<TransportHandle, AppError> {
    let (region, resolved_addr) = resolve_scan_region(&params.scan_mode)?;
    let (cmd_tx, cmd_rx) = mpsc::channel(CMD_CHANNEL_CAPACITY);
    let (init_tx, init_rx) = oneshot::channel::<Result<RttConnectResult, AppError>>();

    let thread_name = format!("rtt-probe-{}", &session_id[..session_id.len().min(8)]);
    std::thread::Builder::new()
        .name(thread_name)
        .spawn(move || {
            run_probe_thread(session_id, params, region, resolved_addr, sink, cmd_rx, init_tx);
        })
        .map_err(|e| AppError::Probe(format!("Failed to spawn probe-rs worker thread: {e}")))?;

    let connect_result = init_rx
        .await
        .map_err(|_| AppError::Probe("probe-rs worker thread exited before initialization".to_string()))??;

    Ok(TransportHandle {
        connect_result,
        cmd_tx,
    })
}

/// `probe-rs` uses `docsplay::Display`, which intentionally drops the `#[source]`
/// detail (e.g. `USB Communication Error` hides the underlying OS/USB error).
/// Walk the full error chain so the UI can show the real cause.
fn format_error_chain(err: &dyn std::error::Error) -> String {
    let mut parts = vec![err.to_string()];
    let mut source = err.source();
    while let Some(cause) = source {
        let text = cause.to_string();
        if !text.is_empty() && !parts.iter().any(|p| p.as_str() == text.as_str()) {
            parts.push(text);
        }
        source = cause.source();
    }
    parts.join(": ")
}

/// Actionable hint appended to probe-open failures.
fn probe_open_hint(err: &DebugProbeError) -> &'static str {
    if !matches!(err, DebugProbeError::Usb(_)) {
        return "";
    }
    if cfg!(windows) {
        " (hint: probe-rs accesses J-Link through WinUSB on Windows and cannot use the SEGGER driver. \
          Switch the J-Link's USB driver to WinUSB with J-Link Configurator, or install the generic \
          WinUSB driver with Zadig. Also make sure no other J-Link tool (J-Link Commander, RTT Viewer, \
          Ozone, Keil/IAR debug session) is holding the probe. Legacy/clone probes with PID 1366:0101 \
          may still not work natively; in that case run JLinkRTTLogger or J-Link GDB Server and use the \
          TCP transport instead.)"
    } else {
        " (hint: check that the probe is not busy in another process and that your user has permission to access it.)"
    }
}

fn open_probe(selector_str: Option<&str>) -> Result<probe_rs::probe::Probe, AppError> {
    let lister = Lister::new();
    match selector_str.map(str::trim).filter(|s| !s.is_empty()) {
        Some(raw) => {
            let selector: DebugProbeSelector = raw
                .parse()
                .map_err(|e| AppError::InvalidConfig(format!("Invalid probe selector '{raw}': {e}")))?;
            lister.open(selector).map_err(|e| {
                AppError::Probe(format!(
                    "Failed to open probe '{raw}': {}{}",
                    format_error_chain(&e),
                    probe_open_hint(&e)
                ))
            })
        }
        None => {
            let probes = lister.list_all();
            let first = probes
                .into_iter()
                .next()
                .ok_or_else(|| AppError::Probe("No debug probe detected".to_string()))?;
            first.open().map_err(|e| {
                AppError::Probe(format!(
                    "Failed to open probe: {}{}",
                    format_error_chain(&e),
                    probe_open_hint(&e)
                ))
            })
        }
    }
}

fn run_probe_thread(
    session_id: String,
    params: ProbeRsParams,
    region: ScanRegion,
    resolved_addr: Option<u64>,
    sink: EventSink,
    mut cmd_rx: mpsc::Receiver<SessionCommand>,
    init_tx: oneshot::Sender<Result<RttConnectResult, AppError>>,
) {
    let mut probe = match open_probe(params.probe_selector.as_deref()) {
        Ok(p) => p,
        Err(e) => {
            let _ = init_tx.send(Err(e));
            return;
        }
    };

    let wire_proto = match params.protocol {
        WireProtocol::Swd => ProbeWireProtocol::Swd,
        WireProtocol::Jtag => ProbeWireProtocol::Jtag,
    };
    if let Err(e) = probe.select_protocol(wire_proto) {
        let _ = init_tx.send(Err(AppError::Probe(format!(
            "Failed to select protocol {:?}: {e}",
            params.protocol
        ))));
        return;
    }
    if params.speed_khz > 0 {
        let _ = probe.set_speed(params.speed_khz);
    }

    let mut session = if params.attach_under_reset {
        match probe.attach_under_reset(&params.chip, Permissions::default()) {
            Ok(s) => s,
            Err(e) => {
                let _ = init_tx.send(Err(AppError::Probe(format!(
                    "Failed to attach under reset to '{}': {}",
                    params.chip,
                    format_error_chain(&e)
                ))));
                return;
            }
        }
    } else {
        match probe.attach(&params.chip, Permissions::default()) {
            Ok(s) => s,
            Err(e) => {
                let _ = init_tx.send(Err(AppError::Probe(format!(
                    "Failed to attach to '{}': {}",
                    params.chip,
                    format_error_chain(&e)
                ))));
                return;
            }
        }
    };

    let mut core = match session.core(0) {
        Ok(c) => c,
        Err(e) => {
            let _ = init_tx.send(Err(AppError::Probe(format!(
                "Failed to access core 0 on '{}': {e}",
                params.chip
            ))));
            return;
        }
    };

    let mut rtt = match Rtt::attach_region(&mut core, &region) {
        Ok(r) => r,
        Err(e) => {
            let _ = init_tx.send(Err(AppError::Rtt(format!(
                "Failed to attach RTT control block: {e}"
            ))));
            return;
        }
    };

    let up_channels: Vec<RttChannelInfo> = rtt
        .up_channels()
        .iter()
        .map(|ch| RttChannelInfo {
            number: ch.number(),
            name: ch
                .name()
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("Ch {}", ch.number())),
            buffer_size: Some(ch.buffer_size()),
        })
        .collect();

    let down_channels: Vec<RttChannelInfo> = rtt
        .down_channels()
        .iter()
        .map(|ch| RttChannelInfo {
            number: ch.number(),
            name: ch
                .name()
                .map(ToString::to_string)
                .unwrap_or_else(|| format!("Down {}", ch.number())),
            buffer_size: Some(ch.buffer_size()),
        })
        .collect();

    let target_label = params.chip.clone();
    let target_slug = target_label
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect::<String>();

    let connect_result = RttConnectResult {
        session_id: session_id.clone(),
        target_label,
        up_channels,
        down_channels,
        control_block_addr: resolved_addr.or_else(|| Some(rtt.ptr())),
    };

    if init_tx.send(Ok(connect_result)).is_err() {
        return;
    }

    let mut read_buf = vec![0u8; READ_BUF_SIZE];
    let mut pending: Vec<RttDataChunk> = Vec::with_capacity(64);
    let mut pending_bytes: usize = 0;
    let mut recorder: Option<RttFileRecorder> = None;

    let mut last_flush = Instant::now();
    let mut last_stats = Instant::now();
    let mut total_rx_bytes: u64 = 0;
    let mut window_rx_bytes: u64 = 0;
    let mut idle_streak: u32 = 0;
    let mut disconnect_reply: Option<oneshot::Sender<()>> = None;

    'poll: loop {
        // Drain pending control commands without blocking
        loop {
            match cmd_rx.try_recv() {
                Ok(SessionCommand::SendDown {
                    channel,
                    data,
                    reply,
                }) => {
                    let res = match rtt.down_channel(channel) {
                        Some(ch) => ch
                            .write(&mut core, &data)
                            .map(|_| ())
                            .map_err(|e| AppError::Rtt(format!("Down channel {channel} write failed: {e}"))),
                        None => Err(AppError::Rtt(format!(
                            "Down channel {channel} does not exist"
                        ))),
                    };
                    let _ = reply.send(res);
                }
                Ok(SessionCommand::StartRecording { config, reply }) => {
                    if let Some(old) = recorder.take() {
                        let _ = old.finish();
                    }
                    match RttFileRecorder::new(session_id.clone(), target_slug.clone(), config) {
                        Ok(rec) => {
                            let status = rec.status();
                            recorder = Some(rec);
                            sink(RttStreamEvent::RecordingStatus(status.clone()));
                            let _ = reply.send(Ok(status));
                        }
                        Err(e) => {
                            let _ = reply.send(Err(e));
                        }
                    }
                }
                Ok(SessionCommand::StopRecording { reply }) => {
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
                Ok(SessionCommand::Disconnect { reply }) => {
                    disconnect_reply = Some(reply);
                    break 'poll;
                }
                Err(mpsc::error::TryRecvError::Empty) => break,
                Err(mpsc::error::TryRecvError::Disconnected) => break 'poll,
            }
        }

        // Poll all RTT Up channels
        let mut any_data = false;
        let up_count = rtt.up_channels().len();
        for ch_idx in 0..up_count {
            if let Some(ch) = rtt.up_channel(ch_idx) {
                match ch.read(&mut core, &mut read_buf) {
                    Ok(n) if n > 0 => {
                        any_data = true;
                        let bytes = read_buf[..n].to_vec();
                        total_rx_bytes += n as u64;
                        window_rx_bytes += n as u64;
                        let chunk = make_chunk(ch_idx, bytes);
                        if let Some(rec) = recorder.as_mut() {
                            let _ = rec.write_chunk(&chunk);
                        }
                        pending_bytes += n;
                        pending.push(chunk);
                        if pending_bytes >= BATCH_MAX_BYTES {
                            flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                            last_flush = Instant::now();
                        }
                    }
                    Ok(_) => {}
                    Err(e) => {
                        flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
                        sink(RttStreamEvent::Error {
                            session_id: session_id.clone(),
                            code: "RTT_ERROR".to_string(),
                            message: format!("RTT read error on channel {ch_idx}: {e}"),
                        });
                        break 'poll;
                    }
                }
            }
        }

        let now = Instant::now();
        if now.duration_since(last_flush) >= Duration::from_millis(BATCH_INTERVAL_MS) {
            flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
            if let Some(rec) = recorder.as_mut() {
                let _ = rec.flush();
            }
            last_flush = now;
        }

        if now.duration_since(last_stats) >= Duration::from_millis(STATS_INTERVAL_MS) {
            sink(RttStreamEvent::Stats {
                session_id: session_id.clone(),
                rx_bytes_per_sec: window_rx_bytes,
                total_rx_bytes,
                dropped_chunks: 0,
            });
            window_rx_bytes = 0;
            last_stats = now;
            if let Some(rec) = recorder.as_ref() {
                sink(RttStreamEvent::RecordingStatus(rec.status()));
            }
        }

        // Adaptive backoff: 0ms when active, 1ms -> 5ms -> 10ms when idle
        if any_data {
            idle_streak = 0;
        } else {
            idle_streak = idle_streak.saturating_add(1);
            let sleep_ms = if idle_streak < 5 {
                1
            } else if idle_streak < 25 {
                5
            } else {
                10
            };
            std::thread::sleep(Duration::from_millis(sleep_ms));
        }
    }

    flush_batch(&sink, &session_id, &mut pending, &mut pending_bytes);
    if let Some(rec) = recorder.take() {
        let st = rec
            .finish()
            .unwrap_or_else(|_| RecordingStatus::idle(session_id.clone()));
        sink(RttStreamEvent::RecordingStatus(st));
    }
    drop(rtt);
    drop(core);
    drop(session);

    sink(RttStreamEvent::StatusChanged {
        session_id,
        status: RttConnectionStatus::Disconnected,
        message: None,
    });
    if let Some(reply) = disconnect_reply {
        let _ = reply.send(());
    }
}
