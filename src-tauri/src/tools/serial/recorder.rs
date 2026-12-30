use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::{DateTime, Local};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::types::{
    SerialExportFrame, SerialExportResult, SerialFrame, SerialFrameDirection, SerialRecordFormat,
    SerialRecordingConfig, SerialRecordingStatus,
};

const FLUSH_INTERVAL: Duration = Duration::from_millis(250);
const BYTES_PER_MB: u64 = 1024 * 1024;

fn format_extension(format: &SerialRecordFormat) -> &'static str {
    match format {
        SerialRecordFormat::PlainLog => "log",
        SerialRecordFormat::Jsonl => "jsonl",
        SerialRecordFormat::RawBin => "bin",
    }
}

fn direction_tag(direction: &SerialFrameDirection) -> &'static str {
    match direction {
        SerialFrameDirection::Rx => "RX",
        SerialFrameDirection::Tx => "TX",
        SerialFrameDirection::Sys => "SYS",
    }
}

fn sanitize_segment(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last_underscore = false;
    for ch in input.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
            out.push(ch);
            last_underscore = ch == '_';
        } else if !last_underscore && !out.is_empty() {
            out.push('_');
            last_underscore = true;
        }
    }
    out.trim_matches('_').to_string()
}

fn format_time_hms_ms(timestamp_ms: u64) -> String {
    let millis = i64::try_from(timestamp_ms).unwrap_or(i64::MAX);
    match DateTime::from_timestamp_millis(millis) {
        Some(dt) => dt.with_timezone(&Local).format("%H:%M:%S%.3f").to_string(),
        None => timestamp_ms.to_string(),
    }
}

fn format_hex_spaced(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

fn format_ascii_dots(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| {
            if (0x20..=0x7E).contains(&b) {
                b as char
            } else {
                '.'
            }
        })
        .collect()
}

fn format_plain_log_line(
    timestamp_ms: u64,
    direction: &SerialFrameDirection,
    bytes: &[u8],
    include_timestamp: bool,
) -> String {
    let dir = direction_tag(direction);
    let len = bytes.len();
    let hex = format_hex_spaced(bytes);
    let ascii = format_ascii_dots(bytes);
    if include_timestamp {
        format!(
            "[{}] [{}] [{}B] {} | {}\n",
            format_time_hms_ms(timestamp_ms),
            dir,
            len,
            hex,
            ascii
        )
    } else {
        format!("[{}] [{}B] {} | {}\n", dir, len, hex, ascii)
    }
}

#[allow(clippy::too_many_arguments)]
fn format_jsonl_line(
    timestamp_ms: u64,
    direction: &SerialFrameDirection,
    bytes: &[u8],
    text: &str,
    client_id: Option<&str>,
    checksum_valid: Option<bool>,
    checksum_detail: Option<&str>,
    protocol_summary: Option<&str>,
    include_timestamp: bool,
) -> String {
    let mut obj = serde_json::Map::new();
    obj.insert("timestamp_ms".to_string(), serde_json::json!(timestamp_ms));
    if include_timestamp {
        obj.insert(
            "timestamp".to_string(),
            serde_json::json!(format_time_hms_ms(timestamp_ms)),
        );
    }
    obj.insert(
        "direction".to_string(),
        serde_json::json!(direction_tag(direction).to_ascii_lowercase()),
    );
    obj.insert("size".to_string(), serde_json::json!(bytes.len()));
    obj.insert("hex".to_string(), serde_json::json!(format_hex_spaced(bytes)));
    obj.insert("bytes".to_string(), serde_json::json!(bytes));
    obj.insert("text".to_string(), serde_json::json!(text));
    if let Some(cid) = client_id {
        obj.insert("client_id".to_string(), serde_json::json!(cid));
    }
    if let Some(valid) = checksum_valid {
        obj.insert("checksum_valid".to_string(), serde_json::json!(valid));
    }
    if let Some(detail) = checksum_detail {
        obj.insert("checksum_detail".to_string(), serde_json::json!(detail));
    }
    if let Some(summary) = protocol_summary {
        obj.insert("protocol_summary".to_string(), serde_json::json!(summary));
    }
    let mut line = serde_json::Value::Object(obj).to_string();
    line.push('\n');
    line
}

