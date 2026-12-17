import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { BackendConnectionInfo, ShortcutState } from '../types/assistant';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

const RESERVED_BROWSER_SHORTCUTS = new Set([
  'ctrl+w',
  'ctrl+r',
  'ctrl+t',
  'ctrl+n',
  'ctrl+q',
  'commandorcontrol+w',
  'commandorcontrol+r',
]);

export function normalizeShortcutLabel(raw: string): string {
  return raw
    .trim()
    .replace(/CommandOrControl/gi, 'Ctrl')
    .replace(/Control/gi, 'Ctrl');
}

export function matchesKeyboardEvent(e: KeyboardEvent, shortcut: string): boolean {
  const parts = shortcut
    .split('+')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length < 2) return false;

  const keyPart = parts[parts.length - 1];
  const wantsCtrl = parts.includes('ctrl') || parts.includes('control') || parts.includes('commandorcontrol');
  const wantsShift = parts.includes('shift');
  const wantsAlt = parts.includes('alt');

  if (Boolean(e.ctrlKey || e.metaKey) !== wantsCtrl) return false;
  if (Boolean(e.shiftKey) !== wantsShift) return false;
  if (Boolean(e.altKey) !== wantsAlt) return false;

  const pressedKey = e.code === 'Space' ? 'space' : e.key.toLowerCase();
  return pressedKey === keyPart;
}

export function validateShortcutSyntax(shortcut: string): string | null {
  const trimmed = shortcut.trim();
  if (!trimmed) return 'Shortcut cannot be empty.';
  const parts = trimmed.split('+').map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) {
    return 'Include at least one modifier key (Ctrl, Alt, or Shift) plus a key, e.g., Ctrl+Shift+Space.';
  }
  const hasModifier = parts.slice(0, -1).some((p) =>
    ['ctrl', 'control', 'commandorcontrol', 'shift', 'alt'].includes(p.toLowerCase())
  );
  if (!hasModifier) {
    return 'Shortcut must start with Ctrl, Alt, or Shift.';
  }
  if (!isTauriRuntime() && RESERVED_BROWSER_SHORTCUTS.has(trimmed.toLowerCase())) {
    return `Shortcut '${trimmed}' conflicts with a reserved browser key.`;
  }
  return null;
}

export async function getBackendConnection(): Promise<BackendConnectionInfo> {
  if (isTauriRuntime()) {
    return invoke<BackendConnectionInfo>('get_backend_connection');
  }
  const res = await fetch('/api/session');
  if (!res.ok) {
    throw new Error(`Failed to obtain local preview session (${res.status}).`);
  }
  return (await res.json()) as BackendConnectionInfo;
}

export async function hideAssistantWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('hide_window');
  }
}

export async function showAssistantWindow(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('show_window');
  }
}

export async function setWindowAlwaysOnTop(enabled: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('set_always_on_top', { enabled });
  }
  return enabled;
}

export async function getShortcutState(): Promise<ShortcutState> {
  if (isTauriRuntime()) {
    return invoke<ShortcutState>('get_shortcut_state');
  }
  return {
    shortcut: 'CommandOrControl+Shift+Space',
    active: true,
    paused: false,
    lastError: null,
  };
}

export async function updateGlobalShortcut(shortcut: string): Promise<ShortcutState> {
  const validationErr = validateShortcutSyntax(shortcut);
  if (validationErr) {
    throw new Error(validationErr);
  }
  if (isTauriRuntime()) {
    return invoke<ShortcutState>('update_shortcut', { shortcut });
  }
  return {
    shortcut,
    active: true,
    paused: false,
    lastError: null,
  };
}

export async function getAutostartEnabled(): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('get_autostart_enabled');
  }
  return false;
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('set_autostart_enabled', { enabled });
  }
  return enabled;
}

export async function setNativeBackgroundPaused(paused: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>('set_background_paused', { paused });
  }
  return paused;
}

export async function quitAssistantApp(): Promise<void> {
  if (isTauriRuntime()) {
    await invoke('quit_app');
  }
}

export async function subscribeToTauriEvents(handlers: {
  onNavigate?: (view: 'chat' | 'settings') => void;
  onBackgroundPaused?: (paused: boolean) => void;
  onVisibility?: (visible: boolean) => void;
  onBackendStatus?: (status: string) => void;
}): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const unlisteners: UnlistenFn[] = [];
  if (handlers.onNavigate) {
    unlisteners.push(
      await listen<string>('assistant://navigate', (event) => {
        if (event.payload === 'settings' || event.payload === 'chat') {
          handlers.onNavigate?.(event.payload);
        }
      })
    );
  }
  if (handlers.onBackgroundPaused) {
    unlisteners.push(
      await listen<boolean>('assistant://background-paused', (event) => {
        handlers.onBackgroundPaused?.(Boolean(event.payload));
      })
    );
  }
  if (handlers.onVisibility) {
    unlisteners.push(
      await listen<boolean>('assistant://visibility', (event) => {
        handlers.onVisibility?.(Boolean(event.payload));
      })
    );
  }
  if (handlers.onBackendStatus) {
    unlisteners.push(
      await listen<string>('assistant://backend-status', (event) => {
        handlers.onBackendStatus?.(event.payload);
      })
    );
  }
  return () => {
    for (const unlisten of unlisteners) {
      unlisten();
    }
  };
}
