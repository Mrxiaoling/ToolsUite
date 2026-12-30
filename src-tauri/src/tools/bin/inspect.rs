use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::Path;

use crate::core::error::{AppError, AppResult};
use crate::tools::bin::checksum::{compute_stream_summary, STREAM_CHUNK_SIZE};
use crate::tools::bin::ihex::{is_ihex_path, load_ihex_image};
use crate::tools::bin::types::{
    BinFileSummary, BinSearchMatch, BinSearchMode, BinSearchRequest, BinSliceResponse,
    BinSourceFormat, DetectedHeader, ExtractedString, HeaderField,
};

const HEADER_SCAN_LEN: usize = 64 * 1024;
const MAX_SLICE_LEN: u32 = 256 * 1024;
const DEFAULT_SEARCH_LIMIT: usize = 500;
const DEFAULT_STRING_MIN_LEN: usize = 4;
const DEFAULT_STRING_LIMIT: usize = 1000;
const MAX_STRING_LEN: usize = 4096;

/// Inspect a `.bin` or Intel `.hex`/`.ihex` file: checksums, stats, density buckets, and headers.
pub fn inspect_file(path: &str, fill_byte: Option<u8>) -> AppResult<BinFileSummary> {
    let file_name = Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| path.to_string());

    if is_ihex_path(path) {
        let image = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
        let scan_end = image.bytes.len().min(HEADER_SCAN_LEN);
        let detected_headers = detect_headers(&image.bytes[..scan_end]);
        let (size, checksums, stats) =
            compute_stream_summary(Cursor::new(&image.bytes), Some(image.bytes.len() as u64))?;

        Ok(BinFileSummary {
            path: path.to_string(),
            file_name,
            size,
            source_format: BinSourceFormat::Ihex,
            ihex_base_address: Some(image.base_address),
            checksums,
            stats,
            detected_headers,
        })
    } else {
        let mut file = File::open(path)?;
        let total_size = file.metadata()?.len();

        let scan_len = (total_size as usize).min(HEADER_SCAN_LEN);
        let mut header_buf = vec![0u8; scan_len];
        if scan_len > 0 {
            file.read_exact(&mut header_buf)?;
        }
        let detected_headers = detect_headers(&header_buf);

        file.seek(SeekFrom::Start(0))?;
        let reader = BufReader::with_capacity(STREAM_CHUNK_SIZE, file);
        let (size, checksums, stats) = compute_stream_summary(reader, Some(total_size))?;

        Ok(BinFileSummary {
            path: path.to_string(),
            file_name,
            size,
            source_format: BinSourceFormat::Bin,
            ihex_base_address: None,
            checksums,
            stats,
            detected_headers,
        })
    }
}

/// Read a bounded slice (max 256 KiB) starting at `offset`.
pub fn read_slice(
    path: &str,
    offset: u64,
    length: u32,
    fill_byte: Option<u8>,
) -> AppResult<BinSliceResponse> {
    let capped_len = length.min(MAX_SLICE_LEN) as usize;

    if is_ihex_path(path) {
        let image = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
        let total_size = image.bytes.len() as u64;
        if offset >= total_size || capped_len == 0 {
            return Ok(BinSliceResponse {
                offset,
                total_size,
                bytes: Vec::new(),
            });
        }
        let start = offset as usize;
        let end = start.saturating_add(capped_len).min(image.bytes.len());
        return Ok(BinSliceResponse {
            offset,
            total_size,
            bytes: image.bytes[start..end].to_vec(),
        });
    }

    let mut file = File::open(path)?;
    let total_size = file.metadata()?.len();
    if offset >= total_size || capped_len == 0 {
        return Ok(BinSliceResponse {
            offset,
            total_size,
            bytes: Vec::new(),
        });
    }

    let to_read = (total_size - offset).min(capped_len as u64) as usize;
    let mut bytes = vec![0u8; to_read];
    file.seek(SeekFrom::Start(offset))?;
    file.read_exact(&mut bytes)?;

    Ok(BinSliceResponse {
        offset,
        total_size,
        bytes,
    })
}

