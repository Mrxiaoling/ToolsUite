use std::collections::HashMap;

use crate::tools::serial::types::{
    DecodedFrameField, FrameChecksumMode, FrameEndian, FrameParserConfig, FrameProtocolMode,
    SerialFrameFieldDef, SerialFrameFieldType, SerialFrameTemplate,
};

const RAW_HEX_PREVIEW_BYTES: usize = 64;
const MAX_FIELD_LEN_BYTES: u64 = 262_144;

/// Standard Modbus RTU CRC-16 (poly 0xA001, init 0xFFFF, LSB-first).
pub fn crc16_modbus(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &byte in data {
        crc ^= byte as u16;
        for _ in 0..8 {
            if crc & 0x0001 != 0 {
                crc = (crc >> 1) ^ 0xA001;
            } else {
                crc >>= 1;
            }
        }
    }
    crc
}

/// CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, MSB-first).
pub fn crc16_ccitt_false(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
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

/// 8-bit wrapping additive checksum.
pub fn checksum8(data: &[u8]) -> u8 {
    data.iter().fold(0u8, |acc, &b| acc.wrapping_add(b))
}

/// 8-bit XOR checksum.
pub fn xor8(data: &[u8]) -> u8 {
    data.iter().fold(0u8, |acc, &b| acc ^ b)
}

/// IEEE 802.3 CRC-32 (reusing `crc32fast`).
pub fn crc32(data: &[u8]) -> u32 {
    crc32fast::hash(data)
}

/// Verifies a trailing checksum according to `mode`.
/// Returns `(checksum_valid, human_readable_detail)`.
pub fn verify_checksum(bytes: &[u8], mode: FrameChecksumMode) -> (Option<bool>, Option<String>) {
    verify_checksum_with_skip(bytes, mode, 0)
}

/// Verifies a trailing checksum while skipping `skip_bytes` leading header bytes.
/// Returns `(checksum_valid, human_readable_detail)`.
pub fn verify_checksum_with_skip(
    bytes: &[u8],
    mode: FrameChecksumMode,
    skip_bytes: usize,
) -> (Option<bool>, Option<String>) {
    let (label, trailer_len) = match mode {
        FrameChecksumMode::None => return (None, None),
        FrameChecksumMode::Crc16ModbusLe => ("CRC16-Modbus LE", 2usize),
        FrameChecksumMode::Crc16ModbusBe => ("CRC16-Modbus BE", 2usize),
        FrameChecksumMode::Crc16CcittBe => ("CRC16-CCITT BE", 2usize),
        FrameChecksumMode::Crc32Le => ("CRC32 LE", 4usize),
        FrameChecksumMode::Crc32Be => ("CRC32 BE", 4usize),
        FrameChecksumMode::Checksum8 => ("Checksum8", 1usize),
        FrameChecksumMode::Xor8 => ("XOR8", 1usize),
    };

    let min_required = match skip_bytes.checked_add(trailer_len) {
        Some(v) => v,
        None => {
            return (
                Some(false),
                Some(format!(
                    "Frame too short ({}B) for {label} (skip {skip_bytes}B)",
                    bytes.len()
                )),
            );
        }
    };

    if bytes.len() <= min_required {
        return (
            Some(false),
            Some(format!(
                "Frame too short ({}B) for {label} (skip {skip_bytes}B, need > {min_required}B)",
                bytes.len()
            )),
        );
    }

    let payload_end = bytes.len() - trailer_len;
    let payload = &bytes[skip_bytes..payload_end];
    let tail = &bytes[payload_end..];

    match mode {
        FrameChecksumMode::None => (None, None),
        FrameChecksumMode::Crc16ModbusLe => {
            let got = u16::from_le_bytes([tail[0], tail[1]]);
            let expected = crc16_modbus(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:04X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:04X}, expected 0x{expected:04X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Crc16ModbusBe => {
            let got = u16::from_be_bytes([tail[0], tail[1]]);
            let expected = crc16_modbus(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:04X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:04X}, expected 0x{expected:04X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Crc16CcittBe => {
            let got = u16::from_be_bytes([tail[0], tail[1]]);
            let expected = crc16_ccitt_false(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:04X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:04X}, expected 0x{expected:04X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Crc32Le => {
            let got = u32::from_le_bytes([tail[0], tail[1], tail[2], tail[3]]);
            let expected = crc32(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:08X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:08X}, expected 0x{expected:08X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Crc32Be => {
            let got = u32::from_be_bytes([tail[0], tail[1], tail[2], tail[3]]);
            let expected = crc32(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:08X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:08X}, expected 0x{expected:08X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Checksum8 => {
            let got = tail[0];
            let expected = checksum8(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:02X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:02X}, expected 0x{expected:02X}"
                    )),
                )
            }
        }
        FrameChecksumMode::Xor8 => {
            let got = tail[0];
            let expected = xor8(payload);
            if got == expected {
                (Some(true), Some(format!("{label} OK (0x{got:02X})")))
            } else {
                (
                    Some(false),
                    Some(format!(
                        "{label} mismatch: got 0x{got:02X}, expected 0x{expected:02X}"
                    )),
                )
            }
        }
    }
}

/// Built-in serial frame templates bundled with EmbeddedUtils.
pub fn builtin_frame_templates() -> Vec<SerialFrameTemplate> {
    let updated = "2026-01-01T00:00:00Z".to_string();
    vec![
        SerialFrameTemplate {
            id: "builtin-generic-aa55-sensor".to_string(),
            name: "Generic AA55 Sensor Frame".to_string(),
            description: Some(
                "Header AA55 + message type + payload length + variable payload + trailing sum8 checksum."
                    .to_string(),
            ),
            default_endian: FrameEndian::Little,
            base_offset: 0,
            fields: vec![
                SerialFrameFieldDef {
                    name: "header".to_string(),
                    field_type: SerialFrameFieldType::Bytes,
                    offset: Some(0),
                    length: Some(2),
                    length_ref: None,
                    endian: None,
                    expected_magic: Some("AA 55".to_string()),
                    description: Some("Sync header magic (AA 55)".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "msg_type".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: Some("Frame message type".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "payload_len".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: Some("Payload length in bytes".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "payload".to_string(),
                    field_type: SerialFrameFieldType::Bytes,
                    offset: None,
                    length: None,
                    length_ref: Some("payload_len".to_string()),
                    endian: None,
                    expected_magic: None,
                    description: Some("Sensor payload bytes".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "checksum".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: Some("Trailing 8-bit checksum".to_string()),
                    bit_labels: None,
                },
            ],
            builtin: true,
            updated_at: updated.clone(),
        },
        SerialFrameTemplate {
            id: "builtin-modbus-rtu-fc03-req".to_string(),
            name: "Modbus RTU FC03 Request".to_string(),
            description: Some(
                "8-byte Modbus RTU Read Holding Registers request (FC03) with CRC16-Modbus LE."
                    .to_string(),
            ),
            default_endian: FrameEndian::Big,
            base_offset: 0,
            fields: vec![
                SerialFrameFieldDef {
                    name: "slave_addr".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: Some(0),
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: Some("Modbus slave address".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "function_code".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: Some("0x03".to_string()),
                    description: Some("Function code 0x03 (Read Holding Registers)".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "start_addr".to_string(),
                    field_type: SerialFrameFieldType::U16,
                    offset: None,
                    length: Some(2),
                    length_ref: None,
                    endian: Some(FrameEndian::Big),
                    expected_magic: None,
                    description: Some("Starting register address".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "quantity".to_string(),
                    field_type: SerialFrameFieldType::U16,
                    offset: None,
                    length: Some(2),
                    length_ref: None,
                    endian: Some(FrameEndian::Big),
                    expected_magic: None,
                    description: Some("Number of registers to read".to_string()),
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "crc16".to_string(),
                    field_type: SerialFrameFieldType::U16,
                    offset: None,
                    length: Some(2),
                    length_ref: None,
                    endian: Some(FrameEndian::Little),
                    expected_magic: None,
                    description: Some("CRC16-Modbus (little-endian)".to_string()),
                    bit_labels: None,
                },
            ],
            builtin: true,
            updated_at: updated,
        },
    ]
}

/// Converts raw bytes into a safe, single-line-friendly display string.
/// Valid UTF-8 is preserved (with non-printable control chars other than `\t`/`\n`/`\r`
/// mapped to `.`); invalid UTF-8 falls back to lossy printable ASCII.
pub fn bytes_to_display_text(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }
    if let Ok(s) = std::str::from_utf8(bytes) {
        let mut out = String::with_capacity(s.len());
        for ch in s.chars() {
            if matches!(ch, '\t' | '\n' | '\r') || !ch.is_control() {
                out.push(ch);
            } else {
                out.push('.');
            }
        }
        return out;
    }

    bytes
        .iter()
        .map(|&b| {
            if (0x20..=0x7E).contains(&b) || matches!(b, b'\t' | b'\n' | b'\r') {
                b as char
            } else {
                '.'
            }
        })
        .collect()
}

/// Decodes a single frame using `config`.
/// Returns `(checksum_valid, checksum_detail, protocol_summary, decoded_fields)`.
pub fn decode_frame(
    bytes: &[u8],
    config: &FrameParserConfig,
) -> (
    Option<bool>,
    Option<String>,
    Option<String>,
    Option<Vec<DecodedFrameField>>,
) {
    match config.protocol_mode {
        FrameProtocolMode::None => {
            let (valid, detail) = verify_checksum_with_skip(
                bytes,
                config.checksum_mode,
                config.checksum_skip_bytes,
            );
            (valid, detail, None, None)
        }
        FrameProtocolMode::ModbusRtu => decode_modbus_rtu(bytes),
        FrameProtocolMode::CustomTemplate => {
            let (valid, detail) = verify_checksum_with_skip(
                bytes,
                config.checksum_mode,
                config.checksum_skip_bytes,
            );
            if let Some(template) = &config.template {
                let fields = decode_custom_template(bytes, template);
                let errors = fields.iter().filter(|f| f.error.is_some()).count();
                let total = fields.len();
                let summary = if errors == 0 {
                    format!("{} · {}/{} fields", template.name, total, total)
                } else {
                    format!(
                        "{} · {}/{} fields ({} err)",
                        template.name,
                        total - errors,
                        total,
                        errors
                    )
                };
                (valid, detail, Some(summary), Some(fields))
            } else {
                (
                    valid,
                    detail,
                    Some("Custom template not selected".to_string()),
                    None,
                )
            }
        }
    }
}

fn format_raw_hex(bytes: &[u8]) -> String {
    let preview = bytes.len().min(RAW_HEX_PREVIEW_BYTES);
    let mut parts: Vec<String> = bytes[..preview].iter().map(|b| format!("{b:02X}")).collect();
    if bytes.len() > preview {
        parts.push("...".to_string());
    }
    parts.join(" ")
}

fn normalize_hex_str(s: &str) -> String {
    let trimmed = s.trim();
    trimmed
        .strip_prefix("0x")
        .or_else(|| trimmed.strip_prefix("0X"))
        .unwrap_or(trimmed)
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '_' && *c != ':' && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

pub(crate) fn modbus_fc_name(fc: u8) -> &'static str {
    match fc {
        0x01 => "Read Coils",
        0x02 => "Read Discrete Inputs",
        0x03 => "Read Holding Regs",
        0x04 => "Read Input Regs",
        0x05 => "Write Single Coil",
        0x06 => "Write Single Reg",
        0x0F => "Write Multiple Coils",
        0x10 => "Write Multiple Regs",
        _ => "Unknown FC",
    }
}

pub(crate) fn modbus_exception_name(code: u8) -> &'static str {
    match code {
        0x01 => "Illegal Function",
        0x02 => "Illegal Data Address",
        0x03 => "Illegal Data Value",
        0x04 => "Server Device Failure",
        0x05 => "Acknowledge",
        0x06 => "Server Device Busy",
        0x08 => "Memory Parity Error",
        0x0A => "Gateway Path Unavailable",
        0x0B => "Gateway Target No Response",
        _ => "Unknown Exception",
    }
}

fn decode_modbus_rtu(
    bytes: &[u8],
) -> (
    Option<bool>,
    Option<String>,
    Option<String>,
    Option<Vec<DecodedFrameField>>,
) {
    if bytes.len() < 4 {
        return (
            Some(false),
            Some(format!(
                "Modbus RTU frame too short ({}B, min 4B)",
                bytes.len()
            )),
            Some(format!("Modbus RTU invalid ({}B)", bytes.len())),
            Some(vec![DecodedFrameField {
                name: "frame".to_string(),
                field_type: "bytes".to_string(),
                offset: 0,
                length: bytes.len() as u64,
                raw_hex: format_raw_hex(bytes),
                value: format_raw_hex(bytes),
                description: Some("Expected at least 4 bytes (addr + fc + crc16)".to_string()),
                magic_matched: None,
                bit_details: None,
                error: Some("Frame shorter than Modbus RTU minimum (4B)".to_string()),
            }]),
        );
    }

    let (crc_valid, crc_detail) = verify_checksum(bytes, FrameChecksumMode::Crc16ModbusLe);
    let slave = bytes[0];
    let fc = bytes[1];
    let pdu_end = bytes.len() - 2;
    let crc_bytes = &bytes[pdu_end..];
    let crc_val = u16::from_le_bytes([crc_bytes[0], crc_bytes[1]]);

    let mut fields = Vec::new();
    fields.push(DecodedFrameField {
        name: "slave_addr".to_string(),
        field_type: "u8".to_string(),
        offset: 0,
        length: 1,
        raw_hex: format!("{slave:02X}"),
        value: format!("{slave} (0x{slave:02X})"),
        description: Some("Slave address".to_string()),
        magic_matched: None,
        bit_details: None,
        error: None,
    });

    let summary = if fc & 0x80 != 0 {
        let base_fc = fc & 0x7F;
        let exc_code = bytes[2];
        let exc_name = modbus_exception_name(exc_code);
        fields.push(DecodedFrameField {
            name: "function_code".to_string(),
            field_type: "u8".to_string(),
            offset: 1,
            length: 1,
            raw_hex: format!("{fc:02X}"),
            value: format!("0x{fc:02X} (Exception for FC 0x{base_fc:02X})"),
            description: Some(modbus_fc_name(base_fc).to_string()),
            magic_matched: None,
            bit_details: None,
            error: None,
        });
        fields.push(DecodedFrameField {
            name: "exception_code".to_string(),
            field_type: "u8".to_string(),
            offset: 2,
            length: 1,
            raw_hex: format!("{exc_code:02X}"),
            value: format!("0x{exc_code:02X} ({exc_name})"),
            description: Some("Modbus exception code".to_string()),
            magic_matched: None,
            bit_details: None,
            error: None,
        });
        format!(
            "Slave {slave:02X} · FC{base_fc:02X} Exception 0x{exc_code:02X} ({exc_name})"
        )
    } else {
        let fc_name = modbus_fc_name(fc);
        fields.push(DecodedFrameField {
            name: "function_code".to_string(),
            field_type: "u8".to_string(),
            offset: 1,
            length: 1,
            raw_hex: format!("{fc:02X}"),
            value: format!("0x{fc:02X} ({fc_name})"),
            description: Some("Function code".to_string()),
            magic_matched: None,
            bit_details: None,
            error: None,
        });

        match fc {
            0x01 | 0x02 | 0x03 | 0x04 => {
                if bytes.len() == 8 {
                    let start_addr = u16::from_be_bytes([bytes[2], bytes[3]]);
                    let quantity = u16::from_be_bytes([bytes[4], bytes[5]]);
                    fields.push(DecodedFrameField {
                        name: "start_addr".to_string(),
                        field_type: "u16".to_string(),
                        offset: 2,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[2], bytes[3]),
                        value: format!("{start_addr} (0x{start_addr:04X})"),
                        description: Some("Starting address".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    fields.push(DecodedFrameField {
                        name: "quantity".to_string(),
                        field_type: "u16".to_string(),
                        offset: 4,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[4], bytes[5]),
                        value: format!("{quantity}"),
                        description: Some("Quantity to read".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    format!(
                        "Slave {slave:02X} · FC{fc:02X} {fc_name} · Addr 0x{start_addr:04X} · Qty {quantity}"
                    )
                } else if bytes.len() >= 5 && bytes.len() == (bytes[2] as usize) + 5 {
                    let byte_count = bytes[2] as usize;
                    let data = &bytes[3..3 + byte_count];
                    fields.push(DecodedFrameField {
                        name: "byte_count".to_string(),
                        field_type: "u8".to_string(),
                        offset: 2,
                        length: 1,
                        raw_hex: format!("{byte_count:02X}"),
                        value: format!("{byte_count}"),
                        description: Some("Data byte count".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    if matches!(fc, 0x03 | 0x04) && byte_count % 2 == 0 {
                        let regs: Vec<String> = data
                            .chunks_exact(2)
                            .take(6)
                            .map(|c| {
                                let v = u16::from_be_bytes([c[0], c[1]]);
                                format!("0x{v:04X}({v})")
                            })
                            .collect();
                        let mut reg_preview = regs.join(", ");
                        if byte_count / 2 > 6 {
                            reg_preview.push_str(", ...");
                        }
                        fields.push(DecodedFrameField {
                            name: "registers".to_string(),
                            field_type: "bytes".to_string(),
                            offset: 3,
                            length: byte_count as u64,
                            raw_hex: format_raw_hex(data),
                            value: format!("[{reg_preview}]"),
                            description: Some(format!("{} registers (BE)", byte_count / 2)),
                            magic_matched: None,
                            bit_details: None,
                            error: None,
                        });
                        format!(
                            "Slave {slave:02X} · FC{fc:02X} Resp · {byte_count}B · [{reg_preview}]"
                        )
                    } else {
                        fields.push(DecodedFrameField {
                            name: "data".to_string(),
                            field_type: "bytes".to_string(),
                            offset: 3,
                            length: byte_count as u64,
                            raw_hex: format_raw_hex(data),
                            value: format_raw_hex(data),
                            description: Some("Response payload".to_string()),
                            magic_matched: None,
                            bit_details: None,
                            error: None,
                        });
                        format!("Slave {slave:02X} · FC{fc:02X} Resp · {byte_count}B")
                    }
                } else {
                    let payload = &bytes[2..pdu_end];
                    fields.push(DecodedFrameField {
                        name: "payload".to_string(),
                        field_type: "bytes".to_string(),
                        offset: 2,
                        length: payload.len() as u64,
                        raw_hex: format_raw_hex(payload),
                        value: format_raw_hex(payload),
                        description: Some("Unrecognized PDU length".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: Some(format!(
                            "Unexpected frame length ({}B) for FC0x{fc:02X}",
                            bytes.len()
                        )),
                    });
                    format!(
                        "Slave {slave:02X} · FC{fc:02X} {fc_name} · {}B",
                        bytes.len()
                    )
                }
            }
            0x05 | 0x06 => {
                if bytes.len() == 8 {
                    let addr = u16::from_be_bytes([bytes[2], bytes[3]]);
                    let val = u16::from_be_bytes([bytes[4], bytes[5]]);
                    fields.push(DecodedFrameField {
                        name: "address".to_string(),
                        field_type: "u16".to_string(),
                        offset: 2,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[2], bytes[3]),
                        value: format!("{addr} (0x{addr:04X})"),
                        description: Some("Target address".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    fields.push(DecodedFrameField {
                        name: "value".to_string(),
                        field_type: "u16".to_string(),
                        offset: 4,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[4], bytes[5]),
                        value: format!("{val} (0x{val:04X})"),
                        description: Some("Write value".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    format!(
                        "Slave {slave:02X} · FC{fc:02X} {fc_name} · Addr 0x{addr:04X} · Val 0x{val:04X}"
                    )
                } else {
                    let payload = &bytes[2..pdu_end];
                    fields.push(DecodedFrameField {
                        name: "payload".to_string(),
                        field_type: "bytes".to_string(),
                        offset: 2,
                        length: payload.len() as u64,
                        raw_hex: format_raw_hex(payload),
                        value: format_raw_hex(payload),
                        description: None,
                        magic_matched: None,
                        bit_details: None,
                        error: Some(format!(
                            "Expected 8 bytes for FC0x{fc:02X}, got {}",
                            bytes.len()
                        )),
                    });
                    format!("Slave {slave:02X} · FC{fc:02X} {fc_name} · {}B", bytes.len())
                }
            }
            0x0F | 0x10 => {
                if bytes.len() == 8 {
                    let start_addr = u16::from_be_bytes([bytes[2], bytes[3]]);
                    let quantity = u16::from_be_bytes([bytes[4], bytes[5]]);
                    fields.push(DecodedFrameField {
                        name: "start_addr".to_string(),
                        field_type: "u16".to_string(),
                        offset: 2,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[2], bytes[3]),
                        value: format!("{start_addr} (0x{start_addr:04X})"),
                        description: Some("Starting address".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    fields.push(DecodedFrameField {
                        name: "quantity".to_string(),
                        field_type: "u16".to_string(),
                        offset: 4,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[4], bytes[5]),
                        value: format!("{quantity}"),
                        description: Some("Quantity written".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    format!(
                        "Slave {slave:02X} · FC{fc:02X} Resp · Addr 0x{start_addr:04X} · Qty {quantity}"
                    )
                } else if bytes.len() >= 9 && bytes.len() == (bytes[6] as usize) + 9 {
                    let start_addr = u16::from_be_bytes([bytes[2], bytes[3]]);
                    let quantity = u16::from_be_bytes([bytes[4], bytes[5]]);
                    let byte_count = bytes[6] as usize;
                    let data = &bytes[7..7 + byte_count];
                    fields.push(DecodedFrameField {
                        name: "start_addr".to_string(),
                        field_type: "u16".to_string(),
                        offset: 2,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[2], bytes[3]),
                        value: format!("{start_addr} (0x{start_addr:04X})"),
                        description: Some("Starting address".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    fields.push(DecodedFrameField {
                        name: "quantity".to_string(),
                        field_type: "u16".to_string(),
                        offset: 4,
                        length: 2,
                        raw_hex: format!("{:02X} {:02X}", bytes[4], bytes[5]),
                        value: format!("{quantity}"),
                        description: Some("Quantity to write".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    fields.push(DecodedFrameField {
                        name: "byte_count".to_string(),
                        field_type: "u8".to_string(),
                        offset: 6,
                        length: 1,
                        raw_hex: format!("{byte_count:02X}"),
                        value: format!("{byte_count}"),
                        description: Some("Payload byte count".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    let value_preview = if fc == 0x10 && byte_count % 2 == 0 {
                        let regs: Vec<String> = data
                            .chunks_exact(2)
                            .take(6)
                            .map(|c| format!("0x{:04X}", u16::from_be_bytes([c[0], c[1]])))
                            .collect();
                        let mut s = regs.join(", ");
                        if byte_count / 2 > 6 {
                            s.push_str(", ...");
                        }
                        format!("[{s}]")
                    } else {
                        format_raw_hex(data)
                    };
                    fields.push(DecodedFrameField {
                        name: "data".to_string(),
                        field_type: "bytes".to_string(),
                        offset: 7,
                        length: byte_count as u64,
                        raw_hex: format_raw_hex(data),
                        value: value_preview,
                        description: Some("Write data".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                    format!(
                        "Slave {slave:02X} · FC{fc:02X} {fc_name} · Addr 0x{start_addr:04X} · Qty {quantity} ({byte_count}B)"
                    )
                } else {
                    let payload = &bytes[2..pdu_end];
                    fields.push(DecodedFrameField {
                        name: "payload".to_string(),
                        field_type: "bytes".to_string(),
                        offset: 2,
                        length: payload.len() as u64,
                        raw_hex: format_raw_hex(payload),
                        value: format_raw_hex(payload),
                        description: None,
                        magic_matched: None,
                        bit_details: None,
                        error: Some(format!(
                            "Unexpected frame length ({}B) for FC0x{fc:02X}",
                            bytes.len()
                        )),
                    });
                    format!("Slave {slave:02X} · FC{fc:02X} {fc_name} · {}B", bytes.len())
                }
            }
            _ => {
                let payload = &bytes[2..pdu_end];
                if !payload.is_empty() {
                    fields.push(DecodedFrameField {
                        name: "payload".to_string(),
                        field_type: "bytes".to_string(),
                        offset: 2,
                        length: payload.len() as u64,
                        raw_hex: format_raw_hex(payload),
                        value: format_raw_hex(payload),
                        description: Some("Function payload".to_string()),
                        magic_matched: None,
                        bit_details: None,
                        error: None,
                    });
                }
                format!("Slave {slave:02X} · FC{fc:02X} · {}B", payload.len())
            }
        }
    };

    fields.push(DecodedFrameField {
        name: "crc16_modbus".to_string(),
        field_type: "u16".to_string(),
        offset: pdu_end as u64,
        length: 2,
        raw_hex: format!("{:02X} {:02X}", crc_bytes[0], crc_bytes[1]),
        value: format!("0x{crc_val:04X}"),
        description: crc_detail.clone(),
        magic_matched: crc_valid,
        bit_details: None,
        error: if crc_valid == Some(false) {
            crc_detail.clone()
        } else {
            None
        },
    });

    (crc_valid, crc_detail, Some(summary), Some(fields))
}

fn field_type_label(field_type: &SerialFrameFieldType) -> &'static str {
    match field_type {
        SerialFrameFieldType::U8 => "u8",
        SerialFrameFieldType::U16 => "u16",
        SerialFrameFieldType::U32 => "u32",
        SerialFrameFieldType::U64 => "u64",
        SerialFrameFieldType::I8 => "i8",
        SerialFrameFieldType::I16 => "i16",
        SerialFrameFieldType::I32 => "i32",
        SerialFrameFieldType::I64 => "i64",
        SerialFrameFieldType::F32 => "f32",
        SerialFrameFieldType::F64 => "f64",
        SerialFrameFieldType::Bytes => "bytes",
        SerialFrameFieldType::Ascii => "ascii",
        SerialFrameFieldType::Utf8 => "utf8",
        SerialFrameFieldType::Bitfield => "bitfield",
    }
}

fn default_field_length(field_type: &SerialFrameFieldType) -> Option<u64> {
    match field_type {
        SerialFrameFieldType::U8 | SerialFrameFieldType::I8 => Some(1),
        SerialFrameFieldType::U16 | SerialFrameFieldType::I16 => Some(2),
        SerialFrameFieldType::U32
        | SerialFrameFieldType::I32
        | SerialFrameFieldType::F32
        | SerialFrameFieldType::Bitfield => Some(4),
        SerialFrameFieldType::U64 | SerialFrameFieldType::I64 | SerialFrameFieldType::F64 => {
            Some(8)
        }
        SerialFrameFieldType::Bytes
        | SerialFrameFieldType::Ascii
        | SerialFrameFieldType::Utf8 => None,
    }
}

fn read_unsigned(bytes: &[u8], endian: &FrameEndian) -> Option<u64> {
    match (bytes.len(), endian) {
        (1, _) => Some(bytes[0] as u64),
        (2, FrameEndian::Little) => Some(u16::from_le_bytes([bytes[0], bytes[1]]) as u64),
        (2, FrameEndian::Big) => Some(u16::from_be_bytes([bytes[0], bytes[1]]) as u64),
        (4, FrameEndian::Little) => Some(u32::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as u64),
        (4, FrameEndian::Big) => Some(u32::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as u64),
        (8, FrameEndian::Little) => Some(u64::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        (8, FrameEndian::Big) => Some(u64::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        _ => None,
    }
}

fn read_signed(bytes: &[u8], endian: &FrameEndian) -> Option<i64> {
    match (bytes.len(), endian) {
        (1, _) => Some((bytes[0] as i8) as i64),
        (2, FrameEndian::Little) => Some(i16::from_le_bytes([bytes[0], bytes[1]]) as i64),
        (2, FrameEndian::Big) => Some(i16::from_be_bytes([bytes[0], bytes[1]]) as i64),
        (4, FrameEndian::Little) => Some(i32::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as i64),
        (4, FrameEndian::Big) => Some(i32::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3],
        ]) as i64),
        (8, FrameEndian::Little) => Some(i64::from_le_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        (8, FrameEndian::Big) => Some(i64::from_be_bytes([
            bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
        ])),
        _ => None,
    }
}

fn field_error(def: &SerialFrameFieldDef, offset: u64, length: u64, msg: String) -> DecodedFrameField {
    DecodedFrameField {
        name: def.name.clone(),
        field_type: field_type_label(&def.field_type).to_string(),
        offset,
        length,
        raw_hex: String::new(),
        value: String::new(),
        description: def.description.clone(),
        magic_matched: None,
        bit_details: None,
        error: Some(msg),
    }
}

fn decode_custom_template(bytes: &[u8], template: &SerialFrameTemplate) -> Vec<DecodedFrameField> {
    let frame_len = bytes.len() as u64;
    let base_offset = template.base_offset;
    let mut cursor: u64 = 0;
    let mut parsed_ints: HashMap<String, u64> = HashMap::new();
    let mut fields = Vec::with_capacity(template.fields.len());

    for def in &template.fields {
        let rel_offset = def.offset.unwrap_or(cursor);
        let abs_offset = match base_offset.checked_add(rel_offset) {
            Some(off) => off,
            None => {
                fields.push(field_error(def, u64::MAX, 0, "Offset overflow".to_string()));
                continue;
            }
        };

        let length = if let Some(ref_name) = &def.length_ref {
            match parsed_ints.get(ref_name) {
                Some(&v) => v,
                None => {
                    fields.push(field_error(
                        def,
                        abs_offset,
                        0,
                        format!("length_ref '{ref_name}' did not match an earlier integer field"),
                    ));
                    continue;
                }
            }
        } else if let Some(len) = def.length {
            len
        } else if let Some(len) = default_field_length(&def.field_type) {
            len
        } else {
            fields.push(field_error(
                def,
                abs_offset,
                0,
                "Variable-length field requires 'length' or 'length_ref'".to_string(),
            ));
            continue;
        };

        if length > MAX_FIELD_LEN_BYTES {
            fields.push(field_error(
                def,
                abs_offset,
                length,
                format!("Field length ({length}B) exceeds safety limit"),
            ));
            continue;
        }

        let end_offset = match abs_offset.checked_add(length) {
            Some(end) if end <= frame_len => end,
            _ => {
                fields.push(field_error(
                    def,
                    abs_offset,
                    length,
                    format!(
                        "Out of bounds: need {length}B at offset 0x{abs_offset:X}, frame is {frame_len}B"
                    ),
                ));
                continue;
            }
        };

        let slice = &bytes[abs_offset as usize..end_offset as usize];
        let raw_hex = format_raw_hex(slice);
        let endian = def
            .endian
            .clone()
            .unwrap_or_else(|| template.default_endian.clone());

        let mut int_val: Option<u64> = None;
        let mut bit_details: Option<Vec<String>> = None;
        let mut err: Option<String> = None;

        let value = match def.field_type {
            SerialFrameFieldType::U8
            | SerialFrameFieldType::U16
            | SerialFrameFieldType::U32
            | SerialFrameFieldType::U64 => match read_unsigned(slice, &endian) {
                Some(v) => {
                    int_val = Some(v);
                    parsed_ints.insert(def.name.clone(), v);
                    let hex_w = slice.len() * 2;
                    format!("{v} (0x{v:0hex_w$X})")
                }
                None => {
                    err = Some(format!(
                        "Expected 1/2/4/8 bytes for unsigned int, got {}",
                        slice.len()
                    ));
                    String::new()
                }
            },
            SerialFrameFieldType::I8
            | SerialFrameFieldType::I16
            | SerialFrameFieldType::I32
            | SerialFrameFieldType::I64 => match read_signed(slice, &endian) {
                Some(v) => v.to_string(),
                None => {
                    err = Some(format!(
                        "Expected 1/2/4/8 bytes for signed int, got {}",
                        slice.len()
                    ));
                    String::new()
                }
            },
            SerialFrameFieldType::F32 => {
                if slice.len() == 4 {
                    let v = match endian {
                        FrameEndian::Little => {
                            f32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]])
                        }
                        FrameEndian::Big => {
                            f32::from_be_bytes([slice[0], slice[1], slice[2], slice[3]])
                        }
                    };
                    format!("{v}")
                } else {
                    err = Some(format!("Expected 4 bytes for f32, got {}", slice.len()));
                    String::new()
                }
            }
            SerialFrameFieldType::F64 => {
                if slice.len() == 8 {
                    let v = match endian {
                        FrameEndian::Little => f64::from_le_bytes([
                            slice[0], slice[1], slice[2], slice[3], slice[4], slice[5], slice[6],
                            slice[7],
                        ]),
                        FrameEndian::Big => f64::from_be_bytes([
                            slice[0], slice[1], slice[2], slice[3], slice[4], slice[5], slice[6],
                            slice[7],
                        ]),
                    };
                    format!("{v}")
                } else {
                    err = Some(format!("Expected 8 bytes for f64, got {}", slice.len()));
                    String::new()
                }
            }
            SerialFrameFieldType::Bytes => raw_hex.clone(),
            SerialFrameFieldType::Ascii => slice
                .iter()
                .map(|&b| if (0x20..=0x7E).contains(&b) { b as char } else { '.' })
                .collect(),
            SerialFrameFieldType::Utf8 => {
                let end = slice.iter().position(|&b| b == 0).unwrap_or(slice.len());
                String::from_utf8_lossy(&slice[..end]).into_owned()
            }
            SerialFrameFieldType::Bitfield => match read_unsigned(slice, &endian) {
                Some(v) => {
                    int_val = Some(v);
                    parsed_ints.insert(def.name.clone(), v);
                    let bit_count = slice.len() * 8;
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
                    let hex_w = slice.len() * 2;
                    format!("0x{v:0hex_w$X} (0b{v:0bit_count$b})")
                }
                None => {
                    err = Some(format!(
                        "Expected 1/2/4/8 bytes for bitfield, got {}",
                        slice.len()
                    ));
                    String::new()
                }
            },
        };

        let magic_matched = def.expected_magic.as_ref().map(|expected| {
            let exp_norm = normalize_hex_str(expected);
            let raw_norm = slice.iter().map(|b| format!("{b:02X}")).collect::<String>();
            if raw_norm == exp_norm {
                return true;
            }
            if let Some(v) = int_val {
                let hex_w = slice.len() * 2;
                let int_norm = format!("{v:0hex_w$X}");
                if int_norm == exp_norm {
                    return true;
                }
            }
            false
        });

        fields.push(DecodedFrameField {
            name: def.name.clone(),
            field_type: field_type_label(&def.field_type).to_string(),
            offset: abs_offset,
            length,
            raw_hex,
            value,
            description: def.description.clone(),
            magic_matched,
            bit_details,
            error: err,
        });

        cursor = rel_offset.saturating_add(length);
    }

    fields
}

#[cfg(test)]
mod tests {
    use super::*;

    fn append_modbus_crc(mut payload: Vec<u8>) -> Vec<u8> {
        let crc = crc16_modbus(&payload);
        payload.extend_from_slice(&crc.to_le_bytes());
        payload
    }

    #[test]
    fn checksum_vectors_and_verify() {
        assert_eq!(crc16_modbus(b"123456789"), 0x4B37);
        assert_eq!(crc16_ccitt_false(b"123456789"), 0x29B1);
        assert_eq!(crc32(b"123456789"), 0xCBF4_3926);
        assert_eq!(checksum8(&[0x10, 0x20, 0xF0]), 0x20);
        assert_eq!(xor8(&[0xAA, 0x55, 0x0F]), 0xF0);

        let mut frame = vec![0x01, 0x03, 0x00, 0x00, 0x00, 0x02];
        frame.extend_from_slice(&crc16_modbus(&frame).to_le_bytes());
        assert_eq!(
            verify_checksum(&frame, FrameChecksumMode::Crc16ModbusLe).0,
            Some(true)
        );
        frame[7] ^= 0xFF;
        assert_eq!(
            verify_checksum(&frame, FrameChecksumMode::Crc16ModbusLe).0,
            Some(false)
        );

        let mut ccitt = b"ABC".to_vec();
        ccitt.extend_from_slice(&crc16_ccitt_false(&ccitt).to_be_bytes());
        assert_eq!(
            verify_checksum(&ccitt, FrameChecksumMode::Crc16CcittBe).0,
            Some(true)
        );

        let mut c32 = b"test".to_vec();
        c32.extend_from_slice(&crc32(&c32).to_le_bytes());
        assert_eq!(
            verify_checksum(&c32, FrameChecksumMode::Crc32Le).0,
            Some(true)
        );
        let mut c32be = b"test".to_vec();
        c32be.extend_from_slice(&crc32(&c32be).to_be_bytes());
        assert_eq!(
            verify_checksum(&c32be, FrameChecksumMode::Crc32Be).0,
            Some(true)
        );

        let mut s8 = vec![0x01, 0x02, 0x03];
        s8.push(checksum8(&s8));
        assert_eq!(
            verify_checksum(&s8, FrameChecksumMode::Checksum8).0,
            Some(true)
        );

        let mut x8 = vec![0x01, 0x02, 0x03];
        x8.push(xor8(&x8));
        assert_eq!(verify_checksum(&x8, FrameChecksumMode::Xor8).0, Some(true));
        assert_eq!(verify_checksum(&[], FrameChecksumMode::Checksum8).0, Some(false));
    }

    #[test]
    fn modbus_rtu_fc03_request_response_exception_and_bad_crc() {
        let cfg = FrameParserConfig {
            framing: crate::tools::serial::types::FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 1024,
            },
            checksum_mode: FrameChecksumMode::Crc16ModbusLe,
            checksum_skip_bytes: 0,
            protocol_mode: FrameProtocolMode::ModbusRtu,
            template: None,
        };

        // FC03 Request
        let req = append_modbus_crc(vec![0x01, 0x03, 0x00, 0x10, 0x00, 0x02]);
        let (ok, _, summary, fields) = decode_frame(&req, &cfg);
        assert_eq!(ok, Some(true));
        assert!(summary.unwrap().contains("FC03 Read Holding Regs"));
        assert!(fields.unwrap().iter().any(|f| f.name == "quantity" && f.value == "2"));

        // FC03 Response
        let resp = append_modbus_crc(vec![0x01, 0x03, 0x04, 0x00, 0xFA, 0x02, 0x1C]);
        let (ok, _, summary, fields) = decode_frame(&resp, &cfg);
        assert_eq!(ok, Some(true));
        assert!(summary.unwrap().contains("0x00FA(250)"));
        assert!(fields.unwrap().iter().any(|f| f.name == "registers"));

        // Exception response
        let exc = append_modbus_crc(vec![0x01, 0x83, 0x02]);
        let (ok, _, summary, fields) = decode_frame(&exc, &cfg);
        assert_eq!(ok, Some(true));
        assert!(summary.unwrap().contains("Illegal Data Address"));
        assert!(fields.unwrap().iter().any(|f| f.name == "exception_code"));

        // Bad CRC
        let mut bad = req.clone();
        let last = bad.len() - 1;
        bad[last] ^= 0x5A;
        let (ok, detail, _, fields) = decode_frame(&bad, &cfg);
        assert_eq!(ok, Some(false));
        assert!(detail.unwrap().contains("mismatch"));
        let crc_field = fields.unwrap().into_iter().last().unwrap();
        assert_eq!(crc_field.magic_matched, Some(false));
        assert!(crc_field.error.is_some());
    }

    #[test]
    fn custom_template_decodes_length_ref_magic_bitfield_and_oob() {
        let tpl = SerialFrameTemplate {
            id: "test".to_string(),
            name: "Sensor".to_string(),
            description: None,
            default_endian: FrameEndian::Little,
            base_offset: 0,
            builtin: false,
            updated_at: String::new(),
            fields: vec![
                SerialFrameFieldDef {
                    name: "magic".to_string(),
                    field_type: SerialFrameFieldType::Bytes,
                    offset: Some(0),
                    length: Some(2),
                    length_ref: None,
                    endian: None,
                    expected_magic: Some("AA 55".to_string()),
                    description: None,
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "flags".to_string(),
                    field_type: SerialFrameFieldType::Bitfield,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: Some(vec!["OK".to_string(), "LOW_BAT".to_string()]),
                },
                SerialFrameFieldDef {
                    name: "len".to_string(),
                    field_type: SerialFrameFieldType::U8,
                    offset: None,
                    length: Some(1),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "payload".to_string(),
                    field_type: SerialFrameFieldType::Ascii,
                    offset: None,
                    length: None,
                    length_ref: Some("len".to_string()),
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
                SerialFrameFieldDef {
                    name: "oob_tail".to_string(),
                    field_type: SerialFrameFieldType::U32,
                    offset: None,
                    length: Some(4),
                    length_ref: None,
                    endian: None,
                    expected_magic: None,
                    description: None,
                    bit_labels: None,
                },
            ],
        };

        let cfg = FrameParserConfig {
            framing: crate::tools::serial::types::FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 1024,
            },
            checksum_mode: FrameChecksumMode::None,
            checksum_skip_bytes: 0,
            protocol_mode: FrameProtocolMode::CustomTemplate,
            template: Some(tpl),
        };

        let frame = [0xAA, 0x55, 0x03, 0x02, b'H', b'i'];
        let (_, _, summary, fields_opt) = decode_frame(&frame, &cfg);
        assert!(summary.unwrap().contains("1 err"));
        let fields = fields_opt.unwrap();
        assert_eq!(fields[0].magic_matched, Some(true));
        let bits = fields[1].bit_details.as_ref().unwrap();
        assert!(bits.contains(&"bit 0 (OK) = 1".to_string()));
        assert!(bits.contains(&"bit 1 (LOW_BAT) = 1".to_string()));
        assert_eq!(fields[3].value, "Hi");
        assert!(fields[4].error.as_deref().unwrap().contains("Out of bounds"));
    }

    #[test]
    fn builtin_templates_and_display_text() {
        let templates = builtin_frame_templates();
        assert_eq!(templates.len(), 2);
        assert!(templates.iter().all(|t| t.builtin));
        assert_eq!(bytes_to_display_text(b"OK\r\n"), "OK\r\n");
        assert_eq!(bytes_to_display_text("你好\x00!".as_bytes()), "你好.!");
        assert_eq!(bytes_to_display_text(&[0xFF, b'A', 0x01, b'B']), ".A.B");
    }

    #[test]
    fn checksum_skip_bytes_validates_headers_and_short_frames() {
        // AA 55 [C9 01 01] CB -> sum8(C9, 01, 01) = 0xCB with skip=2
        let frame = [0xAA, 0x55, 0xC9, 0x01, 0x01, 0xCB];
        let (ok, detail) = verify_checksum_with_skip(&frame, FrameChecksumMode::Checksum8, 2);
        assert_eq!(ok, Some(true));
        assert!(detail.unwrap().contains("OK"));

        // Without skip=2, AA+55+C9+01+01 = 0xCA != 0xCB
        assert_eq!(
            verify_checksum_with_skip(&frame, FrameChecksumMode::Checksum8, 0).0,
            Some(false)
        );

        // Skip=4 with CRC16 (trailer=2): total=6 <= 4+2 -> too short
        let (short_ok, short_detail) =
            verify_checksum_with_skip(&frame, FrameChecksumMode::Crc16ModbusLe, 4);
        assert_eq!(short_ok, Some(false));
        assert!(short_detail.unwrap().contains("too short"));

        // Skip=3 with XOR8: payload=[0x01, 0x01], xor=0x00
        let xor_frame = [0xDE, 0xAD, 0xBE, 0x01, 0x01, 0x00];
        assert_eq!(
            verify_checksum_with_skip(&xor_frame, FrameChecksumMode::Xor8, 3).0,
            Some(true)
        );

        // decode_frame honors checksum_skip_bytes
        let cfg = FrameParserConfig {
            framing: crate::tools::serial::types::FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 1024,
            },
            checksum_mode: FrameChecksumMode::Checksum8,
            checksum_skip_bytes: 2,
            protocol_mode: FrameProtocolMode::None,
            template: None,
        };
        assert_eq!(decode_frame(&frame, &cfg).0, Some(true));
    }
}
