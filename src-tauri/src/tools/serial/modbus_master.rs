use std::sync::atomic::{AtomicU16, Ordering};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::protocol::{crc16_modbus, modbus_exception_name, modbus_fc_name};
use crate::tools::serial::types::{
    ModbusPreviewResult, ModbusProtocol, ModbusRequest, ModbusTransactionResult, ModbusTxnStatus,
};

static NEXT_TCP_TID: AtomicU16 = AtomicU16::new(1);

fn next_transaction_id() -> u16 {
    let tid = NEXT_TCP_TID.fetch_add(1, Ordering::Relaxed);
    if tid == 0 {
        NEXT_TCP_TID.fetch_add(1, Ordering::Relaxed)
    } else {
        tid
    }
}

fn format_hex_spaced(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}

/// Builds a wire-ready Modbus RTU or TCP request frame.
/// Returns `(tx_bytes, transaction_id_if_tcp, summary)`.
pub fn build_modbus_request(req: &ModbusRequest) -> AppResult<(Vec<u8>, Option<u16>, String)> {
    let fc = req.function_code;
    let addr = req.address;
    let mut pdu = Vec::with_capacity(16);
    let summary: String;

    match fc {
        0x01 | 0x02 => {
            if req.quantity == 0 || req.quantity > 2000 {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x{fc:02X} quantity must be in 1..=2000, got {}",
                    req.quantity
                )));
            }
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&req.quantity.to_be_bytes());
            summary = format!(
                "Unit {} · FC{fc:02X} {} · Addr 0x{addr:04X} · Qty {}",
                req.unit_id,
                modbus_fc_name(fc),
                req.quantity
            );
        }
        0x03 | 0x04 => {
            if req.quantity == 0 || req.quantity > 125 {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x{fc:02X} quantity must be in 1..=125, got {}",
                    req.quantity
                )));
            }
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&req.quantity.to_be_bytes());
            summary = format!(
                "Unit {} · FC{fc:02X} {} · Addr 0x{addr:04X} · Qty {}",
                req.unit_id,
                modbus_fc_name(fc),
                req.quantity
            );
        }
        0x05 => {
            let on = req
                .coils
                .first()
                .copied()
                .or_else(|| req.values.first().map(|&v| v != 0))
                .ok_or_else(|| {
                    AppError::InvalidConfig(
                        "FC0x05 requires a coil boolean value (or non-empty values[0])".to_string(),
                    )
                })?;
            let wire_val: u16 = if on { 0xFF00 } else { 0x0000 };
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&wire_val.to_be_bytes());
            summary = format!(
                "Unit {} · FC05 {} · Addr 0x{addr:04X} · {}",
                req.unit_id,
                modbus_fc_name(fc),
                if on { "ON (0xFF00)" } else { "OFF (0x0000)" }
            );
        }
        0x06 => {
            let val = req.values.first().copied().ok_or_else(|| {
                AppError::InvalidConfig("FC0x06 requires values[0]".to_string())
            })?;
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&val.to_be_bytes());
            summary = format!(
                "Unit {} · FC06 {} · Addr 0x{addr:04X} · Val 0x{val:04X} ({val})",
                req.unit_id,
                modbus_fc_name(fc)
            );
        }
        0x0F => {
            let count = req.coils.len();
            if count == 0 || count > 1968 {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x0F requires 1..=1968 coils, got {count}"
                )));
            }
            if req.quantity > 0 && req.quantity as usize != count {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x0F quantity ({}) does not match coils length ({count})",
                    req.quantity
                )));
            }
            let byte_count = count.div_ceil(8);
            let mut packed = vec![0u8; byte_count];
            for (idx, &bit) in req.coils.iter().enumerate() {
                if bit {
                    packed[idx / 8] |= 1u8 << (idx % 8);
                }
            }
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&(count as u16).to_be_bytes());
            pdu.push(byte_count as u8);
            pdu.extend_from_slice(&packed);
            summary = format!(
                "Unit {} · FC0F {} · Addr 0x{addr:04X} · Qty {count} ({byte_count}B)",
                req.unit_id,
                modbus_fc_name(fc)
            );
        }
        0x10 => {
            let count = req.values.len();
            if count == 0 || count > 123 {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x10 requires 1..=123 register values, got {count}"
                )));
            }
            if req.quantity > 0 && req.quantity as usize != count {
                return Err(AppError::InvalidConfig(format!(
                    "FC0x10 quantity ({}) does not match values length ({count})",
                    req.quantity
                )));
            }
            let byte_count = count * 2;
            pdu.push(fc);
            pdu.extend_from_slice(&addr.to_be_bytes());
            pdu.extend_from_slice(&(count as u16).to_be_bytes());
            pdu.push(byte_count as u8);
            for &val in &req.values {
                pdu.extend_from_slice(&val.to_be_bytes());
            }
            summary = format!(
                "Unit {} · FC10 {} · Addr 0x{addr:04X} · Qty {count} ({byte_count}B)",
                req.unit_id,
                modbus_fc_name(fc)
            );
        }
        _ => {
            return Err(AppError::InvalidConfig(format!(
                "Unsupported Modbus function code 0x{fc:02X}"
            )));
        }
    }

    match req.protocol {
        ModbusProtocol::Rtu => {
            let mut frame = Vec::with_capacity(1 + pdu.len() + 2);
            frame.push(req.unit_id);
            frame.extend_from_slice(&pdu);
            let crc = crc16_modbus(&frame);
            frame.extend_from_slice(&crc.to_le_bytes());
            Ok((frame, None, format!("RTU · {summary}")))
        }
        ModbusProtocol::Tcp => {
            let tid = req.transaction_id.unwrap_or_else(next_transaction_id);
            let mbap_len = (1 + pdu.len()) as u16;
            let mut frame = Vec::with_capacity(7 + pdu.len());
            frame.extend_from_slice(&tid.to_be_bytes());
            frame.extend_from_slice(&0u16.to_be_bytes()); // Protocol ID = 0
            frame.extend_from_slice(&mbap_len.to_be_bytes());
            frame.push(req.unit_id);
            frame.extend_from_slice(&pdu);
            Ok((frame, Some(tid), format!("TCP[TID=0x{tid:04X}] · {summary}")))
        }
    }
}

