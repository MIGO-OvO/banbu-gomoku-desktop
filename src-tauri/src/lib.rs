mod engine;
mod fs_commands;
mod platform;

use engine::katago::{
    desktop_hardware_info, kata_diag, kata_import_model, kata_list_models, kata_prepare,
    kata_probe, kata_read_cfg, kata_remove_model, kata_set_backend, kata_set_profile,
    kata_set_rule, kata_start, kata_start_zz, kata_stop, kata_write, kata_write_cfg,
    shutdown_katago, KataGoState,
};
use fs_commands::{read_local_file_bytes, write_local_file_bytes, write_local_file_text};
use tauri::RunEvent;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(KataGoState::new())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            kata_probe,
            kata_prepare,
            kata_start,
            kata_start_zz,
            kata_write,
            kata_stop,
            kata_set_profile,
            kata_set_rule,
            kata_set_backend,
            kata_read_cfg,
            kata_write_cfg,
            kata_list_models,
            kata_import_model,
            kata_remove_model,
            kata_diag,
            desktop_hardware_info,
            read_local_file_bytes,
            write_local_file_text,
            write_local_file_bytes,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Banbu Gomoku Desktop");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            tauri::async_runtime::block_on(shutdown_katago(app_handle));
        }
    });
}
