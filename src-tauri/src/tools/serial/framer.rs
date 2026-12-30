use std::time::{Duration, Instant};

use crate::tools::serial::types::{FrameEndian, FramingConfig};

/// Hard upper bound for any single frame buffer to prevent unbounded memory growth.
pub const MAX_ALLOWED_FRAME_BYTES: usize = 262_144;

/// Parses a human-entered hex string into raw bytes.
///
/// Accepts formats such as `"AA 55"`, `"aa55"`, `"0x0D 0x0A"`, `"AA:55"`, `"AA-55"`,
/// and `"0xAA, 0x55"`. Non-hex separators and dangling odd nibbles are ignored safely.
pub fn parse_hex_string(input: &str) -> Vec<u8> {
    let mut cleaned = String::with_capacity(input.len());
    for token in input.split(|c: char| c.is_whitespace() || matches!(c, ',' | ':' | '-' | '_')) {
        if token.is_empty() {
            continue;
        }
        let stripped = token
            .strip_prefix("0x")
            .or_else(|| token.strip_prefix("0X"))
            .unwrap_or(token);
        if !stripped.is_empty() && stripped.chars().all(|ch| ch.is_ascii_hexdigit()) {
            cleaned.push_str(stripped);
        }
    }

    let bytes = cleaned.as_bytes();
    let mut out = Vec::with_capacity(bytes.len() / 2);
    let mut i = 0;
    while i + 1 < bytes.len() {
        if let (Some(hi), Some(lo)) = (hex_nibble(bytes[i]), hex_nibble(bytes[i + 1])) {
            out.push((hi << 4) | lo);
        }
        i += 2;
    }
    out
}

#[inline]
fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

#[inline]
fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || needle.len() > haystack.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

#[inline]
fn read_length_field(slice: &[u8], endian: &FrameEndian) -> Option<u64> {
    match (slice.len(), endian) {
        (1, _) => Some(slice[0] as u64),
        (2, FrameEndian::Little) => Some(u16::from_le_bytes([slice[0], slice[1]]) as u64),
        (2, FrameEndian::Big) => Some(u16::from_be_bytes([slice[0], slice[1]]) as u64),
        (4, FrameEndian::Little) => Some(u32::from_le_bytes([
            slice[0], slice[1], slice[2], slice[3],
        ]) as u64),
        (4, FrameEndian::Big) => Some(u32::from_be_bytes([
            slice[0], slice[1], slice[2], slice[3],
        ]) as u64),
        _ => None,
    }
}

enum CompiledConfig {
    IdleTimeout {
        timeout: Duration,
        max_frame_bytes: usize,
    },
    Delimiter {
        delimiter: Vec<u8>,
        include_delimiter: bool,
        max_frame_bytes: usize,
    },
    HeaderLengthTail {
        header: Vec<u8>,
        length_offset: usize,
        length_bytes: usize,
        length_endian: FrameEndian,
        length_adjustment: i32,
        tail: Vec<u8>,
        max_frame_bytes: usize,
    },
    FixedLength {
        length: usize,
    },
}

impl CompiledConfig {
    fn from_config(config: &FramingConfig) -> Self {
        match config {
            FramingConfig::IdleTimeout {
                timeout_ms,
                max_frame_bytes,
            } => Self::IdleTimeout {
                timeout: Duration::from_millis(*timeout_ms),
                max_frame_bytes: (*max_frame_bytes).clamp(1, MAX_ALLOWED_FRAME_BYTES),
            },
            FramingConfig::Delimiter {
                delimiter_hex,
                include_delimiter,
                max_frame_bytes,
            } => Self::Delimiter {
                delimiter: parse_hex_string(delimiter_hex),
                include_delimiter: *include_delimiter,
                max_frame_bytes: (*max_frame_bytes).clamp(1, MAX_ALLOWED_FRAME_BYTES),
            },
            FramingConfig::HeaderLengthTail {
                header_hex,
                length_offset,
                length_bytes,
                length_endian,
                length_adjustment,
                tail_hex,
                max_frame_bytes,
            } => {
                let len_width = match *length_bytes {
                    1 | 2 | 4 => *length_bytes as usize,
                    _ => 1,
                };
                Self::HeaderLengthTail {
                    header: parse_hex_string(header_hex),
                    length_offset: *length_offset,
                    length_bytes: len_width,
                    length_endian: length_endian.clone(),
                    length_adjustment: *length_adjustment,
                    tail: tail_hex
                        .as_deref()
                        .map(parse_hex_string)
                        .unwrap_or_default(),
                    max_frame_bytes: (*max_frame_bytes).clamp(1, MAX_ALLOWED_FRAME_BYTES),
                }
            }
            FramingConfig::FixedLength { length } => Self::FixedLength {
                length: (*length).clamp(1, MAX_ALLOWED_FRAME_BYTES),
            },
        }
    }
}