fn build_base_name(target_label: &str, config: &SerialRecordingConfig) -> String {
    let ts = Local::now().format("%Y%m%d_%H%M%S").to_string();
    if let Some(prefix) = config
        .filename_prefix
        .as_deref()
        .map(sanitize_segment)
        .filter(|s| !s.is_empty())
    {
        return format!("{prefix}_{ts}");
    }
    let target = {
        let s = sanitize_segment(target_label);
        if s.is_empty() {
            "port".to_string()
        } else {
            s
        }
    };
    format!("serial_{target}_{ts}")
}

/// Streaming serial session file recorder supporting `PlainLog`, `Jsonl`, and `RawBin`.
///
/// Ownership convention so backends never double-write:
/// - In `RawBin` mode, `write_raw()` writes raw bytes losslessly and `write_frame()` is a no-op.
/// - In `PlainLog`/`Jsonl` modes, `write_frame()` writes formatted lines and `write_raw()` is a no-op.
pub struct SerialFileRecorder {
    session_id: String,
    config: SerialRecordingConfig,
    output_dir: PathBuf,
    base_name: String,
    max_file_size_bytes: u64,
    writer: Option<BufWriter<File>>,
    current_file_path: Option<PathBuf>,
    current_file_bytes: u64,
    total_bytes_written: u64,
    total_frames_written: u64,
    part_index: u32,
    is_recording: bool,
    last_error: Option<String>,
    last_flush: Instant,
}

impl SerialFileRecorder {
    pub fn new(
        session_id: impl Into<String>,
        target_label: impl Into<String>,
        config: SerialRecordingConfig,
    ) -> AppResult<Self> {
        let max_bytes = config.max_file_size_mb.saturating_mul(BYTES_PER_MB);
        Self::new_with_max_bytes(session_id, target_label, config, max_bytes)
    }

    pub fn new_with_max_bytes(
        session_id: impl Into<String>,
        target_label: impl Into<String>,
        config: SerialRecordingConfig,
        max_file_size_bytes: u64,
    ) -> AppResult<Self> {
        let output_dir_str = config.output_dir.trim();
        if output_dir_str.is_empty() {
            return Err(AppError::Recording(
                "recording output_dir must not be empty".to_string(),
            ));
        }

        let output_dir = PathBuf::from(output_dir_str);
        fs::create_dir_all(&output_dir).map_err(|err| {
            AppError::Recording(format!(
                "failed to create recording directory {}: {}",
                output_dir.display(),
                err
            ))
        })?;

        let target = target_label.into();
        let base_name = build_base_name(&target, &config);

        let mut recorder = Self {
            session_id: session_id.into(),
            config,
            output_dir,
            base_name,
            max_file_size_bytes,
            writer: None,
            current_file_path: None,
            current_file_bytes: 0,
            total_bytes_written: 0,
            total_frames_written: 0,
            part_index: 1,
            is_recording: true,
            last_error: None,
            last_flush: Instant::now(),
        };

        recorder.open_part_file(1)?;
        Ok(recorder)
    }

    fn part_path(&self, part_index: u32) -> PathBuf {
        let ext = format_extension(&self.config.format);
        let filename = if self.max_file_size_bytes > 0 {
            format!("{}_part{:03}.{}", self.base_name, part_index, ext)
        } else {
            format!("{}.{}", self.base_name, ext)
        };
        self.output_dir.join(filename)
    }

    fn open_part_file(&mut self, part_index: u32) -> AppResult<()> {
        let path = self.part_path(part_index);
        let file = File::create(&path).map_err(|err| {
            let msg = format!("failed to create recording file {}: {}", path.display(), err);
            self.last_error = Some(msg.clone());
            AppError::Recording(msg)
        })?;
        self.writer = Some(BufWriter::new(file));
        self.current_file_path = Some(path);
        self.current_file_bytes = 0;
        self.part_index = part_index;
        self.last_flush = Instant::now();
        Ok(())
    }

    fn rotate_if_needed(&mut self, incoming_bytes: u64) -> AppResult<()> {
        if self.max_file_size_bytes == 0 || self.current_file_bytes == 0 {
            return Ok(());
        }
        if self.current_file_bytes.saturating_add(incoming_bytes) > self.max_file_size_bytes {
            self.flush_writer()?;
            let next_part = self.part_index.saturating_add(1);
            self.open_part_file(next_part)?;
        }
        Ok(())
    }

