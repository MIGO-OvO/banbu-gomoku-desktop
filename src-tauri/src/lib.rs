mod capture;
mod capture_osd;
mod engine;
mod fs_commands;
mod platform;

use capture::{capture_list_windows, capture_screen_image, capture_window_image};

use engine::katago::{
    desktop_hardware_info, kata_diag, kata_import_model, kata_list_models, kata_prepare,
    kata_probe, kata_read_cfg, kata_remove_model, kata_set_backend, kata_set_profile,
    kata_set_rule, kata_start, kata_start_zz, kata_stop, kata_write, kata_write_cfg,
    shutdown_katago, KataGoState,
};
use engine::rapfi::{rapfi_cancel, rapfi_probe, rapfi_search, rapfi_start, rapfi_stop, RapfiState};
use fs_commands::{read_local_file_bytes, write_local_file_bytes, write_local_file_text};
use tauri::{Manager, RunEvent};
use tauri_plugin_window_state::StateFlags;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(KataGoState::new())
        .manage(RapfiState::new())
        .setup(|app| {
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                let _ = engine::hardware::probe_hardware();
                let _ = engine::katago::prewarm_work_dir(&handle);
            });
            Ok(())
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                // The main window is frameless (tauri.conf.json: decorations = false) and draws
                // its own title bar. Never save/restore decorations: a state file written by an
                // older build with native chrome would call set_decorations(true) on launch and
                // stack the window's own caption bar on top of the in-app title bar.
                .with_state_flags(StateFlags::all() & !StateFlags::DECORATIONS)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            rapfi_probe,
            rapfi_start,
            rapfi_search,
            rapfi_cancel,
            rapfi_stop,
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
            capture_list_windows,
            capture_window_image,
            capture_screen_image,
            capture::capture_is_elevated,
            capture_osd::capture_osd,
            read_local_file_bytes,
            write_local_file_text,
            write_local_file_bytes,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Banbu Gomoku Desktop");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            tauri::async_runtime::block_on(app_handle.state::<RapfiState>().stop());
            tauri::async_runtime::block_on(shutdown_katago(app_handle));
        }
    });
}
