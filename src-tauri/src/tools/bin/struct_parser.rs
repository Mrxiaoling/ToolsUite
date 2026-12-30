use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

use crate::core::error::AppResult;
use crate::tools::bin::ihex::{is_ihex_path, load_ihex_image};
use crate::tools::bin::types::{
    ParsedStructField, ParsedStructResult, StructEndian, StructFieldDef, StructFieldType,
    StructTemplate,
};

const MAX_FIELD_READ_BYTES: u64 = 1024 * 1024;
const RAW_HEX_PREVIEW_BYTES: usize = 64;

/// Built-in binary header/struct templates bundled with EmbeddedUtils.
pub fn builtin_struct_templates() -> Vec<StructTemplate> {
    let updated = "2026-01-01T00:00:00Z".to_string();
    vec![
        StructTemplate {
            id: "builtin-cortex-m-vector-table".to_string(),
            name: "ARM Cortex-M Vector Table (First 8)".to_string(),
            description: Some(
                "Initial stack pointer and core exception vectors at firmware start.".to_string(),
            ),
            default_endian: StructEndian::Little,
            base_offset: 0,
            fields: vec![
                fixed_u32("initial_sp", "Initial Main Stack Pointer (MSP)"),
                fixed_u32("reset_handler", "Reset Handler (Thumb bit set)"),
                fixed_u32("nmi_handler", "Non-Maskable Interrupt Handler"),
                fixed_u32("hard_fault_handler", "Hard Fault Handler"),
                fixed_u32("mem_manage_handler", "Memory Management Fault Handler"),
                fixed_u32("bus_fault_handler", "Bus Fault Handler"),
                fixed_u32("usage_fault_handler", "Usage Fault Handler"),
                fixed_u32("reserved_7", "Reserved / Checksum slot"),
            ],
            builtin: true,
            updated_at: updated.clone(),
        },
        StructTemplate {
            id: "builtin-mcuboot-header".to_string(),
            name: "MCUboot Image Header (32B)".to_string(),
            description: Some("Standard 32-byte MCUboot firmware image header.".to_string()),
            default_endian: StructEndian::Little,
            base_offset: 0,
            fields: vec![
                StructFieldDef {
                    name: "ih_magic".to_string(),
                    field_type: StructFieldType::U32,
                    offset: Some(0),
                    length: Some(4),
                    length_ref: None,
                    endian: Some(StructEndian::Little),
                    expected_magic: Some("0x96F3B83D".to_string()),
                    description: Some("MCUboot image magic (0x96F3B83D)".to_string()),
                    bit_labels: None,
                },
                fixed_u32("ih_load_addr", "RAM load address (0 if XIP)"),
                fixed_u16("ih_hdr_size", "Total image header size in bytes"),
                fixed_u16("ih_protect_tlv_size", "Size of protected TLV area"),
                fixed_u32("ih_img_size", "Payload image size (excluding header/TLVs)"),
                StructFieldDef {
                    name: "ih_flags".to_string(),
                    field_type: StructFieldType::Bitfield,
                    offset: Some(16),
                    length: Some(4),
                    length_ref: None,
                    endian: Some(StructEndian::Little),
                    expected_magic: None,
                    description: Some("MCUboot image flags".to_string()),
                    bit_labels: Some(vec![
                        "PIC".to_string(),
                        "ENCRYPTED_AES128".to_string(),
                        "ENCRYPTED_AES256".to_string(),
                        "NON_BOOTABLE".to_string(),
                        "RAM_LOAD".to_string(),
                        "ROM_FIXED".to_string(),
                    ]),
                },
                fixed_u8("iv_major", "Version major"),
                fixed_u8("iv_minor", "Version minor"),
                fixed_u16("iv_revision", "Version revision"),
                fixed_u32("iv_build_num", "Version build number"),
                fixed_u32("pad1", "Reserved padding"),
            ],
            builtin: true,
            updated_at: updated.clone(),
        },
        StructTemplate {
            id: "builtin-generic-ota-header".to_string(),
            name: "Generic OTA Header".to_string(),
            description: Some(
                "Common OTA header layout: Magic + Version + Payload Length + CRC32.".to_string(),
            ),
            default_endian: StructEndian::Little,
            base_offset: 0,
            fields: vec![
                StructFieldDef {
                    name: "magic".to_string(),
                    field_type: StructFieldType::Bytes,
                    offset: Some(0),
                    length: Some(4),
                    length_ref: None,
                    endian: None,
                    expected_magic: Some("4F 54 41 31".to_string()),
                    description: Some("ASCII magic 'OTA1'".to_string()),
                    bit_labels: None,
                },
                fixed_u8("version_major", "Firmware major version"),
                fixed_u8("version_minor", "Firmware minor version"),
                fixed_u16("version_patch", "Firmware patch version"),
                fixed_u32("payload_length", "OTA payload size in bytes"),
                fixed_u32("payload_crc32", "IEEE CRC-32 of payload"),
            ],
            builtin: true,
            updated_at: updated,
        },
    ]
}

