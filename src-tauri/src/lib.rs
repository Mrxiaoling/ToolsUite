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
use crate::tools::serial::commands::{
    serial_connect, serial_delete_auto_reply, serial_delete_frame_template, serial_delete_preset,
    serial_delete_quick_send_group, serial_delete_script, serial_disconnect,
    serial_disconnect_tcp_client, serial_export_frames, serial_list_auto_replies,
    serial_list_frame_templates, serial_list_ports, serial_list_presets,
    serial_list_quick_send_groups, serial_list_scripts, serial_modbus_preview,
    serial_modbus_transact, serial_save_auto_reply, serial_save_frame_template, serial_save_preset,
    serial_save_quick_send_group, serial_save_script, serial_send, serial_set_signals,
    serial_start_file_send, serial_start_recording, serial_stop_file_send, serial_stop_recording,
    serial_update_parser, waveform_export_csv, waveform_export_png,
};
use crate::tools::serial::session::SerialSessionManager;
use crate::tools::unite::file_io::{tu_read_text_file, tu_write_text_file};
use crate::tools::unite::hex_convert::tu_convert_hex_value;
use crate::tools::unite::ip_port::{
    tu_inspect_local_ports, tu_kill_process, tu_lookup_ip_address, tu_scan_ip_range,
    tu_scan_tcp_ports,
};
use crate::tools::unite::loopback_test::{
    shutdown_loopback, tu_loopback_disconnect, tu_loopback_is_connected, tu_loopback_list_ports,
    tu_loopback_read, tu_loopback_serial_open, tu_loopback_tcp_connect, tu_loopback_write,
};
use crate::tools::unite::ws_server::{
    shutdown_ws_server, tu_ws_get_clients, tu_ws_is_running, tu_ws_send_message,
    tu_ws_start_server, tu_ws_stop_server,
};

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
            let serial_manager = Arc::new(SerialSessionManager::new());
            app.manage(AppState::new(storage, rtt_manager, serial_manager));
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
            serial_list_ports,
            serial_connect,
            serial_disconnect,
            serial_send,
            serial_set_signals,
            serial_update_parser,
            serial_disconnect_tcp_client,
            serial_start_recording,
            serial_stop_recording,
            serial_export_frames,
            serial_list_presets,
            serial_save_preset,
            serial_delete_preset,
            serial_list_quick_send_groups,
            serial_save_quick_send_group,
            serial_delete_quick_send_group,
            serial_list_auto_replies,
            serial_save_auto_reply,
            serial_delete_auto_reply,
            serial_list_scripts,
            serial_save_script,
            serial_delete_script,
            serial_list_frame_templates,
            serial_save_frame_template,
            serial_delete_frame_template,
            serial_start_file_send,
            serial_stop_file_send,
            serial_modbus_preview,
            serial_modbus_transact,
            waveform_export_csv,
            waveform_export_png,
            tu_convert_hex_value,
            tu_inspect_local_ports,
            tu_kill_process,
            tu_scan_ip_range,
            tu_scan_tcp_ports,
            tu_lookup_ip_address,
            tu_ws_start_server,
            tu_ws_stop_server,
            tu_ws_send_message,
            tu_ws_get_clients,
            tu_ws_is_running,
            tu_loopback_list_ports,
            tu_loopback_serial_open,
            tu_loopback_tcp_connect,
            tu_loopback_disconnect,
            tu_loopback_write,
            tu_loopback_read,
            tu_loopback_is_connected,
            tu_read_text_file,
            tu_write_text_file,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            shutdown_loopback();
            let managers = app_handle.try_state::<AppState>().map(|state| {
                (
                    Arc::clone(&state.rtt_manager),
                    Arc::clone(&state.serial_manager),
                )
            });
            tauri::async_runtime::block_on(async move {
                shutdown_ws_server().await;
                if let Some((rtt_manager, serial_manager)) = managers {
                    rtt_manager.disconnect_all().await;
                    serial_manager.disconnect_all().await;
                }
            });
        }
    });
}
