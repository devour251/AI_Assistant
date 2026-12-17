import React, { useEffect } from 'react';
import { AlertCircle, X } from 'lucide-react';
import { ChatView } from './components/ChatView';
import { DesktopPreviewHost } from './components/DesktopPreviewHost';
import { ProfileView } from './components/ProfileView';
import { SettingsView } from './components/SettingsView';
import { TaskView } from './components/TaskView';
import { TitleBar } from './components/TitleBar';
import { isTauriRuntime, matchesKeyboardEvent } from './services/tauriBridge';
import { useAssistantStore } from './store/assistantStore';

export const AssistantWindowContent: React.FC<{
  onPointerDragStart?: (e: React.PointerEvent<HTMLElement>) => void;
}> = ({ onPointerDragStart }) => {
  const activeView = useAssistantStore((s) => s.activeView);
  const errorMessage = useAssistantStore((s) => s.errorMessage);
  const clearError = useAssistantStore((s) => s.clearError);

  return (
    <div className="flex flex-col w-full h-full bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 overflow-hidden">
      <TitleBar onPointerDragStart={onPointerDragStart} />

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-2 px-4 py-2 text-xs bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300 border-b border-red-200 dark:border-red-900/60"
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{errorMessage}</span>
          </span>
          <button
            type="button"
            onClick={clearError}
            aria-label="Dismiss error"
            className="p-0.5 rounded hover:bg-red-100 dark:hover:bg-red-900/50 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeView === 'chat' ? (
        <ChatView />
      ) : activeView === 'tasks' ? (
        <TaskView />
      ) : activeView === 'profile' ? (
        <ProfileView />
      ) : (
        <SettingsView />
      )}
    </div>
  );
};

export default function App() {
  const initialize = useAssistantStore((s) => s.initialize);
  const shortcut = useAssistantStore((s) => s.settings.shortcut);
  const backgroundPaused = useAssistantStore((s) => s.settings.backgroundPaused);
  const quitRequested = useAssistantStore((s) => s.quitRequested);
  const toggleWindow = useAssistantStore((s) => s.toggleWindow);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void initialize().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
    };
  }, [initialize]);

  // Browser preview global shortcut listener (native OS shortcut handled by Rust in Tauri)
  useEffect(() => {
    if (isTauriRuntime()) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (backgroundPaused || quitRequested) return;
      if (matchesKeyboardEvent(e, shortcut)) {
        e.preventDefault();
        void toggleWindow();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shortcut, backgroundPaused, quitRequested, toggleWindow]);

  if (isTauriRuntime()) {
    return (
      <div className="w-screen h-screen overflow-hidden border border-slate-200 dark:border-slate-800">
        <AssistantWindowContent />
      </div>
    );
  }

  return (
    <DesktopPreviewHost>
      {({ onPointerDragStart }) => (
        <AssistantWindowContent onPointerDragStart={onPointerDragStart} />
      )}
    </DesktopPreviewHost>
  );
}
