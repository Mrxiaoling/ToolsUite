use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;

use ihex::{Reader, Record};

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::checksum::compute_crc32_bytes;
use crate::tools::bin::types::HexToBinResult;

/// Maximum contiguous span allowed when flattening an Intel HEX image (256 MiB).
const MAX_IHEX_SPAN: u64 = 256 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct IhexImage {
    pub base_address: u64,
    pub start_linear_address: Option<u32>,
    pub bytes: Vec<u8>,
    /// Coalesced `(absolute_start_address, length)` ranges that had explicit data records.
    pub segments: Vec<(u64, usize)>,
}

/// Returns true if the path has a `.hex` or `.ihex` extension (case-insensitive).
pub fn is_ihex_path(path: &str) -> bool {
    Path::new(path)
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("hex") || ext.eq_ignore_ascii_case("ihex"))
        .unwrap_or(false)
}

/// Load and flatten an Intel HEX file into a contiguous binary image filled with `fill_byte`.
pub fn load_ihex_image(path: &str, fill_byte: u8) -> AppResult<IhexImage> {
    let raw = fs::read_to_string(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidData {
            AppError::BinFormat(format!("Invalid UTF-8 in Intel HEX file '{path}': {e}"))
        } else {
            AppError::Io(e.to_string())
        }
    })?;

    let mut upper_address: u64 = 0;
    let mut start_linear_address: Option<u32> = None;
    let mut chunks: Vec<(u64, Vec<u8>)> = Vec::new();

    let reader = Reader::new(&raw);
    for (idx, item) in reader.enumerate() {
        let record = item.map_err(|e| {
            AppError::BinFormat(format!(
                "Intel HEX parse error at record {}: {e}",
                idx + 1
            ))
        })?;

        match record {
            Record::Data { offset, value } => {
                let abs_addr = upper_address
                    .checked_add(offset as u64)
                    .ok_or_else(|| AppError::BinFormat("Intel HEX address overflow".into()))?;
                if !value.is_empty() {
                    chunks.push((abs_addr, value));
                }
            }
            Record::ExtendedSegmentAddress(seg) => {
                upper_address = (seg as u64) << 4;
            }
            Record::ExtendedLinearAddress(ext) => {
                upper_address = (ext as u64) << 16;
            }
            Record::StartLinearAddress(addr) => {
                start_linear_address = Some(addr);
            }
            Record::StartSegmentAddress { cs, ip } => {
                if start_linear_address.is_none() {
                    start_linear_address = Some(((cs as u32) << 4).wrapping_add(ip as u32));
                }
            }
            Record::EndOfFile => {
                break;
            }
        }
    }

    if chunks.is_empty() {
        return Err(AppError::BinFormat(
            "Intel HEX file contains no data records".into(),
        ));
    }

    let mut min_addr = u64::MAX;
    let mut max_end = 0u64;
    for (addr, data) in &chunks {
        let end = addr
            .checked_add(data.len() as u64)
            .ok_or_else(|| AppError::BinFormat("Intel HEX end address overflow".into()))?;
        if *addr < min_addr {
            min_addr = *addr;
        }
        if end > max_end {
            max_end = end;
        }
    }

    let span = max_end
        .checked_sub(min_addr)
        .ok_or_else(|| AppError::BinFormat("Intel HEX address range underflow".into()))?;

    if span > MAX_IHEX_SPAN {
        return Err(AppError::BinFormat(format!(
            "Intel HEX address span ({span} bytes) exceeds 256 MiB limit"
        )));
    }

    let mut bytes = vec![fill_byte; span as usize];
    let mut raw_ranges: Vec<(u64, u64)> = Vec::with_capacity(chunks.len());

    for (addr, data) in &chunks {
        let start = (*addr - min_addr) as usize;
        let end = start + data.len();
        bytes[start..end].copy_from_slice(data);
        raw_ranges.push((*addr, *addr + data.len() as u64));
    }

    raw_ranges.sort_by_key(|&(s, e)| (s, e));
    let mut segments: Vec<(u64, usize)> = Vec::new();
    for (start, end) in raw_ranges {
        if let Some(last) = segments.last_mut() {
            let last_end = last.0 + last.1 as u64;
            if start <= last_end {
                let merged_end = last_end.max(end);
                last.1 = (merged_end - last.0) as usize;
                continue;
            }
        }
        segments.push((start, (end - start) as usize));
    }

    Ok(IhexImage {
        base_address: min_addr,
        start_linear_address,
        bytes,
        segments,
    })
}

