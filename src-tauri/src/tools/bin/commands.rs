use tauri::State;

use crate::core::error::{AppError, AppResult};
use crate::core::state::AppState;
use crate::tools::bin::export_c::export_c_array;
use crate::tools::bin::ihex::convert_hex_to_bin;
use crate::tools::bin::inspect::{extract_strings, inspect_file, read_slice, search_bytes};
use crate::tools::bin::merge::{execute_merge, preview_merge};
use crate::tools::bin::split::{execute_split, extract_range, preview_split};
use crate::tools::bin::struct_parser::{builtin_struct_templates, parse_struct};
use crate::tools::bin::types::{
    BinFileSummary, BinMergePreset, BinSearchMatch, BinSearchRequest, BinSliceResponse,
    BinSplitPreset, ExportCArrayRequest, ExportCArrayResult, ExtractRangeResult,
    ExtractedString, HexToBinResult, MergeExecuteResult, MergePlanRequest, MergePreviewResult,
    ParsedStructResult, SplitExecuteResult, SplitPlanRequest, SplitPreviewResult, StructTemplate,
};

fn merge_struct_templates(user_templates: Vec<StructTemplate>) -> Vec<StructTemplate> {
    let mut all = builtin_struct_templates();
    let builtin_ids: Vec<String> = all.iter().map(|t| t.id.clone()).collect();
    for t in user_templates {
        if !builtin_ids.contains(&t.id) {
            all.push(t);
        }
    }
    all
}

fn is_builtin_template_id(id: &str) -> bool {
    builtin_struct_templates().iter().any(|t| t.id == id)
}