/// Parse a search query into a list of optional target bytes (`None` = wildcard `??`).
fn parse_search_pattern(mode: &BinSearchMode, query: &str) -> AppResult<Vec<Option<u8>>> {
    match mode {
        BinSearchMode::Ascii => {
            if query.is_empty() {
                return Err(AppError::BinFormat("Search query cannot be empty".into()));
            }
            Ok(query.as_bytes().iter().map(|&b| Some(b)).collect())
        }
        BinSearchMode::Hex => {
            let compact: String = query.chars().filter(|c| !c.is_whitespace()).collect();
            if compact.is_empty() {
                return Err(AppError::BinFormat(
                    "Hex search query cannot be empty".into(),
                ));
            }
            if compact.len() % 2 != 0 {
                return Err(AppError::BinFormat(
                    "Hex search query must contain an even number of characters".into(),
                ));
            }
            let raw = compact.as_bytes();
            let mut pattern = Vec::with_capacity(raw.len() / 2);
            for pair in raw.chunks_exact(2) {
                if pair == b"??" {
                    pattern.push(None);
                } else {
                    let s = std::str::from_utf8(pair)
                        .map_err(|_| AppError::BinFormat("Invalid hex pattern".into()))?;
                    let byte = u8::from_str_radix(s, 16).map_err(|_| {
                        AppError::BinFormat(format!("Invalid hex byte '{s}' in search query"))
                    })?;
                    pattern.push(Some(byte));
                }
            }
            Ok(pattern)
        }
    }
}

fn format_preview_hex(bytes: &[u8]) -> String {
    let limit = bytes.len().min(32);
    let mut parts: Vec<String> = bytes[..limit].iter().map(|b| format!("{b:02X}")).collect();
    if bytes.len() > limit {
        parts.push("...".to_string());
    }
    parts.join(" ")
}

fn search_stream<R: Read>(
    mut reader: R,
    pattern: &[Option<u8>],
    start_offset: u64,
    max_results: usize,
) -> AppResult<Vec<BinSearchMatch>> {
    if max_results == 0 || pattern.is_empty() {
        return Ok(Vec::new());
    }

    let pat_len = pattern.len();
    let mut matches = Vec::new();
    let mut read_buf = vec![0u8; STREAM_CHUNK_SIZE];
    let mut window: Vec<u8> = Vec::with_capacity(STREAM_CHUNK_SIZE + pat_len);
    let mut window_base_offset = start_offset;
    let mut checked_up_to = 0usize;

    loop {
        let n = reader.read(&mut read_buf)?;
        if n == 0 {
            break;
        }
        window.extend_from_slice(&read_buf[..n]);

        if window.len() >= pat_len {
            let max_start = window.len() - pat_len;
            let mut i = checked_up_to;
            while i <= max_start {
                let candidate = &window[i..i + pat_len];
                let matched = candidate
                    .iter()
                    .zip(pattern.iter())
                    .all(|(&b, &p)| match p {
                        Some(expected) => b == expected,
                        None => true,
                    });
                if matched {
                    matches.push(BinSearchMatch {
                        offset: window_base_offset + i as u64,
                        length: pat_len,
                        preview: format_preview_hex(candidate),
                    });
                    if matches.len() >= max_results {
                        return Ok(matches);
                    }
                }
                i += 1;
            }
            // Keep the trailing `pat_len - 1` bytes so matches spanning chunk boundaries are caught.
            let keep = pat_len - 1;
            let drain_len = window.len() - keep;
            window.drain(..drain_len);
            window_base_offset += drain_len as u64;
            checked_up_to = 0;
        }
    }

    Ok(matches)
}

/// Search for a Hex (supporting `??` wildcards) or ASCII byte pattern across a `.bin` or `.hex` file.
pub fn search_bytes(request: &BinSearchRequest) -> AppResult<Vec<BinSearchMatch>> {
    let pattern = parse_search_pattern(&request.mode, &request.query)?;
    let start_offset = request.start_offset.unwrap_or(0);
    let max_results = request.max_results.unwrap_or(DEFAULT_SEARCH_LIMIT);

    if is_ihex_path(&request.path) {
        let image = load_ihex_image(&request.path, request.fill_byte.unwrap_or(0xFF))?;
        if start_offset >= image.bytes.len() as u64 {
            return Ok(Vec::new());
        }
        let slice = &image.bytes[start_offset as usize..];
        search_stream(Cursor::new(slice), &pattern, start_offset, max_results)
    } else {
        let mut file = File::open(&request.path)?;
        let total_size = file.metadata()?.len();
        if start_offset >= total_size {
            return Ok(Vec::new());
        }
        file.seek(SeekFrom::Start(start_offset))?;
        search_stream(file, &pattern, start_offset, max_results)
    }
}