/// Builds a wire-frame preview without transmitting.
pub fn preview_modbus_request(req: &ModbusRequest) -> AppResult<ModbusPreviewResult> {
    let (tx_bytes, _tid, summary) = build_modbus_request(req)?;
    let tx_hex = format_hex_spaced(&tx_bytes);
    Ok(ModbusPreviewResult {
        tx_bytes,
        tx_hex,
        summary,
    })
}

/// Returns the expected total response length once enough header bytes have been received.
/// Returning `Some(len)` allows the live receiver to stop waiting immediately when a full frame arrives.
pub fn expected_modbus_response_len(req: &ModbusRequest, rx: &[u8]) -> Option<usize> {
    match req.protocol {
        ModbusProtocol::Tcp => {
            if rx.len() < 6 {
                return None;
            }
            let mbap_len = u16::from_be_bytes([rx[4], rx[5]]) as usize;
            Some(6 + mbap_len.max(1))
        }
        ModbusProtocol::Rtu => {
            if rx.len() < 2 {
                return None;
            }
            if rx[1] & 0x80 != 0 {
                // Exception response: [unit, fc|0x80, exc_code, crc_lo, crc_hi]
                return Some(5);
            }
            match req.function_code {
                0x01 | 0x02 | 0x03 | 0x04 => {
                    if rx.len() < 3 {
                        None
                    } else {
                        Some(3 + (rx[2] as usize) + 2)
                    }
                }
                0x05 | 0x06 | 0x0F | 0x10 => Some(8),
                _ => None,
            }
        }
    }
}

fn make_result(
    status: ModbusTxnStatus,
    req: &ModbusRequest,
    tx_hex: &str,
    tx_tid: Option<u16>,
    rx_hex: String,
    latency_ms: u64,
    detail: String,
) -> ModbusTransactionResult {
    ModbusTransactionResult {
        status,
        protocol: req.protocol,
        unit_id: req.unit_id,
        function_code: req.function_code,
        transaction_id: tx_tid,
        tx_hex: tx_hex.to_string(),
        rx_hex,
        latency_ms,
        exception_code: None,
        exception_name: None,
        coils: None,
        registers: None,
        detail,
    }
}