    fn direction_allowed(&self, direction: &SerialFrameDirection) -> bool {
        match direction {
            SerialFrameDirection::Rx => self.config.record_rx,
            SerialFrameDirection::Tx => self.config.record_tx,
            SerialFrameDirection::Sys => false,
        }
    }

    fn write_bytes_internal(&mut self, bytes: &[u8], count_frame: bool) -> AppResult<()> {
        self.rotate_if_needed(bytes.len() as u64)?;
        let writer = self
            .writer
            .as_mut()
            .ok_or_else(|| AppError::Recording("recording writer is not open".to_string()))?;

        writer.write_all(bytes).map_err(|err| {
            let msg = format!("failed to write recording data: {}", err);
            self.last_error = Some(msg.clone());
            AppError::Recording(msg)
        })?;

        let n = bytes.len() as u64;
        self.current_file_bytes = self.current_file_bytes.saturating_add(n);
        self.total_bytes_written = self.total_bytes_written.saturating_add(n);
        if count_frame {
            self.total_frames_written = self.total_frames_written.saturating_add(1);
        }

        if self.last_flush.elapsed() >= FLUSH_INTERVAL {
            self.flush_writer()?;
        }
        Ok(())
    }

    /// Writes raw serial stream bytes when configured for `RawBin` format.
    pub fn write_raw(&mut self, bytes: &[u8], direction: SerialFrameDirection) -> AppResult<()> {
        if !self.is_recording
            || bytes.is_empty()
            || !matches!(self.config.format, SerialRecordFormat::RawBin)
            || !self.direction_allowed(&direction)
        {
            return Ok(());
        }
        self.write_bytes_internal(bytes, true)
    }

    /// Writes a framed serial record when configured for `PlainLog` or `Jsonl` format.
    pub fn write_frame(&mut self, frame: &SerialFrame) -> AppResult<()> {
        if !self.is_recording
            || matches!(self.config.format, SerialRecordFormat::RawBin)
            || !self.direction_allowed(&frame.direction)
        {
            return Ok(());
        }

        let formatted = match self.config.format {
            SerialRecordFormat::PlainLog => format_plain_log_line(
                frame.timestamp_ms,
                &frame.direction,
                &frame.bytes,
                self.config.include_timestamp,
            ),
            SerialRecordFormat::Jsonl => format_jsonl_line(
                frame.timestamp_ms,
                &frame.direction,
                &frame.bytes,
                &frame.text,
                frame.client_id.as_deref(),
                frame.checksum_valid,
                frame.checksum_detail.as_deref(),
                frame.protocol_summary.as_deref(),
                self.config.include_timestamp,
            ),
            SerialRecordFormat::RawBin => return Ok(()),
        };

        self.write_bytes_internal(formatted.as_bytes(), true)
    }

    fn flush_writer(&mut self) -> AppResult<()> {
        if let Some(writer) = self.writer.as_mut() {
            writer.flush().map_err(|err| {
                let msg = format!("failed to flush recording file: {}", err);
                self.last_error = Some(msg.clone());
                AppError::Recording(msg)
            })?;
            self.last_flush = Instant::now();
        }
        Ok(())
    }

    pub fn flush(&mut self) -> AppResult<()> {
        self.flush_writer()
    }

    pub fn finish(mut self) -> AppResult<SerialRecordingStatus> {
        let flush_res = self.flush_writer();
        self.is_recording = false;
        self.writer = None;
        flush_res?;
        Ok(self.status())
    }

    pub fn status(&self) -> SerialRecordingStatus {
        SerialRecordingStatus {
            session_id: self.session_id.clone(),
            is_recording: self.is_recording,
            current_file_path: self
                .current_file_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            bytes_written: self.total_bytes_written,
            frames_written: self.total_frames_written,
            part_index: self.part_index,
            error: self.last_error.clone(),
        }
    }
}

impl Drop for SerialFileRecorder {
    fn drop(&mut self) {
        if self.is_recording {
            let _ = self.flush_writer();
            self.is_recording = false;
        }
    }
}

