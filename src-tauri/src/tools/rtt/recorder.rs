use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::PathBuf;
use std::time::{Duration, Instant};

use chrono::{DateTime, Local};

use crate::core::error::{AppError, AppResult};
use crate::tools::rtt::types::{
    ExportLogLine, ExportResult, LogFileFormat, RecordingConfig, RecordingStatus, RttDataChunk,
};

const FLUSH_INTERVAL: Duration = Duration::from_millis(250);
const BYTES_PER_MB: u64 = 1024 * 1024;

/// Strips ANSI CSI/OSC/SGR escape sequences (including SEGGER RTT_CTRL_* codes)
/// cleanly while preserving all UTF-8 characters.
pub fn strip_ansi(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;

    while i < bytes.len() {
        if bytes[i] == 0x1B {
            i += 1;
            if i >= bytes.len() {
                break;
            }
            match bytes[i] {
                // CSI: ESC [ <params/intermediates> <final 0x40..=0x7E>
                b'[' => {
                    i += 1;
                    while i < bytes.len() {
                        let b = bytes[i];
                        i += 1;
                        if (0x40..=0x7E).contains(&b) {
                            break;
                        }
                    }
                }
                // OSC: ESC ] ... (BEL 0x07 | ST ESC \)
                b']' => {
                    i += 1;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1B && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                }
                // DCS / SOS / PM / APC strings: terminated by ST (ESC \) or BEL
                b'P' | b'X' | b'^' | b'_' => {
                    i += 1;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1B && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                }
                // Charset designation sequences: ESC ( / ) / * / + <final>
                b'(' | b')' | b'*' | b'+' => {
                    i += 1;
                    if i < bytes.len() {
                        i += 1;
                    }
                }
                // Other single-character escape commands
                _ => {
                    i += 1;
                }
            }
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }

    // SAFETY: We only remove ASCII escape sequences (bytes 0x00..=0x7F),
    // never splitting any multi-byte UTF-8 sequence.
    String::from_utf8(out).unwrap_or_else(|e| String::from_utf8_lossy(&e.into_bytes()).into_owned())
}

fn format_extension(format: LogFileFormat) -> &'static str {
    match format {
        LogFileFormat::PlainLog => "log",
        LogFileFormat::Txt => "txt",
        LogFileFormat::Jsonl => "jsonl",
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

fn format_timestamp(timestamp_ms: u64) -> String {
    let millis = i64::try_from(timestamp_ms).unwrap_or(i64::MAX);
    match DateTime::from_timestamp_millis(millis) {
        Some(dt) => dt
            .with_timezone(&Local)
            .format("%Y-%m-%d %H:%M:%S%.3f")
            .to_string(),
        None => timestamp_ms.to_string(),
    }
}

fn format_line(
    format: LogFileFormat,
    channel: usize,
    timestamp_ms: u64,
    raw_line: &str,
    include_timestamp: bool,
    should_strip_ansi: bool,
) -> String {
    let cleaned = if should_strip_ansi {
        strip_ansi(raw_line)
    } else {
        raw_line.to_string()
    };

    match format {
        LogFileFormat::PlainLog | LogFileFormat::Txt => {
            if include_timestamp {
                format!("[{}] [ch{}] {}\n", format_timestamp(timestamp_ms), channel, cleaned)
            } else {
                format!("{}\n", cleaned)
            }
        }
        LogFileFormat::Jsonl => {
            let obj = if include_timestamp {
                serde_json::json!({
                    "timestamp_ms": timestamp_ms,
                    "timestamp": format_timestamp(timestamp_ms),
                    "channel": channel,
                    "text": cleaned,
                })
            } else {
                serde_json::json!({
                    "timestamp_ms": timestamp_ms,
                    "channel": channel,
                    "text": cleaned,
                })
            };
            let mut s = obj.to_string();
            s.push('\n');
            s
        }
    }
}

fn build_base_name(target_label: &str, config: &RecordingConfig) -> String {
    let ts = Local::now().format("%Y%m%d_%H%M%S").to_string();
    if let Some(prefix) = config
        .filename_prefix
        .as_deref()
        .map(sanitize_segment)
        .filter(|s| !s.is_empty())
    {
        return format!("{}_{}", prefix, ts);
    }

    let target = {
        let s = sanitize_segment(target_label);
        if s.is_empty() {
            "target".to_string()
        } else {
            s
        }
    };

    let ch_tag = match config.channels_filter.as_deref() {
        Some([single]) => format!("ch{}", single),
        _ => "chall".to_string(),
    };

    format!("rtt_{}_{}_{}", target, ch_tag, ts)
}

#[derive(Default)]
struct PartialLine {
    text: String,
    timestamp_ms: u64,
}

pub struct RttFileRecorder {
    session_id: String,
    config: RecordingConfig,
    output_dir: PathBuf,
    base_name: String,
    max_file_size_bytes: u64,
    writer: Option<BufWriter<File>>,
    current_file_path: Option<PathBuf>,
    current_file_bytes: u64,
    total_bytes_written: u64,
    total_lines_written: u64,
    part_index: u32,
    is_recording: bool,
    last_error: Option<String>,
    last_flush: Instant,
    partial_lines: HashMap<usize, PartialLine>,
}

impl RttFileRecorder {
    pub fn new(
        session_id: impl Into<String>,
        target_label: impl Into<String>,
        config: RecordingConfig,
    ) -> AppResult<Self> {
        let max_bytes = config.max_file_size_mb.saturating_mul(BYTES_PER_MB);
        Self::new_with_max_bytes(session_id, target_label, config, max_bytes)
    }

    pub fn new_with_max_bytes(
        session_id: impl Into<String>,
        target_label: impl Into<String>,
        config: RecordingConfig,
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
            total_lines_written: 0,
            part_index: 1,
            is_recording: true,
            last_error: None,
            last_flush: Instant::now(),
            partial_lines: HashMap::new(),
        };

        recorder.open_part_file(1)?;
        Ok(recorder)
    }

    fn part_path(&self, part_index: u32) -> PathBuf {
        let ext = format_extension(self.config.format);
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

    fn channel_allowed(&self, channel: usize) -> bool {
        match self.config.channels_filter.as_deref() {
            Some(list) if !list.is_empty() => list.contains(&channel),
            _ => true,
        }
    }

    pub fn write_chunk(&mut self, chunk: &RttDataChunk) -> AppResult<()> {
        if !self.is_recording || !self.channel_allowed(chunk.channel) {
            return Ok(());
        }

        let mut pending = self
            .partial_lines
            .remove(&chunk.channel)
            .unwrap_or_default();

        if pending.text.is_empty() {
            pending.timestamp_ms = chunk.timestamp_ms;
        }

        let mut completed_lines: Vec<(u64, String)> = Vec::new();
        for ch in chunk.text.chars() {
            match ch {
                '\n' => {
                    let line = std::mem::take(&mut pending.text);
                    completed_lines.push((pending.timestamp_ms, line));
                    pending.timestamp_ms = chunk.timestamp_ms;
                }
                '\r' => {
                    // Strip CR for clean cross-platform line endings.
                }
                other => {
                    if pending.text.is_empty() {
                        pending.timestamp_ms = chunk.timestamp_ms;
                    }
                    pending.text.push(other);
                }
            }
        }

        if !pending.text.is_empty() {
            self.partial_lines.insert(chunk.channel, pending);
        }

        for (ts, line) in completed_lines {
            self.write_formatted_line(chunk.channel, ts, &line)?;
        }

        if self.last_flush.elapsed() >= FLUSH_INTERVAL {
            self.flush_writer()?;
        }

        Ok(())
    }

    fn write_formatted_line(
        &mut self,
        channel: usize,
        timestamp_ms: u64,
        raw_line: &str,
    ) -> AppResult<()> {
        let formatted = format_line(
            self.config.format,
            channel,
            timestamp_ms,
            raw_line,
            self.config.include_timestamp,
            self.config.strip_ansi,
        );
        let bytes = formatted.as_bytes();
        self.rotate_if_needed(bytes.len() as u64)?;

        let writer = self.writer.as_mut().ok_or_else(|| {
            AppError::Recording("recording writer is not open".to_string())
        })?;

        writer.write_all(bytes).map_err(|err| {
            let msg = format!("failed to write recording data: {}", err);
            self.last_error = Some(msg.clone());
            AppError::Recording(msg)
        })?;

        let n = bytes.len() as u64;
        self.current_file_bytes = self.current_file_bytes.saturating_add(n);
        self.total_bytes_written = self.total_bytes_written.saturating_add(n);
        self.total_lines_written = self.total_lines_written.saturating_add(1);
        Ok(())
    }

    fn flush_partial_lines(&mut self) -> AppResult<()> {
        let mut drained: Vec<(usize, PartialLine)> = self.partial_lines.drain().collect();
        drained.sort_by_key(|(ch, _)| *ch);
        for (channel, partial) in drained {
            if !partial.text.is_empty() {
                self.write_formatted_line(channel, partial.timestamp_ms, &partial.text)?;
            }
        }
        Ok(())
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

    pub fn finish(mut self) -> AppResult<RecordingStatus> {
        let partial_res = self.flush_partial_lines();
        let flush_res = self.flush_writer();
        self.is_recording = false;
        self.writer = None;

        partial_res?;
        flush_res?;
        Ok(self.status())
    }

    pub fn status(&self) -> RecordingStatus {
        RecordingStatus {
            session_id: self.session_id.clone(),
            is_recording: self.is_recording,
            current_file_path: self
                .current_file_path
                .as_ref()
                .map(|p| p.to_string_lossy().into_owned()),
            bytes_written: self.total_bytes_written,
            lines_written: self.total_lines_written,
            part_index: self.part_index,
            error: self.last_error.clone(),
        }
    }
}

impl Drop for RttFileRecorder {
    fn drop(&mut self) {
        if self.is_recording {
            let _ = self.flush_partial_lines();
            let _ = self.flush_writer();
            self.is_recording = false;
        }
    }
}

/// Writes a snapshot of RTT log lines to a target file in the requested format.
pub fn export_rtt_logs(
    path: &str,
    lines: &[ExportLogLine],
    format: LogFileFormat,
    include_timestamp: bool,
    should_strip_ansi: bool,
) -> AppResult<ExportResult> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err(AppError::Recording("export path must not be empty".to_string()));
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
    let mut lines_written = 0u64;

    for line in lines {
        let formatted = format_line(
            format,
            line.channel,
            line.timestamp_ms,
            line.text.trim_end_matches(&['\r', '\n'][..]),
            include_timestamp,
            should_strip_ansi,
        );
        let buf = formatted.as_bytes();
        writer.write_all(buf)?;
        bytes_written = bytes_written.saturating_add(buf.len() as u64);
        lines_written = lines_written.saturating_add(1);
    }

    writer.flush()?;
    writer.get_ref().sync_all()?;

    Ok(ExportResult {
        path: trimmed.to_string(),
        bytes_written,
        lines_written,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(channel: usize, timestamp_ms: u64, text: &str) -> RttDataChunk {
        RttDataChunk {
            channel,
            timestamp_ms,
            text: text.to_string(),
            bytes: text.as_bytes().to_vec(),
        }
    }

    #[test]
    fn strip_ansi_removes_sgr_csi_osc_and_preserves_utf8() {
        let input = "\x1b[1;31m[ERR]\x1b[0m \x1b[2;32m系统启动成功 🚀\x1b[0m\x1b]0;Window Title\x07\x1b[2J done";
        assert_eq!(strip_ansi(input), "[ERR] 系统启动成功 🚀 done");

        // SEGGER RTT_CTRL_* codes + OSC with ST terminator (ESC \)
        let rtt = "\x1b[2;33mWARN\x1b[0m \x1b]8;;https://example.com\x1b\\link\x1b]8;;\x1b\\";
        assert_eq!(strip_ansi(rtt), "WARN link");
    }

    #[test]
    fn recorder_writes_plain_log_with_strip_ansi_and_channel_filter() {
        let dir = tempfile::tempdir().unwrap();
        let config = RecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: None,
            format: LogFileFormat::PlainLog,
            strip_ansi: true,
            include_timestamp: true,
            channels_filter: Some(vec![0]),
            max_file_size_mb: 0,
            auto_record_on_connect: false,
        };

        let mut rec = RttFileRecorder::new("sess-1", "STM32F407VG", config).unwrap();
        rec.write_chunk(&chunk(0, 1_700_000_000_123, "\x1b[32mHel"))
            .unwrap();
        rec.write_chunk(&chunk(0, 1_700_000_000_124, "lo 世界\x1b[0m\r\n"))
            .unwrap();
        rec.write_chunk(&chunk(1, 1_700_000_000_125, "filtered out\n"))
            .unwrap();
        rec.write_chunk(&chunk(0, 1_700_000_000_126, "trailing partial"))
            .unwrap();

        let status = rec.finish().unwrap();
        assert!(!status.is_recording);
        assert_eq!(status.lines_written, 2);

        let path = status.current_file_path.unwrap();
        assert!(path.contains("rtt_STM32F407VG_ch0_"));
        assert!(path.ends_with(".log"));

        let content = fs::read_to_string(&path).unwrap();
        assert!(content.contains("[ch0] Hello 世界\n"));
        assert!(content.contains("[ch0] trailing partial\n"));
        assert!(!content.contains("filtered out"));
        assert!(!content.contains("\x1b["));
    }

    #[test]
    fn recorder_writes_jsonl_format() {
        let dir = tempfile::tempdir().unwrap();
        let config = RecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("session".to_string()),
            format: LogFileFormat::Jsonl,
            strip_ansi: true,
            include_timestamp: false,
            channels_filter: None,
            max_file_size_mb: 0,
            auto_record_on_connect: false,
        };

        let mut rec = RttFileRecorder::new("sess-j", "nRF52840", config).unwrap();
        rec.write_chunk(&chunk(0, 42, "\x1b[31mboom\x1b[0m\n"))
            .unwrap();
        rec.write_chunk(&chunk(1, 43, "ok\n")).unwrap();
        let status = rec.finish().unwrap();

        let path = status.current_file_path.unwrap();
        assert!(path.ends_with(".jsonl"));
        let content = fs::read_to_string(&path).unwrap();
        let lines: Vec<&str> = content.lines().collect();
        assert_eq!(lines.len(), 2);

        let v0: serde_json::Value = serde_json::from_str(lines[0]).unwrap();
        assert_eq!(v0["channel"], 0);
        assert_eq!(v0["timestamp_ms"], 42);
        assert_eq!(v0["text"], "boom");

        let v1: serde_json::Value = serde_json::from_str(lines[1]).unwrap();
        assert_eq!(v1["channel"], 1);
        assert_eq!(v1["text"], "ok");
    }

    #[test]
    fn recorder_rotates_files_with_part001_and_part002() {
        let dir = tempfile::tempdir().unwrap();
        let config = RecordingConfig {
            output_dir: dir.path().to_string_lossy().into_owned(),
            filename_prefix: Some("rotate".to_string()),
            format: LogFileFormat::PlainLog,
            strip_ansi: false,
            include_timestamp: false,
            channels_filter: None,
            max_file_size_mb: 1,
            auto_record_on_connect: false,
        };

        let mut rec = RttFileRecorder::new_with_max_bytes("sess-r", "demo", config, 40).unwrap();
        rec.write_chunk(&chunk(0, 1, "1234567890123456789012345\n"))
            .unwrap();
        rec.write_chunk(&chunk(0, 2, "abcdefghijklmnopqrstuvwxyz\n"))
            .unwrap();

        let status = rec.finish().unwrap();
        assert_eq!(status.part_index, 2);
        assert_eq!(status.lines_written, 2);

        let mut files: Vec<String> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        files.sort();
        assert_eq!(files.len(), 2);
        assert!(files[0].contains("_part001.log"), "got {}", files[0]);
        assert!(files[1].contains("_part002.log"), "got {}", files[1]);
    }

    #[test]
    fn export_rtt_logs_writes_txt_and_jsonl() {
        let dir = tempfile::tempdir().unwrap();
        let lines = vec![
            ExportLogLine {
                timestamp_ms: 1000,
                channel: 0,
                text: "\x1b[33mWARN\x1b[0m low battery".to_string(),
            },
            ExportLogLine {
                timestamp_ms: 2000,
                channel: 1,
                text: "vbat=3.4V".to_string(),
            },
        ];

        let txt_path = dir.path().join("sub").join("export.txt");
        let txt_res = export_rtt_logs(
            txt_path.to_str().unwrap(),
            &lines,
            LogFileFormat::Txt,
            true,
            true,
        )
        .unwrap();
        assert_eq!(txt_res.lines_written, 2);
        assert!(txt_res.bytes_written > 0);
        let txt_content = fs::read_to_string(&txt_path).unwrap();
        assert!(txt_content.contains("[ch0] WARN low battery"));
        assert!(!txt_content.contains("\x1b["));

        let jsonl_path = dir.path().join("export.jsonl");
        let jsonl_res = export_rtt_logs(
            jsonl_path.to_str().unwrap(),
            &lines,
            LogFileFormat::Jsonl,
            false,
            true,
        )
        .unwrap();
        assert_eq!(jsonl_res.lines_written, 2);
        let jsonl_content = fs::read_to_string(&jsonl_path).unwrap();
        assert_eq!(jsonl_content.lines().count(), 2);
    }
}
