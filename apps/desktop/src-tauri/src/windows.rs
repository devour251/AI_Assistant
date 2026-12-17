use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WindowEvent};

pub const ASSISTANT_WINDOW_LABEL: &str = "assistant";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowStatePayload {
    pub visible: bool,
    pub always_on_top: bool,
}

pub fn get_assistant_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(ASSISTANT_WINDOW_LABEL)
}

pub fn show_assistant(app: &AppHandle) -> Result<(), String> {
    let win = get_assistant_window(app).ok_or_else(|| "Assistant window not found".to_string())?;
    win.show().map_err(|e| format!("Failed to show window: {e}"))?;
    win.unminimize().map_err(|e| format!("Failed to unminimize window: {e}"))?;
    win.set_focus().map_err(|e| format!("Failed to focus window: {e}"))?;
    let _ = app.emit("assistant://visibility", true);
    Ok(())
}

pub fn hide_assistant(app: &AppHandle) -> Result<(), String> {
    let win = get_assistant_window(app).ok_or_else(|| "Assistant window not found".to_string())?;
    win.hide().map_err(|e| format!("Failed to hide window: {e}"))?;
    let _ = app.emit("assistant://visibility", false);
    Ok(())
}

pub fn toggle_assistant(app: &AppHandle) -> Result<bool, String> {
    let win = get_assistant_window(app).ok_or_else(|| "Assistant window not found".to_string())?;
    let is_visible = win.is_visible().unwrap_or(false);
    if is_visible {
        hide_assistant(app)?;
        Ok(false)
    } else {
        show_assistant(app)?;
        Ok(true)
    }
}

/// Intercept window close requests so closing hides the window to the tray
/// while keeping the background Python service and hotkey active.
pub fn handle_window_event(app: &AppHandle, label: &str, event: &WindowEvent) {
    if label != ASSISTANT_WINDOW_LABEL {
        return;
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        api.prevent_close();
        let _ = hide_assistant(app);
    }
}

#[tauri::command]
pub fn show_window(app: AppHandle) -> Result<(), String> {
    show_assistant(&app)
}

#[tauri::command]
pub fn hide_window(app: AppHandle) -> Result<(), String> {
    hide_assistant(&app)
}

#[tauri::command]
pub fn toggle_window(app: AppHandle) -> Result<bool, String> {
    toggle_assistant(&app)
}

#[tauri::command]
pub fn set_always_on_top(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let win = get_assistant_window(&app).ok_or_else(|| "Assistant window not found".to_string())?;
    win.set_always_on_top(enabled)
        .map_err(|e| format!("Failed to update always-on-top: {e}"))?;
    Ok(enabled)
}

#[tauri::command]
pub fn get_window_state(app: AppHandle) -> Result<WindowStatePayload, String> {
    let win = get_assistant_window(&app).ok_or_else(|| "Assistant window not found".to_string())?;
    Ok(WindowStatePayload {
        visible: win.is_visible().unwrap_or(true),
        always_on_top: win.is_always_on_top().unwrap_or(true),
    })
}
