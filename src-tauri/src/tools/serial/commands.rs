use std::fs::{self, File};
use std::io::{BufWriter, Write};
use std::path::Path;

use tauri::ipc::Channel;
use tauri::State;

use crate::core::error::{AppError, AppResult};
use crate::core::state::AppState;
use crate::tools::serial::modbus_master;
use crate::tools::serial::protocol;
use crate::tools::serial::recorder::export_serial_frames;
use crate::tools::serial::transport::uart_backend;
use crate::tools::serial::transport::SerialEventSink;
use crate::tools::serial::types::{
    AutoReplyRule, AutomationScript, FileSendRequest, FrameParserConfig, ModbusPreviewResult,
    ModbusRequest, ModbusTransactionResult, QuickSendGroup, SerialConnectResult,
    SerialExportFrame, SerialExportResult, SerialFrameTemplate, SerialPortInfo, SerialPreset,
    SerialRecordFormat, SerialRecordingConfig, SerialRecordingStatus, SerialStreamEvent,
    SerialTransportConfig,
};

const BUILTIN_SCRIPT_MODBUS_POLL: &str = r#"// Modbus RTU 周期轮询示例
// 每秒发送一次 FC03 读取保持寄存器 (从站 0x01, 起始 0x0000, 数量 4)
const SLAVE = 0x01;
const START_ADDR = 0x0000;
const REG_COUNT = 4;

log('启动 Modbus RTU 轮询脚本', 'info');

for (let round = 1; round <= 10; round++) {
  const payload = [
    SLAVE,
    0x03,
    (START_ADDR >> 8) & 0xff,
    START_ADDR & 0xff,
    (REG_COUNT >> 8) & 0xff,
    REG_COUNT & 0xff,
  ];
  const crc = crc16Modbus(payload);
  const frame = [...payload, crc & 0xff, (crc >> 8) & 0xff];

  log(`第 ${round} 轮 TX: ${bytesToHex(frame)}`, 'info');
  send(frame);

  const rx = await waitFor('01 03 08', 1500);
  if (rx && rx.bytes && rx.bytes.length >= 11) {
    const temp = ((rx.bytes[3] << 8) | rx.bytes[4]) / 10;
    const humi = ((rx.bytes[5] << 8) | rx.bytes[6]) / 10;
    const vbus = (rx.bytes[7] << 8) | rx.bytes[8];
    log(`解析成功: 温度=${temp.toFixed(1)}°C 湿度=${humi.toFixed(1)}% 电压=${vbus}mV`, 'info');
  } else {
    log(`第 ${round} 轮等待响应超时`, 'warn');
  }

  await sleep(1000);
}

log('Modbus RTU 轮询完成', 'info');
"#;

const BUILTIN_SCRIPT_AT_HANDSHAKE: &str = r#"// AT 指令握手产测流程示例
log('开始 AT 设备握手产测...', 'info');

send('AT\r\n');
const okResp = await waitFor('OK', 1500);
if (!okResp) {
  log('握手失败: 未收到 OK 响应', 'error');
  return;
}
log('步骤 1/3: AT 握手通过', 'info');

await sleep(200);
send('AT+VER\r\n');
const verResp = await waitFor('+VER:', 1500);
log(verResp ? `步骤 2/3: 固件版本 -> ${verResp.text.trim()}` : '步骤 2/3: 获取版本超时', verResp ? 'info' : 'warn');

await sleep(200);
send('AT+INFO\r\n');
const infoResp = await waitFor('device', 1500);
log(infoResp ? `步骤 3/3: 设备信息 -> ${infoResp.text.trim()}` : '步骤 3/3: 获取设备信息超时', infoResp ? 'info' : 'warn');

log('AT 产测流程结束', 'info');
"#;

const BUILTIN_SCRIPT_HEARTBEAT: &str = r#"// 周期心跳发送示例
vars.count = (vars.count || 0);
log('启动周期心跳发送 (发送 20 次, 间隔 1000ms)', 'info');