/// Validates and decodes a Modbus RTU or TCP response against the originating request.
pub fn parse_modbus_response(
    req: &ModbusRequest,
    tx_hex: &str,
    tx_tid: Option<u16>,
    rx_bytes: &[u8],
    latency_ms: u64,
) -> ModbusTransactionResult {
    let rx_hex = format_hex_spaced(rx_bytes);
    if rx_bytes.is_empty() {
        return make_result(
            ModbusTxnStatus::Timeout,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            format!("No response within {} ms", req.timeout_ms),
        );
    }

    let (rx_unit, pdu): (u8, &[u8]) = match req.protocol {
        ModbusProtocol::Rtu => {
            if rx_bytes.len() < 5 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!("RTU response too short ({}B, min 5B)", rx_bytes.len()),
                );
            }
            let payload = &rx_bytes[..rx_bytes.len() - 2];
            let got_crc =
                u16::from_le_bytes([rx_bytes[rx_bytes.len() - 2], rx_bytes[rx_bytes.len() - 1]]);
            let expected_crc = crc16_modbus(payload);
            if got_crc != expected_crc {
                return make_result(
                    ModbusTxnStatus::CrcError,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "CRC16-Modbus LE mismatch: got 0x{got_crc:04X}, expected 0x{expected_crc:04X}"
                    ),
                );
            }
            (payload[0], &payload[1..])
        }
        ModbusProtocol::Tcp => {
            if rx_bytes.len() < 9 {
                return make_result(
                    ModbusTxnStatus::MbapError,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!("MBAP response too short ({}B, min 9B)", rx_bytes.len()),
                );
            }
            let rx_tid = u16::from_be_bytes([rx_bytes[0], rx_bytes[1]]);
            let pid = u16::from_be_bytes([rx_bytes[2], rx_bytes[3]]);
            let mbap_len = u16::from_be_bytes([rx_bytes[4], rx_bytes[5]]) as usize;
            if pid != 0 {
                return make_result(
                    ModbusTxnStatus::MbapError,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!("Invalid MBAP protocol ID: 0x{pid:04X} (expected 0x0000)"),
                );
            }
            if mbap_len < 3 || rx_bytes.len() != 6 + mbap_len {
                return make_result(
                    ModbusTxnStatus::MbapError,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "MBAP length mismatch: header declares {mbap_len}B, received {}B total",
                        rx_bytes.len()
                    ),
                );
            }
            if let Some(expected_tid) = tx_tid {
                if rx_tid != expected_tid {
                    return make_result(
                        ModbusTxnStatus::MbapError,
                        req,
                        tx_hex,
                        tx_tid,
                        rx_hex,
                        latency_ms,
                        format!(
                            "MBAP transaction ID mismatch: got 0x{rx_tid:04X}, expected 0x{expected_tid:04X}"
                        ),
                    );
                }
            }
            (rx_bytes[6], &rx_bytes[7..])
        }
    };

    if rx_unit != req.unit_id {
        return make_result(
            ModbusTxnStatus::Mismatch,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            format!(
                "Unit ID mismatch: got {}, expected {}",
                rx_unit, req.unit_id
            ),
        );
    }

    if pdu.is_empty() {
        return make_result(
            ModbusTxnStatus::Error,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            "Empty Modbus PDU".to_string(),
        );
    }

    let rx_fc = pdu[0];
    if rx_fc == (req.function_code | 0x80) {
        let code = pdu.get(1).copied().unwrap_or(0);
        let name = modbus_exception_name(code);
        let mut res = make_result(
            ModbusTxnStatus::Exception,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            format!("Exception 0x{code:02X}: {name}"),
        );
        res.exception_code = Some(code);
        res.exception_name = Some(name.to_string());
        return res;
    }

    if rx_fc != req.function_code {
        return make_result(
            ModbusTxnStatus::Mismatch,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            format!(
                "Function code mismatch: got 0x{rx_fc:02X}, expected 0x{:02X}",
                req.function_code
            ),
        );
    }

    match req.function_code {
        0x01 | 0x02 => {
            if pdu.len() < 2 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    "Missing byte_count in coil response".to_string(),
                );
            }
            let byte_count = pdu[1] as usize;
            if pdu.len() != 2 + byte_count {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Byte count mismatch: declared {byte_count}B, PDU has {} data bytes",
                        pdu.len() - 2
                    ),
                );
            }
            let data = &pdu[2..];
            let qty = req.quantity as usize;
            let mut coils = Vec::with_capacity(qty);
            for i in 0..qty {
                let byte = data.get(i / 8).copied().unwrap_or(0);
                coils.push(((byte >> (i % 8)) & 1) != 0);
            }
            let mut res = make_result(
                ModbusTxnStatus::Ok,
                req,
                tx_hex,
                tx_tid,
                rx_hex,
                latency_ms,
                format!("Read {} bits", coils.len()),
            );
            res.coils = Some(coils);
            res
        }
        0x03 | 0x04 => {
            if pdu.len() < 2 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    "Missing byte_count in register response".to_string(),
                );
            }
            let byte_count = pdu[1] as usize;
            if pdu.len() != 2 + byte_count || byte_count % 2 != 0 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Invalid register byte_count={byte_count} for PDU length {}",
                        pdu.len()
                    ),
                );
            }
            let regs: Vec<u16> = pdu[2..]
                .chunks_exact(2)
                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                .collect();
            let mut res = make_result(
                ModbusTxnStatus::Ok,
                req,
                tx_hex,
                tx_tid,
                rx_hex,
                latency_ms,
                format!("Read {} registers", regs.len()),
            );
            res.registers = Some(regs);
            res
        }
        0x05 => {
            if pdu.len() != 5 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!("Expected 5-byte FC05 PDU, got {}B", pdu.len()),
                );
            }
            let echo_addr = u16::from_be_bytes([pdu[1], pdu[2]]);
            let echo_val = u16::from_be_bytes([pdu[3], pdu[4]]);
            if echo_addr != req.address {
                return make_result(
                    ModbusTxnStatus::Mismatch,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Echo address mismatch: got 0x{echo_addr:04X}, expected 0x{:04X}",
                        req.address
                    ),
                );
            }
            let on = echo_val == 0xFF00;
            let mut res = make_result(
                ModbusTxnStatus::Ok,
                req,
                tx_hex,
                tx_tid,
                rx_hex,
                latency_ms,
                format!(
                    "Coil 0x{echo_addr:04X} set to {}",
                    if on { "ON" } else { "OFF" }
                ),
            );
            res.coils = Some(vec![on]);
            res
        }
        0x06 => {
            if pdu.len() != 5 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!("Expected 5-byte FC06 PDU, got {}B", pdu.len()),
                );
            }
            let echo_addr = u16::from_be_bytes([pdu[1], pdu[2]]);
            let echo_val = u16::from_be_bytes([pdu[3], pdu[4]]);
            if echo_addr != req.address {
                return make_result(
                    ModbusTxnStatus::Mismatch,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Echo address mismatch: got 0x{echo_addr:04X}, expected 0x{:04X}",
                        req.address
                    ),
                );
            }
            let mut res = make_result(
                ModbusTxnStatus::Ok,
                req,
                tx_hex,
                tx_tid,
                rx_hex,
                latency_ms,
                format!("Register 0x{echo_addr:04X} set to 0x{echo_val:04X} ({echo_val})"),
            );
            res.registers = Some(vec![echo_val]);
            res
        }
        0x0F | 0x10 => {
            if pdu.len() != 5 {
                return make_result(
                    ModbusTxnStatus::Error,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Expected 5-byte FC{:02X} PDU, got {}B",
                        req.function_code,
                        pdu.len()
                    ),
                );
            }
            let echo_addr = u16::from_be_bytes([pdu[1], pdu[2]]);
            let echo_qty = u16::from_be_bytes([pdu[3], pdu[4]]);
            if echo_addr != req.address {
                return make_result(
                    ModbusTxnStatus::Mismatch,
                    req,
                    tx_hex,
                    tx_tid,
                    rx_hex,
                    latency_ms,
                    format!(
                        "Echo address mismatch: got 0x{echo_addr:04X}, expected 0x{:04X}",
                        req.address
                    ),
                );
            }
            make_result(
                ModbusTxnStatus::Ok,
                req,
                tx_hex,
                tx_tid,
                rx_hex,
                latency_ms,
                format!("Wrote {echo_qty} items starting at 0x{echo_addr:04X}"),
            )
        }
        _ => make_result(
            ModbusTxnStatus::Error,
            req,
            tx_hex,
            tx_tid,
            rx_hex,
            latency_ms,
            format!("Unsupported function code 0x{:02X}", req.function_code),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wrap_rtu(mut body: Vec<u8>) -> Vec<u8> {
        let crc = crc16_modbus(&body);
        body.extend_from_slice(&crc.to_le_bytes());
        body
    }

    fn wrap_tcp(tid: u16, unit: u8, pdu: &[u8]) -> Vec<u8> {
        let mut frame = Vec::new();
        frame.extend_from_slice(&tid.to_be_bytes());
        frame.extend_from_slice(&0u16.to_be_bytes());
        frame.extend_from_slice(&((1 + pdu.len()) as u16).to_be_bytes());
        frame.push(unit);
        frame.extend_from_slice(pdu);
        frame
    }

    fn base_req(protocol: ModbusProtocol, fc: u8) -> ModbusRequest {
        ModbusRequest {
            protocol,
            unit_id: 1,
            function_code: fc,
            address: 0x0010,
            quantity: 2,
            values: vec![],
            coils: vec![],
            timeout_ms: 500,
            transaction_id: Some(0x1234),
        }
    }

    #[test]
    fn builds_and_parses_all_8_fcs_rtu() {
        // FC01 Read Coils (10 coils -> 2 bytes: 0b0000_0010_0101_1011)
        let mut r01 = base_req(ModbusProtocol::Rtu, 0x01);
        r01.quantity = 10;
        let (tx, tid, _) = build_modbus_request(&r01).unwrap();
        assert_eq!(tid, None);
        assert_eq!(tx.len(), 8);
        let resp01 = wrap_rtu(vec![1, 0x01, 2, 0b0101_1011, 0b0000_0010]);
        assert_eq!(expected_modbus_response_len(&r01, &resp01[..3]), Some(7));
        let p01 = parse_modbus_response(&r01, "", None, &resp01, 5);
        assert_eq!(p01.status, ModbusTxnStatus::Ok);
        assert_eq!(
            p01.coils.unwrap(),
            vec![true, true, false, true, true, false, true, false, false, true]
        );

        // FC02 Read Discrete Inputs
        let mut r02 = base_req(ModbusProtocol::Rtu, 0x02);
        r02.quantity = 4;
        let (tx, _, _) = build_modbus_request(&r02).unwrap();
        assert_eq!(tx[1], 0x02);
        let resp02 = wrap_rtu(vec![1, 0x02, 1, 0b0000_1010]);
        let p02 = parse_modbus_response(&r02, "", None, &resp02, 3);
        assert_eq!(p02.status, ModbusTxnStatus::Ok);
        assert_eq!(p02.coils.unwrap(), vec![false, true, false, true]);

        // FC03 Read Holding Registers
        let r03 = base_req(ModbusProtocol::Rtu, 0x03);
        let resp03 = wrap_rtu(vec![1, 0x03, 4, 0x00, 0xFA, 0x02, 0x1C]);
        assert_eq!(expected_modbus_response_len(&r03, &resp03[..3]), Some(9));
        let p03 = parse_modbus_response(&r03, "", None, &resp03, 4);
        assert_eq!(p03.status, ModbusTxnStatus::Ok);
        assert_eq!(p03.registers.unwrap(), vec![0x00FA, 0x021C]);

        // FC04 Read Input Registers
        let r04 = base_req(ModbusProtocol::Rtu, 0x04);
        let resp04 = wrap_rtu(vec![1, 0x04, 4, 0x12, 0x34, 0x56, 0x78]);
        let p04 = parse_modbus_response(&r04, "", None, &resp04, 4);
        assert_eq!(p04.status, ModbusTxnStatus::Ok);
        assert_eq!(p04.registers.unwrap(), vec![0x1234, 0x5678]);

        // FC05 Write Single Coil
        let mut r05 = base_req(ModbusProtocol::Rtu, 0x05);
        r05.coils = vec![true];
        let (tx, _, _) = build_modbus_request(&r05).unwrap();
        assert_eq!(&tx[4..6], &[0xFF, 0x00]);
        assert_eq!(expected_modbus_response_len(&r05, &tx[..2]), Some(8));
        let p05 = parse_modbus_response(&r05, "", None, &tx, 2);
        assert_eq!(p05.status, ModbusTxnStatus::Ok);
        assert_eq!(p05.coils.unwrap(), vec![true]);

        // FC06 Write Single Register
        let mut r06 = base_req(ModbusProtocol::Rtu, 0x06);
        r06.values = vec![0xABCD];
        let (tx, _, _) = build_modbus_request(&r06).unwrap();
        assert_eq!(expected_modbus_response_len(&r06, &tx[..2]), Some(8));
        let p06 = parse_modbus_response(&r06, "", None, &tx, 2);
        assert_eq!(p06.status, ModbusTxnStatus::Ok);
        assert_eq!(p06.registers.unwrap(), vec![0xABCD]);

        // FC0F Write Multiple Coils
        let mut r0f = base_req(ModbusProtocol::Rtu, 0x0F);
        r0f.quantity = 0; // auto from coils.len()
        r0f.coils = vec![true, false, true, true, false, false, false, false, true];
        let (tx, _, _) = build_modbus_request(&r0f).unwrap();
        assert_eq!(tx[6], 2); // 2 bytes
        assert_eq!(tx[7], 0b0000_1101);
        assert_eq!(tx[8], 0b0000_0001);
        let resp0f = wrap_rtu(vec![1, 0x0F, 0x00, 0x10, 0x00, 0x09]);
        assert_eq!(expected_modbus_response_len(&r0f, &resp0f[..2]), Some(8));
        let p0f = parse_modbus_response(&r0f, "", None, &resp0f, 3);
        assert_eq!(p0f.status, ModbusTxnStatus::Ok);

        // FC10 Write Multiple Registers
        let mut r10 = base_req(ModbusProtocol::Rtu, 0x10);
        r10.quantity = 2;
        r10.values = vec![0x0011, 0x0022];
        let (tx, _, _) = build_modbus_request(&r10).unwrap();
        assert_eq!(tx[6], 4);
        assert_eq!(&tx[7..11], &[0x00, 0x11, 0x00, 0x22]);
        let resp10 = wrap_rtu(vec![1, 0x10, 0x00, 0x10, 0x00, 0x02]);
        assert_eq!(expected_modbus_response_len(&r10, &resp10[..2]), Some(8));
        let p10 = parse_modbus_response(&r10, "", None, &resp10, 3);
        assert_eq!(p10.status, ModbusTxnStatus::Ok);
    }

    #[test]
    fn builds_and_parses_tcp_mbap_and_detects_errors() {
        let req = base_req(ModbusProtocol::Tcp, 0x03);
        let preview = preview_modbus_request(&req).unwrap();
        assert_eq!(preview.tx_bytes.len(), 12);
        assert_eq!(&preview.tx_bytes[0..6], &[0x12, 0x34, 0x00, 0x00, 0x00, 0x06]);

        // Valid TCP FC03 response
        let resp = wrap_tcp(0x1234, 1, &[0x03, 4, 0x00, 0x01, 0x00, 0x02]);
        assert_eq!(expected_modbus_response_len(&req, &resp[..6]), Some(13));
        let ok = parse_modbus_response(&req, &preview.tx_hex, Some(0x1234), &resp, 7);
        assert_eq!(ok.status, ModbusTxnStatus::Ok);
        assert_eq!(ok.registers.unwrap(), vec![1, 2]);

        // TID mismatch
        let bad_tid = wrap_tcp(0x9999, 1, &[0x03, 4, 0x00, 0x01, 0x00, 0x02]);
        let res_tid = parse_modbus_response(&req, &preview.tx_hex, Some(0x1234), &bad_tid, 7);
        assert_eq!(res_tid.status, ModbusTxnStatus::MbapError);

        // TCP exception frame
        let tcp_exc = wrap_tcp(0x1234, 1, &[0x83, 0x02]);
        assert_eq!(expected_modbus_response_len(&req, &tcp_exc[..6]), Some(9));
        let res_exc = parse_modbus_response(&req, &preview.tx_hex, Some(0x1234), &tcp_exc, 6);
        assert_eq!(res_exc.status, ModbusTxnStatus::Exception);
        assert_eq!(res_exc.exception_code, Some(0x02));
        assert_eq!(res_exc.exception_name.as_deref(), Some("Illegal Data Address"));
    }

    #[test]
    fn rtu_exception_crc_error_timeout_and_validation() {
        let r03 = base_req(ModbusProtocol::Rtu, 0x03);

        // RTU 5-byte exception
        let exc = wrap_rtu(vec![1, 0x83, 0x03]);
        assert_eq!(expected_modbus_response_len(&r03, &exc[..2]), Some(5));
        let res_exc = parse_modbus_response(&r03, "", None, &exc, 1);
        assert_eq!(res_exc.status, ModbusTxnStatus::Exception);
        assert_eq!(res_exc.exception_code, Some(0x03));

        // Bad CRC
        let mut bad_crc = exc.clone();
        bad_crc[4] ^= 0xFF;
        assert_eq!(
            parse_modbus_response(&r03, "", None, &bad_crc, 1).status,
            ModbusTxnStatus::CrcError
        );

        // Timeout (empty rx)
        assert_eq!(
            parse_modbus_response(&r03, "", None, &[], 500).status,
            ModbusTxnStatus::Timeout
        );

        // Invalid config checks
        let mut bad_qty = base_req(ModbusProtocol::Rtu, 0x03);
        bad_qty.quantity = 126;
        assert!(build_modbus_request(&bad_qty).is_err());

        let mut bad_fc = base_req(ModbusProtocol::Rtu, 0x42);
        bad_fc.quantity = 1;
        assert!(build_modbus_request(&bad_fc).is_err());
    }
}
