use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Runtime,
};

use crate::shortcuts::ShortcutManager;
use crate::sidecar::SidecarManager;
use crate::windows::{hide_assistant, show_assistant, toggle_assistant};

static PAUSED_STATE: AtomicBool = AtomicBool::new(false);

pub struct TrayPauseHandle<R: Runtime = tauri::Wry>(pub CheckMenuItem<R>);

pub fn set_tray_paused(app: &AppHandle, paused: bool) {
    PAUSED_STATE.store(paused, Ordering::SeqCst);
    if let Some(handle) = app.try_state::<TrayPauseHandle<tauri::Wry>>() {
        let _ = handle.0.set_checked(paused);
    }
}

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let open_item = MenuItem::with_id(app, "tray_open", "Open Assistant", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let hide_item = MenuItem::with_id(app, "tray_hide", "Hide Window", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let pause_item = CheckMenuItem::with_id(
        app,
        "tray_pause",
        "Pause Background Service",
        true,
        false,
        None::<&str>,
    )
    .map_err(|e| e.to_string())?;
    let settings_item = MenuItem::with_id(app, "tray_settings", "Settings", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let separator = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "tray_quit", "Quit Assistant", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(
        app,
        &[
            &open_item,
            &hide_item,
            &pause_item,
            &settings_item,
            &separator,
            &quit_item,
        ],
    )
    .map_err(|e| e.to_string())?;

    let pause_clone = pause_item.clone();
    app.manage(TrayPauseHandle(pause_item));

    let mut builder = TrayIconBuilder::with_id("assistant-tray")
        .tooltip("Universal AI Assistant — Running in background")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "tray_open" => {
                let _ = show_assistant(app);
            }
            "tray_hide" => {
                let _ = hide_assistant(app);
            }
            "tray_pause" => {
                let next_paused = !PAUSED_STATE.load(Ordering::SeqCst);
                PAUSED_STATE.store(next_paused, Ordering::SeqCst);
                let _ = pause_clone.set_checked(next_paused);
                let shortcut_mgr = app.state::<ShortcutManager>();
                shortcut_mgr.set_paused(next_paused);
                let _ = app.emit("assistant://background-paused", next_paused);
            }
            "tray_settings" => {
                let _ = show_assistant(app);
                let _ = app.emit("assistant://navigate", "settings");
            }
            "tray_quit" => {
                let sidecar = app.state::<SidecarManager>();
                sidecar.shutdown();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = toggle_assistant(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder
        .build(app)
        .map_err(|e| format!("Failed to build system tray icon: {e}"))?;

    Ok(())
}
