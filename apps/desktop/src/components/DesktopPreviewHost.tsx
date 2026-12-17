import React, { useEffect, useRef, useState } from 'react';
import { ChevronUp, Eye, EyeOff, Pause, Play, Power, RotateCcw, Settings } from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';
import { normalizeShortcutLabel } from '../services/tauriBridge';

interface DesktopPreviewHostProps {
  children: (dragHandlers: {
    onPointerDragStart: (e: React.PointerEvent<HTMLElement>) => void;
  }) => React.ReactNode;
}

export const DesktopPreviewHost: React.FC<DesktopPreviewHostProps> = ({ children }) => {
  const windowVisible = useAssistantStore((s) => s.windowVisible);
  const quitRequested = useAssistantStore((s) => s.quitRequested);
  const health = useAssistantStore((s) => s.health);
  const wsStatus = useAssistantStore((s) => s.wsStatus);
  const settings = useAssistantStore((s) => s.settings);

  const showWindow = useAssistantStore((s) => s.showWindow);
  const hideWindow = useAssistantStore((s) => s.hideWindow);
  const toggleWindow = useAssistantStore((s) => s.toggleWindow);
  const setActiveView = useAssistantStore((s) => s.setActiveView);
  const toggleBackgroundPaused = useAssistantStore((s) => s.toggleBackgroundPaused);
  const quitApp = useAssistantStore((s) => s.quitApp);
  const restartPreviewSession = useAssistantStore((s) => s.restartPreviewSession);

  const [trayOpen, setTrayOpen] = useState(false);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const dragState = useRef<{
    dragging: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const trayRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!dragState.current.dragging) return;
      const dx = e.clientX - dragState.current.startX;
      const dy = e.clientY - dragState.current.startY;
      setPosition({
        x: dragState.current.origX + dx,
        y: dragState.current.origY + dy,
      });
    };
    const handlePointerUp = () => {
      dragState.current.dragging = false;
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (trayRef.current && !trayRef.current.contains(e.target as Node)) {
        setTrayOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const onPointerDragStart = (e: React.PointerEvent<HTMLElement>) => {
    dragState.current = {
      dragging: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: position.x,
      origY: position.y,
    };
  };

  return (
    <div className="relative w-full h-full min-h-screen flex flex-col justify-between bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 overflow-hidden select-none">
      {/* Subtle desktop workspace context behind the floating assistant */}
      <div className="flex-1 relative flex items-center justify-center p-6 pb-16">
        <div className="max-w-lg text-center space-y-3 pointer-events-none select-text">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Windows Desktop Preview · Phase 1 Foundation
          </p>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            {quitRequested
              ? 'Assistant & Background Service Stopped'
              : windowVisible
                ? 'Floating Assistant Active'
                : 'Window Hidden — Running in System Tray'}
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            {quitRequested
              ? 'You quit from the tray menu. Use the Relaunch button below to start a fresh local session.'
              : windowVisible
                ? `Drag the window by its header, close or minimize it to the bottom-right system tray, or press ${normalizeShortcutLabel(settings.shortcut)} to toggle visibility.`
                : `The local backend stays connected (uptime ${health ? `${health.uptimeSeconds.toFixed(0)}s` : '—'}). Click the UA tray icon in the taskbar below or press ${normalizeShortcutLabel(settings.shortcut)} to reopen.`}
          </p>

          {quitRequested && (
            <div className="pt-2 pointer-events-auto">
              <button
                type="button"
                onClick={() => void restartPreviewSession()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Relaunch Assistant</span>
              </button>
            </div>
          )}
        </div>

        {/* Floating draggable assistant window */}
        {windowVisible && !quitRequested && (
          <div
            style={{
              transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
            }}
            className="absolute w-[440px] max-w-[calc(100vw-2rem)] h-[620px] max-h-[calc(100vh-5.5rem)] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col bg-white dark:bg-slate-900 transition-opacity duration-150"
          >
            {children({ onPointerDragStart })}
          </div>
        )}
      </div>

      {/* Windows-style Taskbar & Interactive System Tray */}
      <footer className="h-12 px-4 border-t border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 backdrop-blur flex items-center justify-between gap-4 shrink-0 z-30">
        <div className="flex items-center gap-3 text-xs text-slate-600 dark:text-slate-300">
          <button
            type="button"
            disabled={quitRequested}
            onClick={() => void toggleWindow()}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 text-xs font-medium whitespace-nowrap"
          >
            <span className="w-4 h-4 rounded bg-slate-900 dark:bg-blue-600 text-white text-[9px] font-bold inline-flex items-center justify-center">
              UA
            </span>
            <span>{windowVisible ? 'Hide Assistant' : 'Open Assistant'}</span>
          </button>
          <span className="hidden sm:inline text-slate-400 dark:text-slate-500 font-mono-tabular">
            Shortcut: {normalizeShortcutLabel(settings.shortcut)}
          </span>
        </div>

        <div className="relative flex items-center gap-3" ref={trayRef}>
          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 font-mono-tabular">
            {quitRequested
              ? 'Stopped'
              : settings.backgroundPaused
                ? 'Tray · Paused'
                : `Tray · ${wsStatus === 'connected' ? 'Background Active' : wsStatus}`}
          </span>

          {trayOpen && (
            <div
              role="menu"
              aria-label="System tray menu"
              className="absolute right-0 bottom-12 w-60 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl py-1.5 z-40"
            >
              <div className="px-3 py-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800">
                Universal AI Assistant Tray
              </div>

              <button
                type="button"
                role="menuitem"
                disabled={quitRequested}
                onClick={() => {
                  setTrayOpen(false);
                  void showWindow();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Open Assistant</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={quitRequested || !windowVisible}
                onClick={() => {
                  setTrayOpen(false);
                  void hideWindow();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Hide Window</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={quitRequested}
                onClick={() => {
                  setTrayOpen(false);
                  void toggleBackgroundPaused(!settings.backgroundPaused);
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                {settings.backgroundPaused ? (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {settings.backgroundPaused ? 'Resume Background Service' : 'Pause Background Service'}
                </span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={quitRequested}
                onClick={() => {
                  setTrayOpen(false);
                  setActiveView('settings');
                  void showWindow();
                }}
                className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
              >
                <Settings className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Settings</span>
              </button>

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              {quitRequested ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTrayOpen(false);
                    void restartPreviewSession();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-blue-600 dark:text-blue-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Relaunch Assistant</span>
                </button>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setTrayOpen(false);
                    void quitApp();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 text-xs text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                >
                  <Power className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Quit Assistant</span>
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => setTrayOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={trayOpen}
            title="System Tray Icon — Click to open tray menu"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <ChevronUp className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span className="w-5 h-5 rounded bg-slate-900 dark:bg-blue-600 text-white text-[10px] font-bold inline-flex items-center justify-center">
              UA
            </span>
          </button>
        </div>
      </footer>
    </div>
  );
};
