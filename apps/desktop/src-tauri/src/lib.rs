mod autostart;
mod shortcuts;
mod sidecar;
mod tray;
mod windows;

use tauri::{Emitter, Manager, RunEvent};

use shortcuts::{ShortcutManager, DEFAULT_SHORTCUT};
use sidecar::SidecarManager;

#[tauri::command]
fn set_background_paused(
    app: tauri::AppHandle,
    shortcuts: tauri::State<'_, ShortcutManager>,
    paused: bool,
) -> bool {
    shortcuts.set_paused(paused);
    tray::set_tray_paused(&app, paused);
    let _ = app.emit("assistant://background-paused", paused);
    paused
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle, sidecar: tauri::State<'_, SidecarManager>) {
    sidecar.shutdown();
    app.exit(0);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sidecar_manager = SidecarManager::new().expect("failed to allocate backend sidecar port");
    let shortcut_manager = ShortcutManager::new(DEFAULT_SHORTCUT.to_string());

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = windows::show_assistant(app);
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--background"]),
        ))
        .manage(sidecar_manager)
        .manage(shortcut_manager)
        .setup(|app| {
            let handle = app.handle().clone();
            tray::setup_tray(&handle)?;

            let shortcuts = app.state::<ShortcutManager>();
            shortcuts.register_initial(&handle);

            let sidecar = app.state::<SidecarManager>();
            sidecar.start_and_supervise(handle.clone());

            Ok(())
        })
        .on_window_event(|window, event| {
            windows::handle_window_event(window.app_handle(), window.label(), event);
        })
        .invoke_handler(tauri::generate_handler![
            windows::show_window,
            windows::hide_window,
            windows::toggle_window,
            windows::set_always_on_top,
            windows::get_window_state,
            shortcuts::get_shortcut_state,
            shortcuts::update_shortcut,
            autostart::get_autostart_enabled,
            autostart::set_autostart_enabled,
            sidecar::get_backend_connection,
            set_background_paused,
            quit_app
        ])
        .build(tauri::generate_context!())
        .expect("error while building Universal AI Assistant");

    app.run(|app_handle, event| {
        if let RunEvent::Exit = event {
            let sidecar = app_handle.state::<SidecarManager>();
            sidecar.shutdown();
        }
    });
}