fn extract_strings_from_reader<R: Read>(
    mut reader: R,
    min_len: usize,
    limit: usize,
) -> AppResult<Vec<ExtractedString>> {
    if limit == 0 {
        return Ok(Vec::new());
    }

    let mut results = Vec::new();
    let mut buf = vec![0u8; STREAM_CHUNK_SIZE];
    let mut current: Vec<u8> = Vec::new();
    let mut run_start: u64 = 0;
    let mut offset: u64 = 0;

    let flush = |current: &mut Vec<u8>,
                 run_start: u64,
                 min_len: usize,
                 results: &mut Vec<ExtractedString>| {
        if current.len() >= min_len {
            let value = String::from_utf8_lossy(current).to_string();
            let length = current.len();
            results.push(ExtractedString {
                offset: run_start,
                length,
                value,
            });
        }
        current.clear();
    };

    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        for &b in &buf[..n] {
            if (0x20..=0x7E).contains(&b) {
                if current.is_empty() {
                    run_start = offset;
                }
                current.push(b);
                if current.len() >= MAX_STRING_LEN {
                    flush(&mut current, run_start, min_len, &mut results);
                    if results.len() >= limit {
                        return Ok(results);
                    }
                }
            } else if !current.is_empty() {
                flush(&mut current, run_start, min_len, &mut results);
                if results.len() >= limit {
                    return Ok(results);
                }
            }
            offset += 1;
        }
    }

    if !current.is_empty() && results.len() < limit {
        flush(&mut current, run_start, min_len, &mut results);
    }

    Ok(results)
}

/// Extract printable ASCII strings (`0x20..=0x7E`) in a streaming pass.
pub fn extract_strings(
    path: &str,
    min_len: Option<usize>,
    limit: Option<usize>,
    fill_byte: Option<u8>,
) -> AppResult<Vec<ExtractedString>> {
    let min_len = min_len.unwrap_or(DEFAULT_STRING_MIN_LEN).max(1);
    let limit = limit.unwrap_or(DEFAULT_STRING_LIMIT);

    if is_ihex_path(path) {
        let image = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
        extract_strings_from_reader(Cursor::new(&image.bytes), min_len, limit)
    } else {
        let file = File::open(path)?;
        let reader = BufReader::with_capacity(STREAM_CHUNK_SIZE, file);
        extract_strings_from_reader(reader, min_len, limit)
    }
}

fn read_u16_le(data: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([data[offset], data[offset + 1]])
}

fn read_u32_le(data: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ])
}

fn read_u32_be(data: &[u8], offset: usize) -> u32 {
    u32::from_be_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ])
}

fn is_valid_cortex_m_sp(sp: u32) -> bool {
    if sp & 0x3 != 0 {
        return false;
    }
    (0x2000_0000..=0x201F_FFFF).contains(&sp)
        || (0x1000_0000..=0x100F_FFFF).contains(&sp)
        || (0x3000_0000..=0x30FF_FFFF).contains(&sp)
        || (0x2400_0000..=0x24FF_FFFF).contains(&sp)
}

fn is_valid_cortex_m_code_addr(vec: u32) -> bool {
    if vec == 0 || vec == 0xFFFF_FFFF || (vec & 1) == 0 {
        return false;
    }
    let addr = vec & !1;
    // Exclude peripheral space (0x4000_0000..0x6000_0000) and system space (>= 0xE000_0000).
    (0x0000_0000..0x4000_0000).contains(&addr) || (0x6000_0000..0xA000_0000).contains(&addr)
}

