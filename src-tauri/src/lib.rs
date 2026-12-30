pub mod core;
pub mod tools;

use std::sync::Arc;

use tauri::Manager;
use tracing_subscriber::EnvFilter;

use crate::core::state::AppState;
use crate::core::storage::StorageService;
use crate::tools::bin::commands::{
    bin_convert_hex_to_bin, bin_delete_merge_preset, bin_delete_split_preset,
    bin_delete_struct_template, bin_execute_merge, bin_execute_split, bin_export_c_array,
    bin_extract_range, bin_extract_strings, bin_inspect_file, bin_list_merge_presets,
    bin_list_split_presets, bin_list_struct_templates, bin_parse_struct, bin_preview_merge,
    bin_preview_split, bin_read_slice, bin_save_merge_preset, bin_save_split_preset,
    bin_save_struct_template, bin_search_bytes,
};
use crate::tools::rtt::commands::{
    app_get_default_log_dir, app_load_settings, app_save_settings, rtt_connect, rtt_delete_preset,
    rtt_disconnect, rtt_export_logs, rtt_list_presets, rtt_list_probes, rtt_resolve_elf_symbol,
    rtt_save_preset, rtt_search_chips, rtt_send_down, rtt_start_recording, rtt_stop_recording,
};
use crate::tools::rtt::session::RttSessionManager;

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,embedded_utils_lib=debug"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("EmbeddedUtils"));
            let storage = StorageService::new(config_dir)
                .map_err(|e| Box::<dyn std::error::Error>::from(e.to_string()))?;
            let rtt_manager = Arc::new(RttSessionManager::new());
            app.manage(AppState::new(storage, rtt_manager));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            rtt_list_probes,
            rtt_search_chips,
            rtt_resolve_elf_symbol,
            rtt_connect,
            rtt_disconnect,
            rtt_send_down,
            rtt_start_recording,
            rtt_stop_recording,
            rtt_export_logs,
            rtt_list_presets,
            rtt_save_preset,
            rtt_delete_preset,
            app_get_default_log_dir,
            app_load_settings,
            app_save_settings,
            bin_inspect_file,
            bin_read_slice,
            bin_search_bytes,
            bin_extract_strings,
            bin_parse_struct,
            bin_convert_hex_to_bin,
            bin_extract_range,
            bin_export_c_array,
            bin_preview_merge,
            bin_execute_merge,
            bin_list_merge_presets,
            bin_save_merge_preset,
            bin_delete_merge_preset,
            bin_preview_split,
            bin_execute_split,
            bin_list_split_presets,
            bin_save_split_preset,
            bin_delete_split_preset,
            bin_list_struct_templates,
            bin_save_struct_template,
            bin_delete_struct_template,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            if let Some(state) = app_handle.try_state::<AppState>() {
                let manager = Arc::clone(&state.rtt_manager);
                tauri::async_runtime::block_on(async move {
                    manager.disconnect_all().await;
                });
            }
        }
    });
}
