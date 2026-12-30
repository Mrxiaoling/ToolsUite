use std::sync::Arc;

use tauri::ipc::Channel;
use tauri::State;

use crate::core::error::AppResult;
use crate::core::state::AppState;
use crate::core::storage::default_log_dir;
use crate::tools::rtt::elf::resolve_elf_symbol;
use crate::tools::rtt::recorder::export_rtt_logs;
use crate::tools::rtt::transport::probe_rs_backend;
use crate::tools::rtt::transport::EventSink;
use crate::tools::rtt::types::{
    AppSettings, ChipInfo, ElfSymbolInfo, ExportLogLine, ExportResult, LogFileFormat, ProbeInfo,
    RecordingConfig, RecordingStatus, RttConnectResult, RttPreset, RttStreamEvent,
    RttTransportConfig,
};

#[tauri::command]
pub async fn rtt_list_probes() -> AppResult<Vec<ProbeInfo>> {
    tauri::async_runtime::spawn_blocking(probe_rs_backend::list_probes)
        .await
        .map_err(|e| crate::core::error::AppError::Probe(format!("List probes task failed: {e}")))?
}

#[tauri::command]
pub async fn rtt_search_chips(query: String, limit: Option<usize>) -> AppResult<Vec<ChipInfo>> {
    let effective_limit = limit.unwrap_or(50);
    tauri::async_runtime::spawn_blocking(move || {
        probe_rs_backend::search_chips(&query, effective_limit)
    })
    .await
    .map_err(|e| crate::core::error::AppError::Probe(format!("Search chips task failed: {e}")))?
}

#[tauri::command]
pub async fn rtt_resolve_elf_symbol(
    elf_path: String,
    symbol_name: Option<String>,
) -> AppResult<ElfSymbolInfo> {
    tauri::async_runtime::spawn_blocking(move || {
        resolve_elf_symbol(&elf_path, symbol_name.as_deref())
    })
    .await
    .map_err(|e| crate::core::error::AppError::Elf(format!("ELF resolution task failed: {e}")))?
}

#[tauri::command]
pub async fn rtt_connect(
    state: State<'_, AppState>,
    session_id: String,
    config: RttTransportConfig,
    auto_record: Option<RecordingConfig>,
    on_event: Channel<RttStreamEvent>,
) -> AppResult<RttConnectResult> {
    let sink: EventSink = Arc::new(move |event| {
        let _ = on_event.send(event);
    });
    state
        .rtt_manager
        .connect(session_id, config, auto_record, sink)
        .await
}

#[tauri::command]
pub async fn rtt_disconnect(state: State<'_, AppState>, session_id: String) -> AppResult<()> {
    state.rtt_manager.disconnect(&session_id).await
}

#[tauri::command]
pub async fn rtt_send_down(
    state: State<'_, AppState>,
    session_id: String,
    channel: usize,
    data: Vec<u8>,
) -> AppResult<()> {
    state.rtt_manager.send_down(&session_id, channel, data).await
}

#[tauri::command]
pub async fn rtt_start_recording(
    state: State<'_, AppState>,
    session_id: String,
    config: RecordingConfig,
) -> AppResult<RecordingStatus> {
    state.rtt_manager.start_recording(&session_id, config).await
}

#[tauri::command]
pub async fn rtt_stop_recording(
    state: State<'_, AppState>,
    session_id: String,
) -> AppResult<RecordingStatus> {
    state.rtt_manager.stop_recording(&session_id).await
}

#[tauri::command]
pub async fn rtt_export_logs(
    path: String,
    lines: Vec<ExportLogLine>,
    format: LogFileFormat,
    include_timestamp: bool,
    strip_ansi: bool,
) -> AppResult<ExportResult> {
    tauri::async_runtime::spawn_blocking(move || {
        export_rtt_logs(&path, &lines, format, include_timestamp, strip_ansi)
    })
    .await
    .map_err(|e| crate::core::error::AppError::Io(format!("Export task failed: {e}")))?
}

#[tauri::command]
pub fn rtt_list_presets(state: State<'_, AppState>) -> AppResult<Vec<RttPreset>> {
    state.storage.load_presets()
}

#[tauri::command]
pub fn rtt_save_preset(state: State<'_, AppState>, preset: RttPreset) -> AppResult<Vec<RttPreset>> {
    state.storage.save_preset(preset)
}

#[tauri::command]
pub fn rtt_delete_preset(state: State<'_, AppState>, id: String) -> AppResult<Vec<RttPreset>> {
    state.storage.delete_preset(&id)
}

#[tauri::command]
pub fn app_get_default_log_dir() -> AppResult<String> {
    Ok(default_log_dir().to_string_lossy().into_owned())
}

#[tauri::command]
pub fn app_load_settings(state: State<'_, AppState>) -> AppResult<AppSettings> {
    state.storage.load_settings()
}

#[tauri::command]
pub fn app_save_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> AppResult<AppSettings> {
    state.storage.save_settings(settings)
}