fn detect_cortex_m(data: &[u8]) -> Option<DetectedHeader> {
    if data.len() < 64 {
        return None;
    }
    let sp = read_u32_le(data, 0);
    let reset = read_u32_le(data, 4);
    if !is_valid_cortex_m_sp(sp) || !is_valid_cortex_m_code_addr(reset) {
        return None;
    }

    let nmi = read_u32_le(data, 8);
    let hard_fault = read_u32_le(data, 12);
    let nmi_ok = nmi == 0 || is_valid_cortex_m_code_addr(nmi);
    let hf_ok = hard_fault == 0 || is_valid_cortex_m_code_addr(hard_fault);
    if !nmi_ok || !hf_ok {
        return None;
    }

    let reset_addr = reset & !1;
    let in_common_flash =
        (0x0000_0000..=0x00FF_FFFF).contains(&reset_addr) || (0x0800_0000..=0x08FF_FFFF).contains(&reset_addr);
    let confidence = if in_common_flash && nmi != 0 && hard_fault != 0 {
        "high"
    } else {
        "medium"
    };

    let entries: &[(&str, usize)] = &[
        ("Initial SP", 0),
        ("Reset_Handler", 4),
        ("NMI_Handler", 8),
        ("HardFault_Handler", 12),
        ("MemManage_Handler", 16),
        ("BusFault_Handler", 20),
        ("UsageFault_Handler", 24),
        ("SVCall_Handler", 44),
        ("PendSV_Handler", 56),
        ("SysTick_Handler", 60),
    ];

    let fields = entries
        .iter()
        .map(|&(name, off)| {
            let val = read_u32_le(data, off);
            HeaderField {
                name: name.to_string(),
                value: format!("0x{val:08X}"),
                offset: off as u64,
                length: 4,
            }
        })
        .collect();

    Some(DetectedHeader {
        kind: "cortex_m_vector_table".to_string(),
        title: "ARM Cortex-M Vector Table".to_string(),
        offset: 0,
        confidence: confidence.to_string(),
        fields,
    })
}

fn esp32_spi_mode(mode: u8) -> &'static str {
    match mode {
        0 => "QIO",
        1 => "QOUT",
        2 => "DIO",
        3 => "DOUT",
        4 => "FAST_READ",
        5 => "SLOW_READ",
        _ => "Unknown",
    }
}

fn esp32_spi_freq(low_nibble: u8) -> &'static str {
    match low_nibble {
        0 => "40 MHz",
        1 => "26 MHz",
        2 => "20 MHz",
        0xF => "80 MHz",
        _ => "Unknown",
    }
}

fn esp32_flash_size(high_nibble: u8) -> &'static str {
    match high_nibble {
        0 => "1 MB",
        1 => "2 MB",
        2 => "4 MB",
        3 => "8 MB",
        4 => "16 MB",
        5 => "32 MB",
        6 => "64 MB",
        7 => "128 MB",
        _ => "Unknown",
    }
}

fn esp32_chip_name(chip_id: u16) -> &'static str {
    match chip_id {
        0x0000 => "ESP32",
        0x0002 => "ESP32-S2",
        0x0005 => "ESP32-C3",
        0x0009 => "ESP32-S3",
        0x000C => "ESP32-C2",
        0x000D => "ESP32-C6",
        0x0010 => "ESP32-H2",
        0x0012 => "ESP32-P4",
        _ => "Unknown",
    }
}

fn detect_esp32(data: &[u8]) -> Option<DetectedHeader> {
    if data.len() < 24 {
        return None;
    }
    let magic = data[0];
    let seg_count = data[1];
    if magic != 0xE9 || !(1..=16).contains(&seg_count) {
        return None;
    }

    let spi_mode = data[2];
    let spi_speed_size = data[3];
    let entry_point = read_u32_le(data, 4);
    let wp_pin = data[8];
    let chip_id = read_u16_le(data, 12);
    let hash_appended = data[23];

    let confidence = if spi_mode <= 5 && hash_appended <= 1 {
        "high"
    } else {
        "medium"
    };

    let fields = vec![
        HeaderField {
            name: "Magic".to_string(),
            value: format!("0x{magic:02X}"),
            offset: 0,
            length: 1,
        },
        HeaderField {
            name: "Segment Count".to_string(),
            value: seg_count.to_string(),
            offset: 1,
            length: 1,
        },
        HeaderField {
            name: "SPI Mode".to_string(),
            value: format!("{} ({spi_mode})", esp32_spi_mode(spi_mode)),
            offset: 2,
            length: 1,
        },
        HeaderField {
            name: "SPI Speed / Flash Size".to_string(),
            value: format!(
                "{} / {} (0x{spi_speed_size:02X})",
                esp32_spi_freq(spi_speed_size & 0x0F),
                esp32_flash_size((spi_speed_size >> 4) & 0x0F)
            ),
            offset: 3,
            length: 1,
        },
        HeaderField {
            name: "Entry Point".to_string(),
            value: format!("0x{entry_point:08X}"),
            offset: 4,
            length: 4,
        },
        HeaderField {
            name: "WP Pin".to_string(),
            value: format!("0x{wp_pin:02X}"),
            offset: 8,
            length: 1,
        },
        HeaderField {
            name: "Chip ID".to_string(),
            value: format!("{} (0x{chip_id:04X})", esp32_chip_name(chip_id)),
            offset: 12,
            length: 2,
        },
        HeaderField {
            name: "Hash Appended".to_string(),
            value: if hash_appended == 1 {
                "Yes (1)".to_string()
            } else {
                format!("No ({hash_appended})")
            },
            offset: 23,
            length: 1,
        },
    ];

    Some(DetectedHeader {
        kind: "esp_idf_image".to_string(),
        title: "ESP-IDF / ESP32 Image Header".to_string(),
        offset: 0,
        confidence: confidence.to_string(),
        fields,
    })
}