for (let i = 0; i < 20; i++) {
  vars.count += 1;
  const cmd = `PING\r\n`;
  send(cmd);
  const pong = await waitFor('PONG', 800);
  if (pong) {
    log(`心跳 #${vars.count} 收到 PONG`, 'info');
  } else {
    log(`心跳 #${vars.count} 超时未响应`, 'warn');
  }
  await sleep(1000);
}

log('周期心跳任务结束', 'info');
"#;

pub fn builtin_scripts() -> Vec<AutomationScript> {
    vec![
        AutomationScript {
            id: "builtin-modbus-poll".to_string(),
            name: "Modbus RTU 轮询示例".to_string(),
            description: Some("周期发送 FC03 读取保持寄存器并解析温湿度/电压值".to_string()),
            code: BUILTIN_SCRIPT_MODBUS_POLL.to_string(),
            builtin: true,
            updated_at: "builtin".to_string(),
        },
        AutomationScript {
            id: "builtin-at-handshake".to_string(),
            name: "AT 指令握手产测".to_string(),
            description: Some("依次执行 AT / AT+VER / AT+INFO 握手校验".to_string()),
            code: BUILTIN_SCRIPT_AT_HANDSHAKE.to_string(),
            builtin: true,
            updated_at: "builtin".to_string(),
        },
        AutomationScript {
            id: "builtin-heartbeat".to_string(),
            name: "周期心跳发送示例".to_string(),
            description: Some("定时发送 PING 并校验 PONG 心跳回包".to_string()),
            code: BUILTIN_SCRIPT_HEARTBEAT.to_string(),
            builtin: true,
            updated_at: "builtin".to_string(),
        },
    ]
}

fn is_builtin_script_id(id: &str) -> bool {
    builtin_scripts().iter().any(|s| s.id == id)
}

fn is_builtin_frame_template_id(id: &str) -> bool {
    protocol::builtin_frame_templates().iter().any(|t| t.id == id)
}

fn merge_scripts(user_list: Vec<AutomationScript>) -> Vec<AutomationScript> {
    let mut result = builtin_scripts();
    for mut item in user_list {
        if !is_builtin_script_id(&item.id) {
            item.builtin = false;
            result.push(item);
        }
    }
    result
}

fn merge_frame_templates(user_list: Vec<SerialFrameTemplate>) -> Vec<SerialFrameTemplate> {
    let mut result = protocol::builtin_frame_templates();
    for mut item in user_list {
        if !is_builtin_frame_template_id(&item.id) {
            item.builtin = false;
            result.push(item);
        }
    }
    result
}

#[tauri::command]
pub async fn serial_list_ports() -> AppResult<Vec<SerialPortInfo>> {
    tauri::async_runtime::spawn_blocking(uart_backend::list_serial_ports)
        .await
        .map_err(|e| AppError::Serial(format!("List serial ports task failed: {e}")))?
}

#[tauri::command]
pub async fn serial_connect(
    state: State<'_, AppState>,
    session_id: String,
    config: SerialTransportConfig,
    parser_config: FrameParserConfig,
    auto_record: Option<SerialRecordingConfig>,
    on_event: Channel<SerialStreamEvent>,
) -> AppResult<SerialConnectResult> {
    let sink = SerialEventSink::from_channel(on_event);
    state
        .serial_manager
        .connect(session_id, config, parser_config, auto_record, sink)
        .await
}

#[tauri::command]
pub async fn serial_disconnect(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.serial_manager.disconnect(&session_id).await
}

#[tauri::command]
pub async fn serial_send(
    state: State<'_, AppState>,
    session_id: String,
    data: Vec<u8>,
    target_client_id: Option<String>,
) -> AppResult<()> {
    state
        .serial_manager
        .send(&session_id, data, target_client_id)
        .await
}

#[tauri::command]
pub async fn serial_set_signals(
    state: State<'_, AppState>,
    session_id: String,
    dtr: bool,
    rts: bool,
) -> AppResult<()> {
    state.serial_manager.set_signals(&session_id, dtr, rts).await
}