fn fixed_u8(name: &str, desc: &str) -> StructFieldDef {
    StructFieldDef {
        name: name.to_string(),
        field_type: StructFieldType::U8,
        offset: None,
        length: Some(1),
        length_ref: None,
        endian: None,
        expected_magic: None,
        description: Some(desc.to_string()),
        bit_labels: None,
    }
}

fn fixed_u16(name: &str, desc: &str) -> StructFieldDef {
    StructFieldDef {
        name: name.to_string(),
        field_type: StructFieldType::U16,
        offset: None,
        length: Some(2),
        length_ref: None,
        endian: None,
        expected_magic: None,
        description: Some(desc.to_string()),
        bit_labels: None,
    }
}

fn fixed_u32(name: &str, desc: &str) -> StructFieldDef {
    StructFieldDef {
        name: name.to_string(),
        field_type: StructFieldType::U32,
        offset: None,
        length: Some(4),
        length_ref: None,
        endian: None,
        expected_magic: None,
        description: Some(desc.to_string()),
        bit_labels: None,
    }
}

fn default_field_length(field_type: &StructFieldType) -> Option<u64> {
    match field_type {
        StructFieldType::U8 | StructFieldType::I8 => Some(1),
        StructFieldType::U16 | StructFieldType::I16 => Some(2),
        StructFieldType::U32
        | StructFieldType::I32
        | StructFieldType::F32
        | StructFieldType::Ipv4
        | StructFieldType::Bitfield => Some(4),
        StructFieldType::U64 | StructFieldType::I64 | StructFieldType::F64 => Some(8),
        StructFieldType::Mac => Some(6),
        StructFieldType::Bytes | StructFieldType::Ascii | StructFieldType::Utf8 => None,
    }
}

fn format_raw_hex(bytes: &[u8]) -> String {
    let preview = bytes.len().min(RAW_HEX_PREVIEW_BYTES);
    let mut parts: Vec<String> = bytes[..preview]
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect();
    if bytes.len() > preview {
        parts.push("...".to_string());
    }
    parts.join(" ")
}

fn normalize_hex_str(s: &str) -> String {
    s.trim()
        .strip_prefix("0x")
        .or_else(|| s.trim().strip_prefix("0X"))
        .unwrap_or(s.trim())
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != ':')
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