fn detect_mcuboot(data: &[u8]) -> Option<DetectedHeader> {
    if data.len() < 32 {
        return None;
    }
    let magic = read_u32_le(data, 0);
    if magic != 0x96F3_B83D {
        return None;
    }

    let load_addr = read_u32_le(data, 4);
    let hdr_size = read_u16_le(data, 8);
    let protect_tlv_size = read_u16_le(data, 10);
    let img_size = read_u32_le(data, 12);
    let flags = read_u32_le(data, 16);
    let ver_major = data[20];
    let ver_minor = data[21];
    let ver_rev = read_u16_le(data, 22);
    let ver_build = read_u32_le(data, 24);

    let fields = vec![
        HeaderField {
            name: "Magic".to_string(),
            value: format!("0x{magic:08X}"),
            offset: 0,
            length: 4,
        },
        HeaderField {
            name: "Load Address".to_string(),
            value: format!("0x{load_addr:08X}"),
            offset: 4,
            length: 4,
        },
        HeaderField {
            name: "Header Size".to_string(),
            value: format!("{hdr_size} (0x{hdr_size:04X})"),
            offset: 8,
            length: 2,
        },
        HeaderField {
            name: "Protected TLV Size".to_string(),
            value: protect_tlv_size.to_string(),
            offset: 10,
            length: 2,
        },
        HeaderField {
            name: "Image Size".to_string(),
            value: format!("{img_size} (0x{img_size:08X})"),
            offset: 12,
            length: 4,
        },
        HeaderField {
            name: "Flags".to_string(),
            value: format!("0x{flags:08X}"),
            offset: 16,
            length: 4,
        },
        HeaderField {
            name: "Version".to_string(),
            value: format!("{ver_major}.{ver_minor}.{ver_rev}+{ver_build}"),
            offset: 20,
            length: 8,
        },
    ];

    Some(DetectedHeader {
        kind: "mcuboot_header".to_string(),
        title: "MCUboot Image Header".to_string(),
        offset: 0,
        confidence: "high".to_string(),
        fields,
    })
}