/// Convert an Intel HEX file to a raw binary file filled with `fill_byte`.
pub fn convert_hex_to_bin(
    hex_path: &str,
    output_path: &str,
    fill_byte: u8,
) -> AppResult<HexToBinResult> {
    let image = load_ihex_image(hex_path, fill_byte)?;
    let crc32 = compute_crc32_bytes(&image.bytes);

    if let Some(parent) = Path::new(output_path).parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let file = File::create(output_path)?;
    let mut writer = BufWriter::new(file);
    writer.write_all(&image.bytes)?;
    writer.flush()?;

    Ok(HexToBinResult {
        output_path: output_path.to_string(),
        base_address: image.base_address,
        size: image.bytes.len() as u64,
        crc32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ihex::create_object_file_representation;
    use tempfile::TempDir;

    #[test]
    fn recognizes_hex_extensions() {
        assert!(is_ihex_path("firmware.hex"));
        assert!(is_ihex_path("C:\\fw\\APP.IHEX"));
        assert!(!is_ihex_path("firmware.bin"));
        assert!(!is_ihex_path("firmware"));
    }

    #[test]
    fn loads_ihex32_with_extended_linear_address_and_gap_fill() {
        let records = vec![
            Record::ExtendedLinearAddress(0x0800),
            Record::Data {
                offset: 0x0000,
                value: vec![0xDE, 0xAD, 0xBE, 0xEF],
            },
            Record::Data {
                offset: 0x0008,
                value: vec![0x01, 0x02, 0x03, 0x04],
            },
            Record::StartLinearAddress(0x0800_0101),
            Record::EndOfFile,
        ];
        let hex_text = create_object_file_representation(&records).unwrap();

        let dir = TempDir::new().unwrap();
        let hex_path = dir.path().join("app.hex");
        let bin_path = dir.path().join("app.bin");
        fs::write(&hex_path, &hex_text).unwrap();

        let image = load_ihex_image(hex_path.to_str().unwrap(), 0xFF).unwrap();
        assert_eq!(image.base_address, 0x0800_0000);
        assert_eq!(image.start_linear_address, Some(0x0800_0101));
        assert_eq!(
            image.bytes,
            vec![
                0xDE, 0xAD, 0xBE, 0xEF, 0xFF, 0xFF, 0xFF, 0xFF, 0x01, 0x02, 0x03, 0x04
            ]
        );
        assert_eq!(image.segments, vec![(0x0800_0000, 4), (0x0800_0008, 4)]);

        let conv =
            convert_hex_to_bin(hex_path.to_str().unwrap(), bin_path.to_str().unwrap(), 0xFF)
                .unwrap();
        assert_eq!(conv.base_address, 0x0800_0000);
        assert_eq!(conv.size, 12);
        assert_eq!(conv.crc32, compute_crc32_bytes(&image.bytes));
        assert_eq!(fs::read(&bin_path).unwrap(), image.bytes);
    }

    #[test]
    fn rejects_invalid_checksum() {
        let dir = TempDir::new().unwrap();
        let hex_path = dir.path().join("bad.hex");
        // Valid record checksum would be 0x45; replace with 0x00.
        fs::write(&hex_path, ":04000000DEADBEEF00\n:00000001FF\n").unwrap();

        let err = load_ihex_image(hex_path.to_str().unwrap(), 0xFF).unwrap_err();
        assert_eq!(err.code(), "bin_format");
    }
}