#[tauri::command]
pub async fn serial_update_parser(
    state: State<'_, AppState>,
    session_id: String,
    parser_config: FrameParserConfig,
) -> AppResult<()> {
    state
        .serial_manager
        .update_parser(&session_id, parser_config)
        .await
}

#[tauri::command]
pub async fn serial_disconnect_tcp_client(
    state: State<'_, AppState>,
    session_id: String,
    client_id: String,
) -> AppResult<()> {
    state
        .serial_manager
        .disconnect_tcp_client(&session_id, client_id)
        .await
}

#[tauri::command]
pub async fn serial_start_recording(
    state: State<'_, AppState>,
    session_id: String,
    config: SerialRecordingConfig,
) -> AppResult<SerialRecordingStatus> {
    state
        .serial_manager
        .start_recording(&session_id, config)
        .await
}

#[tauri::command]
pub async fn serial_stop_recording(
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<SerialRecordingStatus> {
    state.serial_manager.stop_recording(&session_id).await
}

#[tauri::command]
pub async fn serial_export_frames(
    path: String,
    frames: Vec<SerialExportFrame>,
    format: SerialRecordFormat,
    include_timestamp: bool,
) -> AppResult<SerialExportResult> {
    tauri::async_runtime::spawn_blocking(move || {
        export_serial_frames(&path, &frames, format, include_timestamp)
    })
    .await
    .map_err(|e| AppError::Io(format!("Serial export task failed: {e}")))?
}

#[tauri::command]
pub fn serial_list_presets(state: State<'_, AppState>) -> AppResult<Vec<SerialPreset>> {
    state.storage.load_serial_presets()
}

#[tauri::command]
pub fn serial_save_preset(
    state: State<'_, AppState>,
    preset: SerialPreset,
) -> AppResult<Vec<SerialPreset>> {
    state.storage.save_serial_preset(preset)
}

#[tauri::command]
pub fn serial_delete_preset(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<SerialPreset>> {
    state.storage.delete_serial_preset(&id)
}

#[tauri::command]
pub fn serial_list_quick_send_groups(state: State<'_, AppState>) -> AppResult<Vec<QuickSendGroup>> {
    state.storage.load_serial_quick_send_groups()
}

#[tauri::command]
pub fn serial_save_quick_send_group(
    state: State<'_, AppState>,
    group: QuickSendGroup,
) -> AppResult<Vec<QuickSendGroup>> {
    state.storage.save_serial_quick_send_group(group)
}

#[tauri::command]
pub fn serial_delete_quick_send_group(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<QuickSendGroup>> {
    state.storage.delete_serial_quick_send_group(&id)
}

#[tauri::command]
pub fn serial_list_auto_replies(state: State<'_, AppState>) -> AppResult<Vec<AutoReplyRule>> {
    state.storage.load_serial_auto_replies()
}

#[tauri::command]
pub fn serial_save_auto_reply(
    state: State<'_, AppState>,
    rule: AutoReplyRule,
) -> AppResult<Vec<AutoReplyRule>> {
    state.storage.save_serial_auto_reply(rule)
}

#[tauri::command]
pub fn serial_delete_auto_reply(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<AutoReplyRule>> {
    state.storage.delete_serial_auto_reply(&id)
}

#[tauri::command]
pub fn serial_list_scripts(state: State<'_, AppState>) -> AppResult<Vec<AutomationScript>> {
    Ok(merge_scripts(state.storage.load_serial_scripts()?))
}

#[tauri::command]
pub fn serial_save_script(
    state: State<'_, AppState>,
    mut script: AutomationScript,
) -> AppResult<Vec<AutomationScript>> {
    if is_builtin_script_id(&script.id) {
        return Err(AppError::InvalidConfig(format!(
            "Cannot overwrite builtin script '{}'",
            script.id
        )));
    }
    script.builtin = false;
    Ok(merge_scripts(state.storage.save_serial_script(script)?))
}

#[tauri::command]
pub fn serial_delete_script(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<AutomationScript>> {
    if is_builtin_script_id(&id) {
        return Err(AppError::InvalidConfig(format!(
            "Cannot delete builtin script '{id}'"
        )));
    }
    Ok(merge_scripts(state.storage.delete_serial_script(&id)?))
}

#[tauri::command]
pub fn serial_list_frame_templates(
    state: State<'_, AppState>,
) -> AppResult<Vec<SerialFrameTemplate>> {
    Ok(merge_frame_templates(
        state.storage.load_serial_frame_templates()?,
    ))
}

#[tauri::command]
pub fn serial_save_frame_template(
    state: State<'_, AppState>,
    mut template: SerialFrameTemplate,
) -> AppResult<Vec<SerialFrameTemplate>> {
    if is_builtin_frame_template_id(&template.id) {
        return Err(AppError::InvalidConfig(format!(
            "Cannot overwrite builtin frame template '{}'",
            template.id
        )));
    }
    template.builtin = false;
    Ok(merge_frame_templates(
        state.storage.save_serial_frame_template(template)?,
    ))
}

#[tauri::command]
pub fn serial_delete_frame_template(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<SerialFrameTemplate>> {
    if is_builtin_frame_template_id(&id) {
        return Err(AppError::InvalidConfig(format!(
            "Cannot delete builtin frame template '{id}'"
        )));
    }
    Ok(merge_frame_templates(
        state.storage.delete_serial_frame_template(&id)?,
    ))
}

#[tauri::command]
pub async fn serial_start_file_send(
    state: State<'_, AppState>,
    request: FileSendRequest,
) -> AppResult<()> {
    state.serial_manager.start_file_send(request).await
}

#[tauri::command]
pub async fn serial_stop_file_send(
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<()> {
    state.serial_manager.stop_file_send(&session_id).await
}

#[tauri::command]
pub fn serial_modbus_preview(request: ModbusRequest) -> AppResult<ModbusPreviewResult> {
    modbus_master::preview_modbus_request(&request)
}

#[tauri::command]
pub async fn serial_modbus_transact(
    state: State<'_, AppState>,
    session_id: String,
    request: ModbusRequest,
    target_client_id: Option<String>,
) -> AppResult<ModbusTransactionResult> {
    state
        .serial_manager
        .modbus_transact(&session_id, request, target_client_id)
        .await
}

fn escape_csv_cell(value: &str) -> String {
    if value.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", value.replace('"', "\"\""))
    } else {
        value.to_string()
    }
}

fn write_waveform_csv(
    path: &str,
    headers: &[String],
    rows: &[Vec<f64>],
    timestamps_ms: Option<&[u64]>,
) -> AppResult<u64> {
    let target = Path::new(path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    let file = File::create(target)?;
    let mut writer = BufWriter::new(file);
    let mut bytes_written: u64 = 0;

    let mut header_cells = Vec::with_capacity(headers.len() + usize::from(timestamps_ms.is_some()));
    if timestamps_ms.is_some() {
        header_cells.push("timestamp_ms".to_string());
    }
    for h in headers {
        header_cells.push(escape_csv_cell(h));
    }
    let header_line = format!("{}\n", header_cells.join(","));
    writer.write_all(header_line.as_bytes())?;
    bytes_written += header_line.len() as u64;

    for (idx, row) in rows.iter().enumerate() {
        let mut line = String::with_capacity(64);
        if let Some(ts) = timestamps_ms {
            if let Some(t) = ts.get(idx) {
                line.push_str(&t.to_string());
            }
            if !row.is_empty() {
                line.push(',');
            }
        }
        for (c_idx, val) in row.iter().enumerate() {
            if c_idx > 0 {
                line.push(',');
            }
            if val.is_finite() {
                line.push_str(&val.to_string());
            }
        }
        line.push('\n');
        writer.write_all(line.as_bytes())?;
        bytes_written += line.len() as u64;
    }

    writer.flush()?;
    Ok(bytes_written)
}

fn decode_base64(input: &str) -> AppResult<Vec<u8>> {
    fn val(b: u8) -> Option<u8> {
        match b {
            b'A'..=b'Z' => Some(b - b'A'),
            b'a'..=b'z' => Some(b - b'a' + 26),
            b'0'..=b'9' => Some(b - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let cleaned: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if cleaned.is_empty() {
        return Ok(Vec::new());
    }
    if cleaned.len() % 4 != 0 {
        return Err(AppError::InvalidConfig(
            "Invalid base64 length (must be multiple of 4)".to_string(),
        ));
    }

    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for (chunk_idx, chunk) in cleaned.chunks_exact(4).enumerate() {
        let a = val(chunk[0]).ok_or_else(|| {
            AppError::InvalidConfig(format!("Invalid base64 byte at offset {}", chunk_idx * 4))
        })?;
        let b = val(chunk[1]).ok_or_else(|| {
            AppError::InvalidConfig(format!("Invalid base64 byte at offset {}", chunk_idx * 4 + 1))
        })?;
        out.push((a << 2) | (b >> 4));

        if chunk[2] != b'=' {
            let c = val(chunk[2]).ok_or_else(|| {
                AppError::InvalidConfig(format!("Invalid base64 byte at offset {}", chunk_idx * 4 + 2))
            })?;
            out.push((b << 4) | (c >> 2));
            if chunk[3] != b'=' {
                let d = val(chunk[3]).ok_or_else(|| {
                    AppError::InvalidConfig(format!(
                        "Invalid base64 byte at offset {}",
                        chunk_idx * 4 + 3
                    ))
                })?;
                out.push((c << 6) | d);
            }
        } else if chunk[3] != b'=' {
            return Err(AppError::InvalidConfig(
                "Invalid base64 padding".to_string(),
            ));
        }
    }
    Ok(out)
}

fn write_waveform_png(path: &str, base64_png: &str) -> AppResult<u64> {
    let trimmed = base64_png.trim();
    let raw_b64 = if let Some(pos) = trimmed.find("base64,") {
        &trimmed[pos + "base64,".len()..]
    } else {
        trimmed
    };
    let bytes = decode_base64(raw_b64)?;
    if bytes.is_empty() {
        return Err(AppError::InvalidConfig("PNG payload is empty".to_string()));
    }
    let target = Path::new(path);
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }
    fs::write(target, &bytes)?;
    Ok(bytes.len() as u64)
}

#[tauri::command]
pub async fn waveform_export_csv(
    path: String,
    headers: Vec<String>,
    rows: Vec<Vec<f64>>,
    timestamps_ms: Option<Vec<u64>>,
) -> AppResult<u64> {
    tauri::async_runtime::spawn_blocking(move || {
        write_waveform_csv(&path, &headers, &rows, timestamps_ms.as_deref())
    })
    .await
    .map_err(|e| AppError::Io(format!("Waveform CSV export task failed: {e}")))?
}

#[tauri::command]
pub async fn waveform_export_png(path: String, base64_png: String) -> AppResult<u64> {
    tauri::async_runtime::spawn_blocking(move || write_waveform_png(&path, &base64_png))
        .await
        .map_err(|e| AppError::Io(format!("Waveform PNG export task failed: {e}")))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waveform_csv_and_png_export_work() {
        let dir = tempfile::tempdir().unwrap();
        let csv_path = dir.path().join("wave.csv");
        let written = write_waveform_csv(
            csv_path.to_str().unwrap(),
            &["CH,1".to_string(), "CH2".to_string()],
            &[vec![1.5, 2.0], vec![f64::NAN, -3.25]],
            Some(&[100, 120]),
        )
        .unwrap();
        assert!(written > 0);
        let content = fs::read_to_string(&csv_path).unwrap();
        assert_eq!(
            content,
            "timestamp_ms,\"CH,1\",CH2\n100,1.5,2\n120,,-3.25\n"
        );

        let png_path = dir.path().join("wave.png");
        let sample = "data:image/png;base64,iVBORw0KGgo=";
        let png_bytes = write_waveform_png(png_path.to_str().unwrap(), sample).unwrap();
        assert_eq!(png_bytes, 8);
        assert_eq!(
            fs::read(&png_path).unwrap(),
            b"\x89PNG\r\n\x1a\n"
        );
    }
}