/// Exports a snapshot of serial frames to `path` in the requested format.
pub fn export_serial_frames(
    path: &str,
    frames: &[SerialExportFrame],
    format: SerialRecordFormat,
    include_timestamp: bool,
) -> AppResult<SerialExportResult> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Recording(
            "export path must not be empty".to_string(),
        ));
    }

    let target = PathBuf::from(trimmed);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(&target)?;
    let mut writer = BufWriter::new(file);
    let mut bytes_written = 0u64;
    let mut frames_written = 0u64;

    for frame in frames {
        match format {
            SerialRecordFormat::PlainLog => {
                let line = format_plain_log_line(
                    frame.timestamp_ms,
                    &frame.direction,
                    &frame.bytes,
                    include_timestamp,
                );
                let buf = line.as_bytes();
                writer.write_all(buf)?;
                bytes_written = bytes_written.saturating_add(buf.len() as u64);
            }
            SerialRecordFormat::Jsonl => {
                let line = format_jsonl_line(
                    frame.timestamp_ms,
                    &frame.direction,
                    &frame.bytes,
                    &frame.text,
                    None,
                    frame.checksum_valid,
                    None,
                    frame.protocol_summary.as_deref(),
                    include_timestamp,
                );
                let buf = line.as_bytes();
                writer.write_all(buf)?;
                bytes_written = bytes_written.saturating_add(buf.len() as u64);
            }
            SerialRecordFormat::RawBin => {
                writer.write_all(&frame.bytes)?;
                bytes_written = bytes_written.saturating_add(frame.bytes.len() as u64);
            }
        }
        frames_written = frames_written.saturating_add(1);
    }

    writer.flush()?;
    writer.get_ref().sync_all()?;

    Ok(SerialExportResult {
        path: trimmed.to_string(),
        bytes_written,
        frames_written,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_frame(seq: u64, dir: SerialFrameDirection, bytes: Vec<u8>, text: &str) -> SerialFrame {
        SerialFrame {
            seq,
            timestamp_ms: 1_700_000_000_123,
            direction: dir,
            bytes,
            text: text.to_string(),
            client_id: None,
            checksum_valid: Some(true),
            checksum_detail: Some("CRC OK".to_string()),
            protocol_summary: Some("Demo".to_string()),
            decoded_fields: None,
        }
    }

    #[test]
    fn recorder_writes_plain_log_and_respects_direction_filter() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = SerialRecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("uart".to_string()),
            format: SerialRecordFormat::PlainLog,
            record_rx: true,
            record_tx: false,
            include_timestamp: true,
            max_file_size_mb: 0,
            auto_record_on_connect: false,
        };

        let mut rec = SerialFileRecorder::new("s1", "COM3", cfg).unwrap();
        rec.write_frame(&sample_frame(1, SerialFrameDirection::Rx, b"AT\r\n".to_vec(), "AT\r\n"))
            .unwrap();
        rec.write_frame(&sample_frame(2, SerialFrameDirection::Tx, b"OK\r\n".to_vec(), "OK\r\n"))
            .unwrap();
        let status = rec.finish().unwrap();

        assert!(!status.is_recording);
        assert_eq!(status.frames_written, 1);
        let path = status.current_file_path.unwrap();
        assert!(path.ends_with(".log"));
        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("] [RX] [4B] 41 54 0D 0A | AT.."));
        assert!(!content.contains("[TX]"));
    }

    #[test]
    fn recorder_writes_jsonl_and_raw_bin() {
        let dir = tempfile::tempdir().unwrap();

        // JSONL
        let jsonl_cfg = SerialRecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("jtest".to_string()),
            format: SerialRecordFormat::Jsonl,
            record_rx: true,
            record_tx: true,
            include_timestamp: true,
            max_file_size_mb: 0,
            auto_record_on_connect: false,
        };
        let mut jrec = SerialFileRecorder::new("s2", "TCP", jsonl_cfg).unwrap();
        jrec.write_frame(&sample_frame(1, SerialFrameDirection::Tx, vec![0x01, 0x03], ".."))
            .unwrap();
        let jstatus = jrec.finish().unwrap();
        let jcontent = fs::read_to_string(jstatus.current_file_path.unwrap()).unwrap();
        let val: serde_json::Value = serde_json::from_str(jcontent.trim()).unwrap();
        assert_eq!(val["direction"], "tx");
        assert_eq!(val["size"], 2);
        assert_eq!(val["hex"], "01 03");
        assert_eq!(val["checksum_valid"], true);

        // RawBin
        let bin_cfg = SerialRecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("btest".to_string()),
            format: SerialRecordFormat::RawBin,
            record_rx: true,
            record_tx: false,
            include_timestamp: false,
            max_file_size_mb: 0,
            auto_record_on_connect: false,
        };
        let mut brec = SerialFileRecorder::new("s3", "COM4", bin_cfg).unwrap();
        brec.write_raw(&[0xAA, 0x55], SerialFrameDirection::Rx).unwrap();
        brec.write_raw(&[0xFF], SerialFrameDirection::Tx).unwrap();
        brec.write_raw(&[0x01, 0x02], SerialFrameDirection::Rx).unwrap();
        // Frame calls in RawBin mode must be no-op to prevent duplication.
        brec.write_frame(&sample_frame(1, SerialFrameDirection::Rx, vec![0x99], "."))
            .unwrap();
        let bstatus = brec.finish().unwrap();
        let bpath = bstatus.current_file_path.unwrap();
        assert!(bpath.ends_with(".bin"));
        assert_eq!(fs::read(&bpath).unwrap(), vec![0xAA, 0x55, 0x01, 0x02]);
    }

    #[test]
    fn recorder_rotates_with_part001_and_part002() {
        let dir = tempfile::tempdir().unwrap();
        let cfg = SerialRecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("rot".to_string()),
            format: SerialRecordFormat::RawBin,
            record_rx: true,
            record_tx: true,
            include_timestamp: false,
            max_file_size_mb: 1,
            auto_record_on_connect: false,
        };

        let mut rec = SerialFileRecorder::new_with_max_bytes("s4", "COM5", cfg, 6).unwrap();
        rec.write_raw(&[1, 2, 3, 4], SerialFrameDirection::Rx).unwrap();
        rec.write_raw(&[5, 6, 7, 8], SerialFrameDirection::Rx).unwrap();
        let status = rec.finish().unwrap();
        assert_eq!(status.part_index, 2);
        assert_eq!(status.bytes_written, 8);

        let mut files: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        files.sort();
        assert_eq!(files.len(), 2);
        assert!(files[0].contains("_part001.bin"), "got {}", files[0]);
        assert!(files[1].contains("_part002.bin"), "got {}", files[1]);
    }

    #[test]
    fn export_serial_frames_supports_all_three_formats() {
        let dir = tempfile::tempdir().unwrap();
        let frames = vec![
            SerialExportFrame {
                timestamp_ms: 1_700_000_000_000,
                direction: SerialFrameDirection::Tx,
                bytes: vec![0x01, 0x03],
                text: "..".to_string(),
                checksum_valid: None,
                protocol_summary: None,
            },
            SerialExportFrame {
                timestamp_ms: 1_700_000_000_500,
                direction: SerialFrameDirection::Rx,
                bytes: b"OK".to_vec(),
                text: "OK".to_string(),
                checksum_valid: Some(true),
                protocol_summary: Some("AT Resp".to_string()),
            },
        ];

        let log_path = dir.path().join("sub").join("out.log");
        let log_res = export_serial_frames(
            log_path.to_str().unwrap(),
            &frames,
            SerialRecordFormat::PlainLog,
            false,
        )
        .unwrap();
        assert_eq!(log_res.frames_written, 2);
        let log_text = fs::read_to_string(&log_path).unwrap();
        assert!(log_text.contains("[TX] [2B] 01 03 | .."));
        assert!(log_text.contains("[RX] [2B] 4F 4B | OK"));

        let jsonl_path = dir.path().join("out.jsonl");
        let jsonl_res = export_serial_frames(
            jsonl_path.to_str().unwrap(),
            &frames,
            SerialRecordFormat::Jsonl,
            true,
        )
        .unwrap();
        assert_eq!(jsonl_res.frames_written, 2);
        assert_eq!(fs::read_to_string(&jsonl_path).unwrap().lines().count(), 2);

        let bin_path = dir.path().join("out.bin");
        let bin_res = export_serial_frames(
            bin_path.to_str().unwrap(),
            &frames,
            SerialRecordFormat::RawBin,
            false,
        )
        .unwrap();
        assert_eq!(bin_res.frames_written, 2);
        assert_eq!(bin_res.bytes_written, 4);
        assert_eq!(fs::read(&bin_path).unwrap(), vec![0x01, 0x03, b'O', b'K']);
    }
}