/// Stateful stream framer converting raw incoming byte chunks into protocol frames.
pub struct StreamFramer {
    config: FramingConfig,
    compiled: CompiledConfig,
    buffer: Vec<u8>,
    last_rx: Option<Instant>,
}

impl StreamFramer {
    pub fn new(config: FramingConfig) -> Self {
        let compiled = CompiledConfig::from_config(&config);
        Self {
            config,
            compiled,
            buffer: Vec::new(),
            last_rx: None,
        }
    }

    pub fn config(&self) -> &FramingConfig {
        &self.config
    }

    /// Hot-reloads framing configuration and cleanly resets any partial frame state.
    pub fn update_config(&mut self, config: FramingConfig) {
        self.compiled = CompiledConfig::from_config(&config);
        self.config = config;
        self.buffer.clear();
        self.last_rx = None;
    }

    /// Feeds incoming bytes into the framer and returns all complete frames produced.
    pub fn push(&mut self, data: &[u8], now: Instant) -> Vec<Vec<u8>> {
        let mut frames = Vec::new();
        if data.is_empty() {
            return frames;
        }

        match &self.compiled {
            CompiledConfig::IdleTimeout {
                timeout,
                max_frame_bytes,
            } => {
                if !self.buffer.is_empty() {
                    if let Some(prev) = self.last_rx {
                        if now.saturating_duration_since(prev) >= *timeout {
                            frames.push(std::mem::take(&mut self.buffer));
                        }
                    }
                }
                self.buffer.extend_from_slice(data);
                while self.buffer.len() >= *max_frame_bytes {
                    frames.push(self.buffer.drain(..*max_frame_bytes).collect());
                }
                self.last_rx = if self.buffer.is_empty() {
                    None
                } else {
                    Some(now)
                };
            }
            CompiledConfig::Delimiter {
                delimiter,
                include_delimiter,
                max_frame_bytes,
            } => {
                self.buffer.extend_from_slice(data);
                self.last_rx = Some(now);

                if delimiter.is_empty() {
                    while self.buffer.len() >= *max_frame_bytes {
                        frames.push(self.buffer.drain(..*max_frame_bytes).collect());
                    }
                    if self.buffer.is_empty() {
                        self.last_rx = None;
                    }
                    return frames;
                }

                let delim_len = delimiter.len();
                let max_len = *max_frame_bytes;
                loop {
                    if let Some(pos) = find_subslice(&self.buffer, delimiter) {
                        let emit_len = if *include_delimiter {
                            pos + delim_len
                        } else {
                            pos
                        };
                        if emit_len <= max_len {
                            let frame: Vec<u8> = self.buffer.drain(..pos + delim_len).collect();
                            if *include_delimiter {
                                frames.push(frame);
                            } else if pos > 0 {
                                frames.push(frame[..pos].to_vec());
                            }
                            continue;
                        }
                    }
                    if self.buffer.len() >= max_len {
                        frames.push(self.buffer.drain(..max_len).collect());
                        continue;
                    }
                    break;
                }

                if self.buffer.is_empty() {
                    self.last_rx = None;
                }
            }
            CompiledConfig::HeaderLengthTail {
                header,
                length_offset,
                length_bytes,
                length_endian,
                length_adjustment,
                tail,
                max_frame_bytes,
            } => {
                self.buffer.extend_from_slice(data);
                self.last_rx = Some(now);
                let max_len = *max_frame_bytes;

                loop {
                    if self.buffer.is_empty() {
                        break;
                    }

                    // Step 1: Synchronize to header sequence (if configured).
                    if !header.is_empty() {
                        if let Some(pos) = find_subslice(&self.buffer, header) {
                            if pos > 0 {
                                self.buffer.drain(..pos);
                            }
                        } else {
                            let keep = header.len().saturating_sub(1);
                            if self.buffer.len() > keep {
                                let drop_len = self.buffer.len() - keep;
                                self.buffer.drain(..drop_len);
                            }
                            break;
                        }
                    }

                    // Step 2: Ensure length field bytes are available.
                    let len_end = match length_offset.checked_add(*length_bytes) {
                        Some(end) if end <= max_len => end,
                        _ => {
                            self.buffer.drain(..1);
                            continue;
                        }
                    };

                    if self.buffer.len() < len_end {
                        break;
                    }

                    // Step 3: Decode total expected frame length.
                    let raw_len = match read_length_field(
                        &self.buffer[*length_offset..len_end],
                        length_endian,
                    ) {
                        Some(v) => v,
                        None => {
                            self.buffer.drain(..1);
                            continue;
                        }
                    };

                    let total_i128 = (raw_len as i128) + (*length_adjustment as i128);
                    let min_len = header.len().max(len_end).max(tail.len()).max(1);
                    if total_i128 < (min_len as i128) || total_i128 > (max_len as i128) {
                        // Implausible length; drop 1 byte and resync.
                        self.buffer.drain(..1);
                        continue;
                    }
                    let expected_len = total_i128 as usize;

                    // Step 4: Wait until full frame bytes have arrived.
                    if self.buffer.len() < expected_len {
                        break;
                    }

                    // Step 5: Optionally verify trailing tail sequence.
                    if !tail.is_empty() {
                        let tail_start = expected_len - tail.len();
                        if self.buffer[tail_start..expected_len] != tail[..] {
                            // Tail mismatch (likely false header inside noise/payload): resync!
                            self.buffer.drain(..1);
                            continue;
                        }
                    }

                    frames.push(self.buffer.drain(..expected_len).collect());
                }

                if self.buffer.is_empty() {
                    self.last_rx = None;
                }
            }
            CompiledConfig::FixedLength { length } => {
                self.buffer.extend_from_slice(data);
                self.last_rx = Some(now);
                while self.buffer.len() >= *length {
                    frames.push(self.buffer.drain(..*length).collect());
                }
                if self.buffer.is_empty() {
                    self.last_rx = None;
                }
            }
        }

        frames
    }

