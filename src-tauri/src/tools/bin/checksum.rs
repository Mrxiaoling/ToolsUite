use std::io::Read;

use md5::{Digest as _, Md5};
use sha2::Sha256;

use crate::core::error::AppResult;
use crate::tools::bin::types::{BinByteStats, BinChecksums};

pub const STREAM_CHUNK_SIZE: usize = 64 * 1024;
pub const DENSITY_BUCKET_COUNT: usize = 64;

/// Compute standard IEEE 802.3 CRC-32 over an in-memory byte slice.
pub fn compute_crc32_bytes(data: &[u8]) -> u32 {
    crc32fast::hash(data)
}

/// Format bytes as a lowercase hexadecimal string.
pub fn bytes_to_lower_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0F) as usize] as char);
    }
    out
}

/// Update CRC-16/Modbus (polynomial 0xA001 reflected, initial value 0xFFFF).
fn update_crc16_modbus(mut crc: u16, data: &[u8]) -> u16 {
    for &byte in data {
        crc ^= byte as u16;
        for _ in 0..8 {
            if crc & 1 != 0 {
                crc = (crc >> 1) ^ 0xA001;
            } else {
                crc >>= 1;
            }
        }
    }
    crc
}

/// Update CRC-16/CCITT-FALSE (polynomial 0x1021, initial value 0xFFFF, no xorout).
fn update_crc16_ccitt_false(mut crc: u16, data: &[u8]) -> u16 {
    for &byte in data {
        crc ^= (byte as u16) << 8;
        for _ in 0..8 {
            if crc & 0x8000 != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

/// Adaptive streaming tracker used when `total_size_hint` is unknown or smaller than 64 bytes.
struct AdaptiveDensityTracker {
    block_size: u64,
    cur_total: u64,
    cur_used: u64,
    blocks: Vec<(u64, u64)>,
}

impl AdaptiveDensityTracker {
    const MAX_BLOCKS: usize = 1024;

    fn new() -> Self {
        Self {
            block_size: 1,
            cur_total: 0,
            cur_used: 0,
            blocks: Vec::new(),
        }
    }

    fn push(&mut self, is_used: bool) {
        self.cur_total += 1;
        if is_used {
            self.cur_used += 1;
        }
        if self.cur_total == self.block_size {
            self.blocks.push((self.cur_total, self.cur_used));
            self.cur_total = 0;
            self.cur_used = 0;
            if self.blocks.len() >= Self::MAX_BLOCKS {
                self.downsample();
            }
        }
    }

    fn downsample(&mut self) {
        let mut merged = Vec::with_capacity(self.blocks.len() / 2 + 1);
        let mut iter = self.blocks.chunks_exact(2);
        for pair in &mut iter {
            merged.push((pair[0].0 + pair[1].0, pair[0].1 + pair[1].1));
        }
        if let Some(&rem) = iter.remainder().first() {
            self.cur_total += rem.0;
            self.cur_used += rem.1;
        }
        self.blocks = merged;
        self.block_size *= 2;
    }

    fn finalize(mut self, total_size: u64) -> Vec<u8> {
        if total_size == 0 {
            return vec![0u8; DENSITY_BUCKET_COUNT];
        }
        if self.cur_total > 0 {
            self.blocks.push((self.cur_total, self.cur_used));
        }

        let mut bucket_total = [0u64; DENSITY_BUCKET_COUNT];
        let mut bucket_used = [0u64; DENSITY_BUCKET_COUNT];

        // When every byte is its own block (total_size < MAX_BLOCKS), map each bucket cleanly.
        if self.block_size == 1 && self.blocks.len() < DENSITY_BUCKET_COUNT {
            let n = self.blocks.len() as u64;
            let mut out = Vec::with_capacity(DENSITY_BUCKET_COUNT);
            for b in 0..DENSITY_BUCKET_COUNT {
                let start = (b as u64 * n) / DENSITY_BUCKET_COUNT as u64;
                let end = ((b as u64 + 1) * n) / DENSITY_BUCKET_COUNT as u64;
                if end > start {
                    let mut t = 0u64;
                    let mut u = 0u64;
                    for i in start..end {
                        t += self.blocks[i as usize].0;
                        u += self.blocks[i as usize].1;
                    }
                    out.push(pct_u8(u, t));
                } else {
                    let idx = (start as usize).min(self.blocks.len() - 1);
                    let (t, u) = self.blocks[idx];
                    out.push(pct_u8(u, t));
                }
            }
            return out;
        }

        let mut pos = 0u64;
        for (bt, bu) in self.blocks {
            let mid = pos + bt / 2;
            let bucket = (((mid as u128) * (DENSITY_BUCKET_COUNT as u128)) / (total_size as u128))
                .min((DENSITY_BUCKET_COUNT - 1) as u128) as usize;
            bucket_total[bucket] += bt;
            bucket_used[bucket] += bu;
            pos += bt;
        }

        let mut out = Vec::with_capacity(DENSITY_BUCKET_COUNT);
        for b in 0..DENSITY_BUCKET_COUNT {
            out.push(pct_u8(bucket_used[b], bucket_total[b]));
        }
        out
    }
}

fn pct_u8(used: u64, total: u64) -> u8 {
    if total == 0 {
        0
    } else {
        (((used as u128) * 100 + (total as u128) / 2) / (total as u128)).min(100) as u8
    }
}

/// Compute all checksums, MD5, SHA-256, byte counts, Shannon entropy, and 64-bucket density
/// in a single streaming pass over `reader` using 64 KiB chunks.
pub fn compute_stream_summary<R: Read>(
    mut reader: R,
    total_size_hint: Option<u64>,
) -> AppResult<(u64, BinChecksums, BinByteStats)> {
    let mut buf = vec![0u8; STREAM_CHUNK_SIZE];

    let mut crc32_hasher = crc32fast::Hasher::new();
    let mut crc16_modbus: u16 = 0xFFFF;
    let mut crc16_ccitt: u16 = 0xFFFF;
    let mut checksum8: u8 = 0;
    let mut checksum16: u16 = 0;
    let mut checksum32: u32 = 0;
    let mut md5_hasher = Md5::new();
    let mut sha256_hasher = Sha256::new();

    let mut freq = [0u64; 256];
    let mut total_size: u64 = 0;

    let use_direct_buckets = matches!(total_size_hint, Some(h) if h >= DENSITY_BUCKET_COUNT as u64);
    let hint = total_size_hint.unwrap_or(0);
    let mut bucket_total = [0u64; DENSITY_BUCKET_COUNT];
    let mut bucket_used = [0u64; DENSITY_BUCKET_COUNT];
    let mut adaptive = if use_direct_buckets {
        None
    } else {
        Some(AdaptiveDensityTracker::new())
    };

    loop {
        let read_len = reader.read(&mut buf)?;
        if read_len == 0 {
            break;
        }
        let chunk = &buf[..read_len];

        crc32_hasher.update(chunk);
        crc16_modbus = update_crc16_modbus(crc16_modbus, chunk);
        crc16_ccitt = update_crc16_ccitt_false(crc16_ccitt, chunk);
        md5_hasher.update(chunk);
        sha256_hasher.update(chunk);

        if use_direct_buckets {
            for (i, &b) in chunk.iter().enumerate() {
                freq[b as usize] += 1;
                checksum8 = checksum8.wrapping_add(b);
                checksum16 = checksum16.wrapping_add(b as u16);
                checksum32 = checksum32.wrapping_add(b as u32);

                let pos = total_size + i as u64;
                let bucket =
                    (((pos as u128) * (DENSITY_BUCKET_COUNT as u128)) / (hint as u128))
                        .min((DENSITY_BUCKET_COUNT - 1) as u128) as usize;
                bucket_total[bucket] += 1;
                if b != 0xFF && b != 0x00 {
                    bucket_used[bucket] += 1;
                }
            }
        } else {
            let tracker = adaptive.as_mut().expect("adaptive tracker initialized");
            for &b in chunk {
                freq[b as usize] += 1;
                checksum8 = checksum8.wrapping_add(b);
                checksum16 = checksum16.wrapping_add(b as u16);
                checksum32 = checksum32.wrapping_add(b as u32);
                tracker.push(b != 0xFF && b != 0x00);
            }
        }

        total_size += read_len as u64;
    }

    let ff_count = freq[0xFF];
    let zero_count = freq[0x00];

    let entropy = if total_size == 0 {
        0.0
    } else {
        let len_f = total_size as f64;
        let mut h = 0.0_f64;
        for &count in &freq {
            if count > 0 {
                let p = count as f64 / len_f;
                h -= p * p.log2();
            }
        }
        h.clamp(0.0, 8.0)
    };

    let density_buckets = if let Some(tracker) = adaptive {
        tracker.finalize(total_size)
    } else {
        let mut out = Vec::with_capacity(DENSITY_BUCKET_COUNT);
        for b in 0..DENSITY_BUCKET_COUNT {
            out.push(pct_u8(bucket_used[b], bucket_total[b]));
        }
        out
    };

    let checksums = BinChecksums {
        crc32: crc32_hasher.finalize(),
        crc16_modbus,
        crc16_ccitt_false: crc16_ccitt,
        checksum8,
        checksum16,
        checksum32,
        md5: bytes_to_lower_hex(&md5_hasher.finalize()),
        sha256: bytes_to_lower_hex(&sha256_hasher.finalize()),
    };

    let stats = BinByteStats {
        ff_count,
        zero_count,
        entropy,
        density_buckets,
    };

    Ok((total_size, checksums, stats))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn standard_check_vector_123456789() {
        let data = b"123456789";
        assert_eq!(compute_crc32_bytes(data), 0xCBF4_3926);

        let (size, checksums, stats) =
            compute_stream_summary(Cursor::new(data), Some(data.len() as u64)).unwrap();

        assert_eq!(size, 9);
        assert_eq!(checksums.crc32, 0xCBF4_3926);
        assert_eq!(checksums.crc16_modbus, 0x4B37);
        assert_eq!(checksums.crc16_ccitt_false, 0x29B1);
        let expected_sum: u32 = data.iter().map(|&b| b as u32).sum();
        assert_eq!(checksums.checksum8, expected_sum as u8);
        assert_eq!(checksums.checksum16, expected_sum as u16);
        assert_eq!(checksums.checksum32, expected_sum);
        assert_eq!(checksums.md5, "25f9e794323b453885f5181f1b624d0b");
        assert_eq!(
            checksums.sha256,
            "15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225"
        );
        assert_eq!(stats.ff_count, 0);
        assert_eq!(stats.zero_count, 0);
        assert_eq!(stats.density_buckets.len(), 64);
        assert!(stats.density_buckets.iter().all(|&v| v == 100));
    }

    #[test]
    fn empty_input_returns_zero_stats() {
        let (size, checksums, stats) = compute_stream_summary(Cursor::new(b""), Some(0)).unwrap();
        assert_eq!(size, 0);
        assert_eq!(checksums.crc32, 0);
        assert_eq!(stats.ff_count, 0);
        assert_eq!(stats.zero_count, 0);
        assert_eq!(stats.entropy, 0.0);
        assert_eq!(stats.density_buckets.len(), 64);
        assert!(stats.density_buckets.iter().all(|&v| v == 0));
    }

    #[test]
    fn entropy_and_density_buckets() {
        let all_ff = vec![0xFFu8; 1024];
        let (_, _, stats_ff) =
            compute_stream_summary(Cursor::new(&all_ff), Some(all_ff.len() as u64)).unwrap();
        assert_eq!(stats_ff.ff_count, 1024);
        assert_eq!(stats_ff.zero_count, 0);
        assert!((stats_ff.entropy - 0.0).abs() < 1e-9);
        assert!(stats_ff.density_buckets.iter().all(|&v| v == 0));

        let mut uniform = Vec::with_capacity(256 * 4);
        for _ in 0..4 {
            for b in 0u8..=255 {
                uniform.push(b);
            }
        }
        let (_, _, stats_uni) =
            compute_stream_summary(Cursor::new(&uniform), Some(uniform.len() as u64)).unwrap();
        assert!((stats_uni.entropy - 8.0).abs() < 1e-9);
        assert_eq!(stats_uni.ff_count, 4);
        assert_eq!(stats_uni.zero_count, 4);

        let mut half = vec![0xFFu8; 512];
        half.extend(vec![0x55u8; 512]);
        let (_, _, stats_half) =
            compute_stream_summary(Cursor::new(&half), Some(half.len() as u64)).unwrap();
        assert!(stats_half.density_buckets[..32].iter().all(|&v| v == 0));
        assert!(stats_half.density_buckets[32..].iter().all(|&v| v == 100));
    }

    #[test]
    fn streaming_across_multiple_chunks_without_hint() {
        let mut data = vec![0x00u8; 70_000];
        data.extend(vec![0xA5u8; 70_000]);
        let (size, checksums, stats) = compute_stream_summary(Cursor::new(&data), None).unwrap();
        assert_eq!(size, 140_000);
        assert_eq!(checksums.crc32, compute_crc32_bytes(&data));
        assert_eq!(stats.zero_count, 70_000);
        assert_eq!(stats.density_buckets.len(), 64);
        assert_eq!(stats.density_buckets[0], 0);
        assert_eq!(stats.density_buckets[63], 100);
    }
}