fn read_unsigned(bytes: &[u8], endian: &StructEndian) -> Option<u64> {
    match (bytes.len(), endian) {
        (1, _) => Some(bytes[0] as u64),
        (2, StructEndian::Little) => Some(u16::from_le_bytes([bytes[0], bytes[1]]) as u64),
        (2, StructEndian::Big) => Some(u16::from_be_bytes([bytes[0], bytes[1]]) as u64),
        (4, StructEndian::Little) => Some(u32::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as u64),
        (4, StructEndian::Big) => Some(u32::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as u64),
        (8, StructEndian::Little) => Some(u64::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        (8, StructEndian::Big) => Some(u64::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        _ => None,
    }
}

fn read_signed(bytes: &[u8], endian: &StructEndian) -> Option<i64> {
    match (bytes.len(), endian) {
        (1, _) => Some((bytes[0] as i8) as i64),
        (2, StructEndian::Little) => Some(i16::from_le_bytes([bytes[0], bytes[1]]) as i64),
        (2, StructEndian::Big) => Some(i16::from_be_bytes([bytes[0], bytes[1]]) as i64),
        (4, StructEndian::Little) => Some(i32::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as i64),
        (4, StructEndian::Big) => Some(i32::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as i64),
        (8, StructEndian::Little) => Some(i64::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        (8, StructEndian::Big) => Some(i64::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        _ => None,
    }
}

enum ByteSource {
    Memory(Vec<u8>),
    File { file: File, size: u64 },
}

impl ByteSource {
    fn open(path: &str, fill_byte: Option<u8>) -> AppResult<Self> {
        if is_ihex_path(path) {
            let image = load_ihex_image(path, fill_byte.unwrap_or(0xFF))?;
            Ok(Self::Memory(image.bytes))
        } else {
            let file = File::open(path)?;
            let size = file.metadata()?.len();
            Ok(Self::File { file, size })
        }
    }

    fn size(&self) -> u64 {
        match self {
            Self::Memory(b) => b.len() as u64,
            Self::File { size, .. } => *size,
        }
    }

    fn read_at(&mut self, offset: u64, length: usize) -> AppResult<Vec<u8>> {
        match self {
            Self::Memory(b) => {
                let start = offset as usize;
                let end = start + length;
                Ok(b[start..end].to_vec())
            }
            Self::File { file, .. } => {
                let mut buf = vec![0u8; length];
                file.seek(SeekFrom::Start(offset))?;
                file.read_exact(&mut buf)?;
                Ok(buf)
            }
        }
    }
}

/// Parse a binary or Intel HEX file according to a `StructTemplate`.
pub fn parse_struct(
    path: &str,
    template: &StructTemplate,
    override_offset: Option<u64>,
    fill_byte: Option<u8>,
) -> AppResult<ParsedStructResult> {
    let mut source = ByteSource::open(path, fill_byte)?;
    let file_size = source.size();
    let base_offset = override_offset.unwrap_or(template.base_offset);

    let mut cursor: u64 = 0;
    let mut parsed_ints: HashMap<String, u64> = HashMap::new();
    let mut fields = Vec::with_capacity(template.fields.len());

    for def in &template.fields {
        let rel_offset = def.offset.unwrap_or(cursor);
        let abs_offset = match base_offset.checked_add(rel_offset) {
            Some(off) => off,
            None => {
                fields.push(ParsedStructField {
                    name: def.name.clone(),
                    field_type: def.field_type.clone(),
                    offset: u64::MAX,
                    length: 0,
                    raw_hex: String::new(),
                    value: String::new(),
                    description: def.description.clone(),
                    magic_matched: None,
                    bit_details: None,
                    error: Some("Offset overflow".to_string()),
                });
                continue;
            }
        };

        let length = if let Some(ref_name) = &def.length_ref {
            match parsed_ints.get(ref_name) {
                Some(&v) => v,
                None => {
                    fields.push(ParsedStructField {
                        name: def.name.clone(),
                        field_type: def.field_type.clone(),
                        offset: abs_offset,
                        length: 0,
                        raw_hex: String::new(),
                        value: String::new(),
                        description: def.description.clone(),
                        magic_matched: None,
                        bit_details: None,
                        error: Some(format!(
                            "length_ref '{ref_name}' did not match an earlier integer field"
                        )),
                    });
                    continue;
                }
            }
        } else if let Some(len) = def.length {
            len
        } else if let Some(len) = default_field_length(&def.field_type) {
            len
        } else {
            fields.push(ParsedStructField {
                name: def.name.clone(),
                field_type: def.field_type.clone(),
                offset: abs_offset,
                length: 0,
                raw_hex: String::new(),
                value: String::new(),
                description: def.description.clone(),
                magic_matched: None,
                bit_details: None,
                error: Some("Variable-length field requires 'length' or 'length_ref'".to_string()),
            });
            continue;
        };

        if length > MAX_FIELD_READ_BYTES {
            fields.push(ParsedStructField {
                name: def.name.clone(),
                field_type: def.field_type.clone(),
                offset: abs_offset,
                length,
                raw_hex: String::new(),
                value: String::new(),
                description: def.description.clone(),
                magic_matched: None,
                bit_details: None,
                error: Some(format!(
                    "Field length ({length} bytes) exceeds 1 MiB safety limit"
                )),
            });
            continue;
        }

        let end_offset = match abs_offset.checked_add(length) {
            Some(end) if end <= file_size => end,
            _ => {
                fields.push(ParsedStructField {
                    name: def.name.clone(),
                    field_type: def.field_type.clone(),
                    offset: abs_offset,
                    length,
                    raw_hex: String::new(),
                    value: String::new(),
                    description: def.description.clone(),
                    magic_matched: None,
                    bit_details: None,
                    error: Some(format!(
                        "Out of bounds: need {length} bytes at offset 0x{abs_offset:X}, file size is {file_size} bytes"
                    )),
                });
                continue;
            }
        };

        let _ = end_offset;
        let bytes = source.read_at(abs_offset, length as usize)?;
        let raw_hex = format_raw_hex(&bytes);
        let endian = def.endian.clone().unwrap_or_else(|| template.default_endian.clone());

        let mut int_val: Option<u64> = None;
        let mut bit_details: Option<Vec<String>> = None;
        let mut field_error: Option<String> = None;

        let value = match def.field_type {
            StructFieldType::U8
            | StructFieldType::U16
            | StructFieldType::U32
            | StructFieldType::U64 => match read_unsigned(&bytes, &endian) {
                Some(v) => {
                    int_val = Some(v);
                    parsed_ints.insert(def.name.clone(), v);
                    let hex_w = bytes.len() * 2;
                    format!("{v} (0x{v:0hex_w$X})")
                }
                None => {
                    field_error = Some(format!(
                        "Expected 1/2/4/8 bytes for unsigned integer, got {}",
                        bytes.len()
                    ));
                    String::new()
                }
            },
            StructFieldType::I8
            | StructFieldType::I16
            | StructFieldType::I32
            | StructFieldType::I64 => match read_signed(&bytes, &endian) {
                Some(v) => v.to_string(),
                None => {
                    field_error = Some(format!(
                        "Expected 1/2/4/8 bytes for signed integer, got {}",
                        bytes.len()
                    ));
                    String::new()
                }
            },
            StructFieldType::F32 => {
                if bytes.len() == 4 {
                    let v = match endian {
                        StructEndian::Little => {
                            f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
                        }
                        StructEndian::Big => {
                            f32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
                        }
                    };
                    format!("{v}")
                } else {
                    field_error = Some(format!("Expected 4 bytes for f32, got {}", bytes.len()));
                    String::new()
                }
            }
            StructFieldType::F64 => {
                if bytes.len() == 8 {
                    let v = match endian {
                        StructEndian::Little => f64::from_le_bytes([
                            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6],
                            bytes[7],
                        ]),
                        StructEndian::Big => f64::from_be_bytes([
                            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6],
                            bytes[7],
                        ]),
                    };
                    format!("{v}")
                } else {
                    field_error = Some(format!("Expected 8 bytes for f64, got {}", bytes.len()));
                    String::new()
                }
            }
            StructFieldType::Bytes => raw_hex.clone(),
            StructFieldType::Ascii => bytes
                .iter()
                .map(|&b| {
                    if (0x20..=0x7E).contains(&b) {
                        b as char
                    } else {
                        '.'
                    }
                })
                .collect(),
            StructFieldType::Utf8 => {
                let end = bytes.iter().position(|&b| b == 0).unwrap_or(bytes.len());
                String::from_utf8_lossy(&bytes[..end]).to_string()
            }
            StructFieldType::Ipv4 => {
                if bytes.len() == 4 {
                    format!("{}.{}.{}.{}", bytes[0], bytes[1], bytes[2], bytes[3])
                } else {
                    field_error = Some(format!("Expected 4 bytes for IPv4, got {}", bytes.len()));
                    String::new()
                }
            }
            StructFieldType::Mac => {
                if bytes.len() == 6 {
                    format!(
                        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
                        bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5]
                    )
                } else {
                    field_error = Some(format!("Expected 6 bytes for MAC, got {}", bytes.len()));
                    String::new()
                }
            }
            StructFieldType::Bitfield => match read_unsigned(&bytes, &endian) {
                Some(v) => {
                    int_val = Some(v);
                    parsed_ints.insert(def.name.clone(), v);
                    let bit_count = bytes.len() * 8;
                    let mut details = Vec::new();
                    for bit in 0..bit_count {
                        let is_set = (v >> bit) & 1 != 0;
                        let label = def
                            .bit_labels
                            .as_ref()
                            .and_then(|labels| labels.get(bit))
                            .filter(|s| !s.is_empty());
                        if let Some(lbl) = label {
                            details.push(format!("bit {bit} ({lbl}) = {}", u8::from(is_set)));
                        } else if is_set || def.bit_labels.is_none() {
                            details.push(format!("bit {bit} = {}", u8::from(is_set)));
                        }
                    }
                    bit_details = Some(details);
                    let hex_w = bytes.len() * 2;
                    format!("0x{v:0hex_w$X} (0b{v:0bit_count$b})")
                }
                None => {
                    field_error = Some(format!(
                        "Expected 1/2/4/8 bytes for bitfield, got {}",
                        bytes.len()
                    ));
                    String::new()
                }
            },
        };

        let magic_matched = def.expected_magic.as_ref().map(|expected| {
            let exp_norm = normalize_hex_str(expected);
            let raw_norm = normalize_hex_str(&bytes.iter().map(|b| format!("{b:02X}")).collect::<String>());
            if raw_norm == exp_norm {
                return true;
            }
            if let Some(v) = int_val {
                let hex_w = bytes.len() * 2;
                let int_norm = format!("{v:0hex_w$X}");
                if int_norm == exp_norm {
                    return true;
                }
            }
            false
        });

        fields.push(ParsedStructField {
            name: def.name.clone(),
            field_type: def.field_type.clone(),
            offset: abs_offset,
            length,
            raw_hex,
            value,
            description: def.description.clone(),
            magic_matched,
            bit_details,
            error: field_error,
        });

        cursor = rel_offset.saturating_add(length);
    }

    Ok(ParsedStructResult {
        template_id: template.id.clone(),
        template_name: template.name.clone(),
        base_offset,
        file_size,
        fields,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    #[test]
    fn builtin_templates_are_marked_builtin() {
        let templates = builtin_struct_templates();
        assert_eq!(templates.len(), 3);
        assert!(templates.iter().all(|t| t.builtin));
    }

    #[test]
    fn parses_le_be_length_ref_magic_and_bitfield() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&0x96F3_B83Du32.to_le_bytes()); // magic LE
        buf.extend_from_slice(&0x1234u16.to_be_bytes()); // count BE
        buf.push(0x05); // flags: bit 0 and bit 2 set
        buf.push(0x05); // payload_len = 5
        buf.extend_from_slice(b"HELLO"); // payload (length_ref)

        let dir = TempDir::new().unwrap();
        let path = dir.path().join("pkt.bin");
        fs::write(&path, &buf).unwrap();

        let template = StructTemplate {
            id: "test".to_string(),
            name: "Test Packet".to_string(),
            description: None,
            default_endian: StructEndian::Little,
            base_offset: 0,
            builtin: false,
            updated_at: String::new(),
            fields: vec![
                StructFieldDef {
                    name: "magic".to_string(),
                    field_type: StructFieldType::U32,
                    offset: None,
                    length: Some(4),
                    length_ref: None,
                    endian: Some(StructEndian::Little),
                    expected_magic: Some("0x96F3B83D".to_string()),
                    description: None,
                    bit_labels: None,
                },
                StructFieldDef {
                    name: "port".to_string(),
                    field_type: StructFieldType::U16,
                    offset: None,
                    length: Some(2),
                    length_ref: None,
                    endian: Some(StructEndian::Big),
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
                StructFieldDef {
                    name: "flags".to_string(),
                    field_type: StructFieldType::Bitfield,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: Some(vec!["EN".to_string(), "ACK".to_string(), "CRC".to_string()]),
                },
                StructFieldDef {
                    name: "payload_len".to_string(),
                    field_type: StructFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
                StructFieldDef {
                    name: "payload".to_string(),
                    field_type: StructFieldType::Ascii,
                    offset: None,
                    length: None,
                    length_ref: Some("payload_len".to_string()),
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
            ],
        };

        let result = parse_struct(path.to_str().unwrap(), &template, None, None).unwrap();
        assert_eq!(result.fields.len(), 5);
        assert_eq!(result.fields[0].magic_matched, Some(true));
        assert!(result.fields[1].value.starts_with("4660")); // 0x1234
        let bits = result.fields[2].bit_details.as_ref().unwrap();
        assert!(bits.contains(&"bit 0 (EN) = 1".to_string()));
        assert!(bits.contains(&"bit 1 (ACK) = 0".to_string()));
        assert!(bits.contains(&"bit 2 (CRC) = 1".to_string()));
        assert_eq!(result.fields[4].value, "HELLO");
        assert_eq!(result.fields[4].length, 5);
        assert!(result.fields.iter().all(|f| f.error.is_none()));
    }

    #[test]
    fn reports_out_of_bounds_without_panicking() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("tiny.bin");
        fs::write(&path, [0x01, 0x02]).unwrap();

        let template = builtin_struct_templates().remove(0);
        let result = parse_struct(path.to_str().unwrap(), &template, Some(0), None).unwrap();
        assert!(result.fields.iter().all(|f| f.error.is_some()));
        assert!(result.fields[0].error.as_deref().unwrap().contains("Out of bounds"));
    }
}
