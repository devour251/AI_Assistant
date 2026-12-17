use std::sync::{Arc, Mutex};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::windows::toggle_assistant;

pub const DEFAULT_SHORTCUT: &str = "CommandOrControl+Shift+Space";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutState {
    pub shortcut: String,
    pub active: bool,
    pub paused: bool,
    pub last_error: Option<String>,
}

pub struct ShortcutManager {
    inner: Arc<Mutex<ShortcutState>>,
}

impl ShortcutManager {
    pub fn new(initial_shortcut: String) -> Self {
        Self {
            inner: Arc::new(Mutex::new(ShortcutState {
                shortcut: initial_shortcut,
                active: false,
                paused: false,
                last_error: None,
            })),
        }
    }

    pub fn snapshot(&self) -> ShortcutState {
        self.inner
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or(ShortcutState {
                shortcut: DEFAULT_SHORTCUT.to_string(),
                active: false,
                paused: false,
                last_error: Some("Failed to lock shortcut state".to_string()),
            })
    }

    pub fn register_initial<R: Runtime>(&self, app: &AppHandle<R>) {
        let current = self.snapshot().shortcut;
        let _ = self.apply_shortcut(app, &current);
    }

    pub fn apply_shortcut<R: Runtime>(
        &self,
        app: &AppHandle<R>,
        new_shortcut_str: &str,
    ) -> Result<ShortcutState, String> {
        let trimmed = new_shortcut_str.trim();
        if trimmed.is_empty() {
            return Err("Shortcut cannot be empty.".to_string());
        }

        let parsed: Shortcut = trimmed
            .parse()
            .map_err(|e| format!("Invalid shortcut '{trimmed}': {e}"))?;

        let previous = self.snapshot().shortcut;
        let gs = app.global_shortcut();

        // Unregister existing shortcut first, and restore if new registration conflicts.
        let _ = gs.unregister_all();
        if let Err(err) = gs.on_shortcut(parsed, move |app_handle, _shortcut, event| {
            if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                let state = app_handle.state::<ShortcutManager>();
                if !state.is_paused() {
                    let _ = toggle_assistant(app_handle);
                }
            }
        }) {
            if let Ok(prev_parsed) = previous.parse::<Shortcut>() {
                let _ = gs.on_shortcut(prev_parsed, move |app_handle, _shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let state = app_handle.state::<ShortcutManager>();
                        if !state.is_paused() {
                            let _ = toggle_assistant(app_handle);
                        }
                    }
                });
            }
            let message = format!(
                "Shortcut '{trimmed}' could not be registered (it may already be in use by another application): {err}"
            );
            if let Ok(mut guard) = self.inner.lock() {
                guard.last_error = Some(message.clone());
            }
            return Err(message);
        }

        let snapshot = if let Ok(mut guard) = self.inner.lock() {
            guard.shortcut = trimmed.to_string();
            guard.active = true;
            guard.last_error = None;
            guard.clone()
        } else {
            return Err("Shortcut registered, but failed to update state.".to_string());
        };

        let _ = app.emit("assistant://shortcut-updated", &snapshot);
        Ok(snapshot)
    }

    pub fn set_paused(&self, paused: bool) -> ShortcutState {
        if let Ok(mut guard) = self.inner.lock() {
            guard.paused = paused;
            guard.clone()
        } else {
            self.snapshot()
        }
    }

    pub fn is_paused(&self) -> bool {
        self.inner.lock().map(|g| g.paused).unwrap_or(false)
    }
}

#[tauri::command]
pub fn get_shortcut_state(state: tauri::State<'_, ShortcutManager>) -> ShortcutState {
    state.snapshot()
}

#[tauri::command]
pub fn update_shortcut(
    app: AppHandle,
    state: tauri::State<'_, ShortcutManager>,
    shortcut: String,
) -> Result<ShortcutState, String> {
    state.apply_shortcut(&app, &shortcut)
}
