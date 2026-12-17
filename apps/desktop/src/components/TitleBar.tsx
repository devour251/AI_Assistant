import React from 'react';
import {
  ListChecks,
  MessageSquare,
  Minus,
  Pin,
  PinOff,
  Settings,
  UserCheck,
  X,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';

interface TitleBarProps {
  onPointerDragStart?: (e: React.PointerEvent<HTMLElement>) => void;
}

export const TitleBar: React.FC<TitleBarProps> = ({ onPointerDragStart }) => {
  const activeView = useAssistantStore((s) => s.activeView);
  const setActiveView = useAssistantStore((s) => s.setActiveView);
  const alwaysOnTop = useAssistantStore((s) => s.settings.alwaysOnTop);
  const toggleAlwaysOnTop = useAssistantStore((s) => s.toggleAlwaysOnTop);
  const hideWindow = useAssistantStore((s) => s.hideWindow);
  const backgroundPaused = useAssistantStore((s) => s.settings.backgroundPaused);
  const health = useAssistantStore((s) => s.health);

  const statusText = backgroundPaused
    ? 'Paused'
    : health?.status === 'ok'
      ? 'Ready'
      : 'Connecting';

  return (
    <header
      data-tauri-drag-region
      onPointerDown={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;
        onPointerDragStart?.(e);
      }}
      className="flex items-center justify-between gap-1.5 px-2.5 py-2 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 select-none cursor-grab active:cursor-grabbing shrink-0"
    >
      <div className="flex items-center gap-1.5 min-w-0" data-tauri-drag-region>
        <div
          className="w-6 h-6 rounded-md bg-slate-900 dark:bg-blue-600 text-white flex items-center justify-center text-[10px] font-semibold shrink-0"
          aria-hidden="true"
        >
          UA
        </div>
        <div className="min-w-0">
          <h1 className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
            Assistant
          </h1>
          <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
            {statusText} · Tray
          </p>
        </div>
      </div>

      <div className="flex items-center gap-0.5 shrink-0">
        <div
          className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg mr-0.5"
          role="tablist"
          aria-label="Assistant views"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'chat'}
            onClick={() => setActiveView('chat')}
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
              activeView === 'chat'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <MessageSquare className="w-3 h-3" aria-hidden="true" />
            <span>Chat</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'tasks'}
            onClick={() => setActiveView('tasks')}
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
              activeView === 'tasks'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <ListChecks className="w-3 h-3" aria-hidden="true" />
            <span>Tasks</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'profile'}
            onClick={() => setActiveView('profile')}
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
              activeView === 'profile'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <UserCheck className="w-3 h-3" aria-hidden="true" />
            <span>Profile</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeView === 'settings'}
            onClick={() => setActiveView('settings')}
            className={`inline-flex items-center gap-1 px-1.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600 ${
              activeView === 'settings'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Settings className="w-3 h-3" aria-hidden="true" />
            <span>Settings</span>
          </button>
        </div>

        <button
          type="button"
          onClick={() => void toggleAlwaysOnTop(!alwaysOnTop)}
          title={alwaysOnTop ? 'Unpin from top' : 'Keep window always on top'}
          aria-label={alwaysOnTop ? 'Unpin from top' : 'Keep window always on top'}
          aria-pressed={alwaysOnTop}
          className={`p-1.5 rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
            alwaysOnTop
              ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60'
              : 'text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
          }`}
        >
          {alwaysOnTop ? <Pin className="w-3.5 h-3.5" /> : <PinOff className="w-3.5 h-3.5" />}
        </button>

        <button
          type="button"
          onClick={() => void hideWindow()}
          title="Minimize to system tray"
          aria-label="Minimize to system tray"
          className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>

        <button
          type="button"
          onClick={() => void hideWindow()}
          title="Hide window (keeps background service running)"
          aria-label="Hide window to system tray"
          className="p-1.5 rounded-md text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