fn detect_common_signatures(data: &[u8]) -> Vec<DetectedHeader> {
    let mut headers = Vec::new();
    if data.len() < 4 {
        return headers;
    }

    // ELF
    if &data[0..4] == b"\x7FELF" {
        let mut fields = vec![HeaderField {
            name: "Magic".to_string(),
            value: "7F 45 4C 46".to_string(),
            offset: 0,
            length: 4,
        }];
        if data.len() >= 6 {
            let class = match data[4] {
                1 => "ELF32",
                2 => "ELF64",
                _ => "Unknown",
            };
            let endian = match data[5] {
                1 => "Little Endian",
                2 => "Big Endian",
                _ => "Unknown",
            };
            fields.push(HeaderField {
                name: "Class".to_string(),
                value: class.to_string(),
                offset: 4,
                length: 1,
            });
            fields.push(HeaderField {
                name: "Endianness".to_string(),
                value: endian.to_string(),
                offset: 5,
                length: 1,
            });
        }
        headers.push(DetectedHeader {
            kind: "elf".to_string(),
            title: "ELF Binary".to_string(),
            offset: 0,
            confidence: "high".to_string(),
            fields,
        });
    }

    // GZIP
    if data[0..3] == [0x1F, 0x8B, 0x08] {
        headers.push(DetectedHeader {
            kind: "gzip".to_string(),
            title: "GZIP Compressed Archive".to_string(),
            offset: 0,
            confidence: "high".to_string(),
            fields: vec![HeaderField {
                name: "Magic".to_string(),
                value: "1F 8B 08".to_string(),
                offset: 0,
                length: 3,
            }],
        });
    }

    // Flattened Device Tree (DTB)
    if data[0..4] == [0xD0, 0x0D, 0xFE, 0xED] {
        let mut fields = vec![HeaderField {
            name: "Magic".to_string(),
            value: "0xD00DFEED".to_string(),
            offset: 0,
            length: 4,
        }];
        if data.len() >= 8 {
            let total_size = read_u32_be(data, 4);
            fields.push(HeaderField {
                name: "Total Size".to_string(),
                value: format!("{total_size} bytes"),
                offset: 4,
                length: 4,
            });
        }
        headers.push(DetectedHeader {
            kind: "dtb".to_string(),
            title: "Flattened Device Tree (DTB)".to_string(),
            offset: 0,
            confidence: "high".to_string(),
            fields,
        });
    }

    // U-Boot uImage
    if data[0..4] == [0x27, 0x05, 0x19, 0x56] {
        let mut fields = vec![HeaderField {
            name: "Magic".to_string(),
            value: "0x27051956".to_string(),
            offset: 0,
            length: 4,
        }];
        if data.len() >= 64 {
            let data_size = read_u32_be(data, 12);
            let load_addr = read_u32_be(data, 16);
            let entry_point = read_u32_be(data, 20);
            let name_bytes = &data[32..64];
            let name_end = name_bytes
                .iter()
                .position(|&b| b == 0)
                .unwrap_or(name_bytes.len());
            let name = String::from_utf8_lossy(&name_bytes[..name_end]).to_string();
            fields.push(HeaderField {
                name: "Data Size".to_string(),
                value: format!("{data_size} bytes"),
                offset: 12,
                length: 4,
            });
            fields.push(HeaderField {
                name: "Load Address".to_string(),
                value: format!("0x{load_addr:08X}"),
                offset: 16,
                length: 4,
            });
            fields.push(HeaderField {
                name: "Entry Point".to_string(),
                value: format!("0x{entry_point:08X}"),
                offset: 20,
                length: 4,
            });
            if !name.is_empty() {
                fields.push(HeaderField {
                    name: "Image Name".to_string(),
                    value: name,
                    offset: 32,
                    length: 32,
                });
            }
        }
        headers.push(DetectedHeader {
            kind: "uboot_uimage".to_string(),
            title: "U-Boot uImage Header".to_string(),
            offset: 0,
            confidence: "high".to_string(),
            fields,
        });
    }

    headers
}