#[tauri::command]
pub async fn bin_inspect_file(path: String, fill_byte: Option<u8>) -> AppResult<BinFileSummary> {
    tauri::async_runtime::spawn_blocking(move || inspect_file(&path, fill_byte))
        .await
        .map_err(|e| AppError::Io(format!("Inspect file task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_read_slice(
    path: String,
    offset: u64,
    length: u32,
    fill_byte: Option<u8>,
) -> AppResult<BinSliceResponse> {
    tauri::async_runtime::spawn_blocking(move || read_slice(&path, offset, length, fill_byte))
        .await
        .map_err(|e| AppError::Io(format!("Read slice task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_search_bytes(request: BinSearchRequest) -> AppResult<Vec<BinSearchMatch>> {
    tauri::async_runtime::spawn_blocking(move || search_bytes(&request))
        .await
        .map_err(|e| AppError::Io(format!("Search bytes task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_extract_strings(
    path: String,
    min_len: Option<usize>,
    limit: Option<usize>,
    fill_byte: Option<u8>,
) -> AppResult<Vec<ExtractedString>> {
    tauri::async_runtime::spawn_blocking(move || extract_strings(&path, min_len, limit, fill_byte))
        .await
        .map_err(|e| AppError::Io(format!("Extract strings task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_parse_struct(
    path: String,
    template: StructTemplate,
    override_offset: Option<u64>,
    fill_byte: Option<u8>,
) -> AppResult<ParsedStructResult> {
    tauri::async_runtime::spawn_blocking(move || {
        parse_struct(&path, &template, override_offset, fill_byte)
    })
    .await
    .map_err(|e| AppError::Io(format!("Parse struct task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_convert_hex_to_bin(
    hex_path: String,
    output_path: String,
    fill_byte: Option<u8>,
) -> AppResult<HexToBinResult> {
    tauri::async_runtime::spawn_blocking(move || {
        convert_hex_to_bin(&hex_path, &output_path, fill_byte.unwrap_or(0xFF))
    })
    .await
    .map_err(|e| AppError::Io(format!("Convert HEX to BIN task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_extract_range(
    path: String,
    offset: u64,
    length: u64,
    output_path: String,
    fill_byte: Option<u8>,
) -> AppResult<ExtractRangeResult> {
    tauri::async_runtime::spawn_blocking(move || {
        extract_range(&path, offset, length, &output_path, fill_byte)
    })
    .await
    .map_err(|e| AppError::Io(format!("Extract range task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_export_c_array(request: ExportCArrayRequest) -> AppResult<ExportCArrayResult> {
    tauri::async_runtime::spawn_blocking(move || export_c_array(&request))
        .await
        .map_err(|e| AppError::Io(format!("Export C array task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_preview_merge(request: MergePlanRequest) -> AppResult<MergePreviewResult> {
    tauri::async_runtime::spawn_blocking(move || preview_merge(&request))
        .await
        .map_err(|e| AppError::Io(format!("Preview merge task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_execute_merge(
    request: MergePlanRequest,
    output_path: String,
) -> AppResult<MergeExecuteResult> {
    tauri::async_runtime::spawn_blocking(move || execute_merge(&request, &output_path))
        .await
        .map_err(|e| AppError::Io(format!("Execute merge task failed: {e}")))?
}

#[tauri::command]
pub fn bin_list_merge_presets(state: State<'_, AppState>) -> AppResult<Vec<BinMergePreset>> {
    state.storage.load_bin_merge_presets()
}

#[tauri::command]
pub fn bin_save_merge_preset(
    state: State<'_, AppState>,
    preset: BinMergePreset,
) -> AppResult<Vec<BinMergePreset>> {
    state.storage.save_bin_merge_preset(preset)
}

#[tauri::command]
pub fn bin_delete_merge_preset(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<BinMergePreset>> {
    state.storage.delete_bin_merge_preset(&id)
}

#[tauri::command]
pub async fn bin_preview_split(request: SplitPlanRequest) -> AppResult<SplitPreviewResult> {
    tauri::async_runtime::spawn_blocking(move || preview_split(&request))
        .await
        .map_err(|e| AppError::Io(format!("Preview split task failed: {e}")))?
}

#[tauri::command]
pub async fn bin_execute_split(
    request: SplitPlanRequest,
    output_dir: String,
) -> AppResult<SplitExecuteResult> {
    tauri::async_runtime::spawn_blocking(move || execute_split(&request, &output_dir))
        .await
        .map_err(|e| AppError::Io(format!("Execute split task failed: {e}")))?
}

#[tauri::command]
pub fn bin_list_split_presets(state: State<'_, AppState>) -> AppResult<Vec<BinSplitPreset>> {
    state.storage.load_bin_split_presets()
}

#[tauri::command]
pub fn bin_save_split_preset(
    state: State<'_, AppState>,
    preset: BinSplitPreset,
) -> AppResult<Vec<BinSplitPreset>> {
    state.storage.save_bin_split_preset(preset)
}

#[tauri::command]
pub fn bin_delete_split_preset(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<BinSplitPreset>> {
    state.storage.delete_bin_split_preset(&id)
}

#[tauri::command]
pub fn bin_list_struct_templates(state: State<'_, AppState>) -> AppResult<Vec<StructTemplate>> {
    let saved = state.storage.load_bin_struct_templates()?;
    Ok(merge_struct_templates(saved))
}

#[tauri::command]
pub fn bin_save_struct_template(
    state: State<'_, AppState>,
    mut template: StructTemplate,
) -> AppResult<Vec<StructTemplate>> {
    if is_builtin_template_id(&template.id) {
        return Err(AppError::InvalidConfig(format!(
            "cannot overwrite built-in template '{}'",
            template.id
        )));
    }
    template.builtin = false;
    let saved = state.storage.save_bin_struct_template(template)?;
    Ok(merge_struct_templates(saved))
}

#[tauri::command]
pub fn bin_delete_struct_template(
    state: State<'_, AppState>,
    id: String,
) -> AppResult<Vec<StructTemplate>> {
    if is_builtin_template_id(&id) {
        return Err(AppError::InvalidConfig(format!(
            "cannot delete built-in template '{id}'"
        )));
    }
    let saved = state.storage.delete_bin_struct_template(&id)?;
    Ok(merge_struct_templates(saved))
}