    /// Checks whether an `IdleTimeout` buffer has expired and should be emitted.
    pub fn poll_timeout(&mut self, now: Instant) -> Option<Vec<u8>> {
        match &self.compiled {
            CompiledConfig::IdleTimeout { timeout, .. } => {
                if self.buffer.is_empty() {
                    return None;
                }
                let last = self.last_rx?;
                if now.saturating_duration_since(last) >= *timeout {
                    self.last_rx = None;
                    Some(std::mem::take(&mut self.buffer))
                } else {
                    None
                }
            }
            _ => None,
        }
    }

    /// Forcibly flushes any buffered partial frame bytes.
    pub fn flush(&mut self) -> Option<Vec<u8>> {
        if self.buffer.is_empty() {
            self.last_rx = None;
            return None;
        }
        self.last_rx = None;
        Some(std::mem::take(&mut self.buffer))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_hex_string_handles_common_formats() {
        assert_eq!(parse_hex_string("AA 55 0D 0A"), vec![0xAA, 0x55, 0x0D, 0x0A]);
        assert_eq!(parse_hex_string("0x01, 0x03:00-00_0002"), vec![0x01, 0x03, 0x00, 0x00, 0x00, 0x02]);
        assert_eq!(parse_hex_string("deadbeef"), vec![0xDE, 0xAD, 0xBE, 0xEF]);
        assert_eq!(parse_hex_string("  invalid zz 0xF  "), Vec::<u8>::new());
    }

    #[test]
    fn idle_timeout_flushes_on_timeout_and_max_bytes() {
        let mut framer = StreamFramer::new(FramingConfig::IdleTimeout {
            timeout_ms: 50,
            max_frame_bytes: 6,
        });
        let t0 = Instant::now();

        assert!(framer.push(b"abc", t0).is_empty());
        assert_eq!(framer.poll_timeout(t0 + Duration::from_millis(49)), None);
        assert_eq!(
            framer.poll_timeout(t0 + Duration::from_millis(50)),
            Some(b"abc".to_vec())
        );
        assert_eq!(framer.poll_timeout(t0 + Duration::from_millis(100)), None);

        // Max buffer cap emits immediately.
        let frames = framer.push(b"12345678", t0 + Duration::from_millis(200));
        assert_eq!(frames, vec![b"123456".to_vec()]);
        assert_eq!(framer.flush(), Some(b"78".to_vec()));
    }

    #[test]
    fn delimiter_handles_sticky_split_and_include_flag() {
        let mut framer = StreamFramer::new(FramingConfig::Delimiter {
            delimiter_hex: "0D 0A".to_string(),
            include_delimiter: false,
            max_frame_bytes: 64,
        });
        let now = Instant::now();

        // Split packet + sticky packets
        assert!(framer.push(b"HEL", now).is_empty());
        let frames = framer.push(b"LO\r\nWORLD\r\n\r\nOK\r", now);
        assert_eq!(frames, vec![b"HELLO".to_vec(), b"WORLD".to_vec()]);
        let frames2 = framer.push(b"\n", now);
        assert_eq!(frames2, vec![b"OK".to_vec()]);

        // Include delimiter + max_frame_bytes fallback
        framer.update_config(FramingConfig::Delimiter {
            delimiter_hex: "0A".to_string(),
            include_delimiter: true,
            max_frame_bytes: 5,
        });
        let frames3 = framer.push(b"12345678\n", now);
        assert_eq!(frames3, vec![b"12345".to_vec(), b"678\n".to_vec()]);
    }

    #[test]
    fn header_length_tail_handles_split_sticky_and_tail_resync() {
        // Frame: [AA 55] [len:u8] [payload:len bytes] [0D]
        // total = len + 4
        let mut framer = StreamFramer::new(FramingConfig::HeaderLengthTail {
            header_hex: "AA 55".to_string(),
            length_offset: 2,
            length_bytes: 1,
            length_endian: FrameEndian::Little,
            length_adjustment: 4,
            tail_hex: Some("0D".to_string()),
            max_frame_bytes: 64,
        });
        let now = Instant::now();

        // Leading noise + false header with bad tail + real split/sticky frames
        let mut stream = Vec::new();
        stream.extend_from_slice(&[0x00, 0x11]); // noise
        // False header whose payload contains the real header (tail at byte 5 is 0x02 != 0x0D)
        stream.extend_from_slice(&[0xAA, 0x55, 0x02, 0xAA, 0x55, 0x02]);
        stream.extend_from_slice(&[0x01, 0x02, 0x0D]); // completes embedded AA 55 02 01 02 0D!
        stream.extend_from_slice(&[0xAA, 0x55, 0x01]); // split start of frame 2

        let frames1 = framer.push(&stream, now);
        assert_eq!(frames1, vec![vec![0xAA, 0x55, 0x02, 0x01, 0x02, 0x0D]]);

        let frames2 = framer.push(&[0xFE, 0x0D], now);
        assert_eq!(frames2, vec![vec![0xAA, 0x55, 0x01, 0xFE, 0x0D]]);
    }

    #[test]
    fn header_length_tail_supports_be_u16_and_resyncs_on_implausible_length() {
        let mut framer = StreamFramer::new(FramingConfig::HeaderLengthTail {
            header_hex: "5A A5".to_string(),
            length_offset: 2,
            length_bytes: 2,
            length_endian: FrameEndian::Big,
            length_adjustment: 4,
            tail_hex: None,
            max_frame_bytes: 32,
        });
        let now = Instant::now();

        // First header has implausible length 0x0100 (> 32), should drop 1 byte and find real header.
        let data = [0x5A, 0xA5, 0x01, 0x00, 0x5A, 0xA5, 0x00, 0x02, 0xBE, 0xEF];
        let frames = framer.push(&data, now);
        assert_eq!(frames, vec![vec![0x5A, 0xA5, 0x00, 0x02, 0xBE, 0xEF]]);
    }

    #[test]
    fn fixed_length_emits_exact_chunks_and_update_resets_partial() {
        let mut framer = StreamFramer::new(FramingConfig::FixedLength { length: 4 });
        let now = Instant::now();

        assert!(framer.push(&[1, 2, 3], now).is_empty());
        let frames = framer.push(&[4, 5, 6, 7, 8, 9], now);
        assert_eq!(frames, vec![vec![1, 2, 3, 4], vec![5, 6, 7, 8]]);

        // Hot-reload resets leftover [9]
        framer.update_config(FramingConfig::FixedLength { length: 2 });
        assert_eq!(framer.push(&[10, 11], now), vec![vec![10, 11]]);
    }
}