/// Run all firmware/container header detectors over the beginning of an image.
pub fn detect_headers(data: &[u8]) -> Vec<DetectedHeader> {
    let mut headers = Vec::new();
    if let Some(h) = detect_mcuboot(data) {
        headers.push(h);
    }
    if let Some(h) = detect_esp32(data) {
        headers.push(h);
    }
    if let Some(h) = detect_cortex_m(data) {
        headers.push(h);
    }
    headers.extend(detect_common_signatures(data));
    headers
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn read_slice_and_cap() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("sample.bin");
        let data: Vec<u8> = (0..1024).map(|i| (i & 0xFF) as u8).collect();
        fs::write(&path, &data).unwrap();

        let slice = read_slice(path.to_str().unwrap(), 16, 8, None).unwrap();
        assert_eq!(slice.offset, 16);
        assert_eq!(slice.total_size, 1024);
        assert_eq!(slice.bytes, vec![16, 17, 18, 19, 20, 21, 22, 23]);

        let past_end = read_slice(path.to_str().unwrap(), 2048, 16, None).unwrap();
        assert!(past_end.bytes.is_empty());
    }

    #[test]
    fn cross_chunk_search_with_wildcard() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("big.bin");
        let mut data = vec![0x00u8; STREAM_CHUNK_SIZE * 2];
        // Place pattern spanning the 64 KiB chunk boundary: [0xDE, 0xAA, 0xBE, 0xEF].
        let boundary = STREAM_CHUNK_SIZE - 2;
        data[boundary..boundary + 4].copy_from_slice(&[0xDE, 0xAA, 0xBE, 0xEF]);
        // Place a second match with different middle byte.
        data[STREAM_CHUNK_SIZE + 100..STREAM_CHUNK_SIZE + 104]
            .copy_from_slice(&[0xDE, 0x55, 0xBE, 0xEF]);
        fs::write(&path, &data).unwrap();

        let matches = search_bytes(&BinSearchRequest {
            path: path.to_str().unwrap().to_string(),
            mode: BinSearchMode::Hex,
            query: "DE ?? BE EF".to_string(),
            start_offset: None,
            max_results: None,
            fill_byte: None,
        })
        .unwrap();

        assert_eq!(matches.len(), 2);
        assert_eq!(matches[0].offset, boundary as u64);
        assert_eq!(matches[0].length, 4);
        assert_eq!(matches[0].preview, "DE AA BE EF");
        assert_eq!(matches[1].offset, (STREAM_CHUNK_SIZE + 100) as u64);
        assert_eq!(matches[1].preview, "DE 55 BE EF");
    }

    #[test]
    fn extracts_ascii_strings_with_min_len() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("strs.bin");
        let mut data = Vec::new();
        data.extend_from_slice(b"\x00\x01hi\x00HelloWorld\x00\xFFMCUboot-1.2\x00");
        fs::write(&path, &data).unwrap();

        let strings = extract_strings(path.to_str().unwrap(), Some(4), Some(100), None).unwrap();
        assert_eq!(strings.len(), 2);
        assert_eq!(strings[0].value, "HelloWorld");
        assert_eq!(strings[0].offset, 5);
        assert_eq!(strings[1].value, "MCUboot-1.2");
    }

    #[test]
    fn detects_cortex_m_esp32_and_mcuboot_headers() {
        // Cortex-M vector table
        let mut cm = vec![0u8; 64];
        cm[0..4].copy_from_slice(&0x2002_0000u32.to_le_bytes()); // SP
        cm[4..8].copy_from_slice(&0x0800_0189u32.to_le_bytes()); // Reset_Handler
        cm[8..12].copy_from_slice(&0x0800_0201u32.to_le_bytes()); // NMI
        cm[12..16].copy_from_slice(&0x0800_0211u32.to_le_bytes()); // HardFault
        cm[60..64].copy_from_slice(&0x0800_0301u32.to_le_bytes()); // SysTick
        let cm_headers = detect_headers(&cm);
        assert_eq!(cm_headers.len(), 1);
        assert_eq!(cm_headers[0].kind, "cortex_m_vector_table");
        assert_eq!(cm_headers[0].confidence, "high");
        assert_eq!(cm_headers[0].fields.len(), 10);

        // ESP32 image header
        let mut esp = vec![0u8; 24];
        esp[0] = 0xE9;
        esp[1] = 4;
        esp[2] = 2; // DIO
        esp[3] = 0x2F; // 4MB / 80MHz
        esp[4..8].copy_from_slice(&0x4008_1234u32.to_le_bytes());
        esp[8] = 0xEE;
        esp[12..14].copy_from_slice(&0x0009u16.to_le_bytes()); // ESP32-S3
        esp[23] = 1;
        let esp_headers = detect_headers(&esp);
        assert_eq!(esp_headers.len(), 1);
        assert_eq!(esp_headers[0].kind, "esp_idf_image");
        assert!(esp_headers[0]
            .fields
            .iter()
            .any(|f| f.name == "Chip ID" && f.value.contains("ESP32-S3")));

        // MCUboot image header
        let mut mcu = vec![0u8; 32];
        mcu[0..4].copy_from_slice(&0x96F3_B83Du32.to_le_bytes());
        mcu[8..10].copy_from_slice(&0x0200u16.to_le_bytes());
        mcu[12..16].copy_from_slice(&0x0001_0000u32.to_le_bytes());
        mcu[20] = 1;
        mcu[21] = 2;
        mcu[22..24].copy_from_slice(&3u16.to_le_bytes());
        mcu[24..28].copy_from_slice(&42u32.to_le_bytes());
        let mcu_headers = detect_headers(&mcu);
        assert_eq!(mcu_headers.len(), 1);
        assert_eq!(mcu_headers[0].kind, "mcuboot_header");
        assert!(mcu_headers[0]
            .fields
            .iter()
            .any(|f| f.name == "Version" && f.value == "1.2.3+42"));
    }
}
