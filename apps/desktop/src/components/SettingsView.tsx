import React, { useEffect, useState } from 'react';
import {
  Check,
  Cpu,
  Keyboard,
  Mic,
  Moon,
  Pause,
  Play,
  Power,
  RefreshCw,
  Sun,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';
import { isTauriRuntime, normalizeShortcutLabel } from '../services/tauriBridge';
import type { LLMProviderId, VoiceProviderId } from '../types/assistant';

const SHORTCUT_PRESETS = [
  'CommandOrControl+Shift+Space',
  'Ctrl+Alt+A',
  'Ctrl+Shift+K',
  'Alt+Shift+Space',
];

function formatKeyCombo(e: React.KeyboardEvent<HTMLInputElement>): string | null {
  const modifiers: string[] = [];
  if (e.ctrlKey || e.metaKey) modifiers.push('Ctrl');
  if (e.altKey) modifiers.push('Alt');
  if (e.shiftKey) modifiers.push('Shift');

  const key = e.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) {
    return null;
  }
  if (modifiers.length === 0) {
    return null;
  }
  const normalizedKey =
    e.code === 'Space' ? 'Space' : key.length === 1 ? key.toUpperCase() : key;
  return [...modifiers, normalizedKey].join('+');
}

export const SettingsView: React.FC = () => {
  const settings = useAssistantStore((s) => s.settings);
  const providers = useAssistantStore((s) => s.providers);
  const usage = useAssistantStore((s) => s.usage);
  const health = useAssistantStore((s) => s.health);
  const connection = useAssistantStore((s) => s.connection);
  const wsStatus = useAssistantStore((s) => s.wsStatus);
  const lastPing = useAssistantStore((s) => s.lastPing);
  const shortcutError = useAssistantStore((s) => s.shortcutError);

  const setAiProvider = useAssistantStore((s) => s.setAiProvider);
  const setTokenBudget = useAssistantStore((s) => s.setTokenBudget);
  const resetUsage = useAssistantStore((s) => s.resetUsage);
  const updateShortcut = useAssistantStore((s) => s.updateShortcut);
  const toggleAutostart = useAssistantStore((s) => s.toggleAutostart);
  const toggleAlwaysOnTop = useAssistantStore((s) => s.toggleAlwaysOnTop);
  const toggleBackgroundPaused = useAssistantStore((s) => s.toggleBackgroundPaused);
  const setTheme = useAssistantStore((s) => s.setTheme);
  const sendWsPing = useAssistantStore((s) => s.sendWsPing);
  const quitApp = useAssistantStore((s) => s.quitApp);
  const voiceProviders = useAssistantStore((s) => s.voiceProviders);
  const micPermissionState = useAssistantStore((s) => s.micPermissionState);
  const requestMicrophonePermission = useAssistantStore((s) => s.requestMicrophonePermission);
  const revokeMicrophonePermission = useAssistantStore((s) => s.revokeMicrophonePermission);
  const setVoiceProvider = useAssistantStore((s) => s.setVoiceProvider);
  const toggleVoiceOutput = useAssistantStore((s) => s.toggleVoiceOutput);
  const setSttLanguage = useAssistantStore((s) => s.setSttLanguage);
  const setSpeechRate = useAssistantStore((s) => s.setSpeechRate);
  const toggleNoiseSuppression = useAssistantStore((s) => s.toggleNoiseSuppression);
  const toggleWakeWord = useAssistantStore((s) => s.toggleWakeWord);
  const setWakeWordPhrase = useAssistantStore((s) => s.setWakeWordPhrase);

  const [shortcutDraft, setShortcutDraft] = useState(settings.shortcut);
  const [wakePhraseDraft, setWakePhraseDraft] = useState(settings.wakeWordPhrase);
  const [recording, setRecording] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [wakeSavedNotice, setWakeSavedNotice] = useState(false);

  useEffect(() => {
    setShortcutDraft(settings.shortcut);
  }, [settings.shortcut]);

  useEffect(() => {
    setWakePhraseDraft(settings.wakeWordPhrase);
  }, [settings.wakeWordPhrase]);

  const selectedProvider = providers.find((p) => p.id === settings.aiProvider);
  const totalTokens = usage.inputTokens + usage.outputTokens;

  const handleApplyShortcut = async (candidate = shortcutDraft) => {
    setSavedNotice(false);
    const ok = await updateShortcut(candidate);
    if (ok) {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-6 bg-slate-50 dark:bg-slate-950 text-sm">
      {/* AI Provider & Model Configuration (Server Env Keys Only) */}
      <section className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              <span>AI Provider & Model</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Switch providers cleanly without changing assistant workflows. Keys are read from
              server environment variables only.
            </p>
          </div>
        </div>

        <div className="space-y-2.5">
          <div>
            <label
              htmlFor="ai-provider-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Provider
            </label>
            <select
              id="ai-provider-select"
              value={settings.aiProvider}
              onChange={(e) => {
                const nextId = e.target.value as LLMProviderId;
                const info = providers.find((p) => p.id === nextId);
                void setAiProvider(nextId, info?.defaultModel);
              }}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
            >
              {providers.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.displayName} ({p.configured ? 'Configured' : 'Env Key Not Set'})
                </option>
              ))}
            </select>
          </div>

          {selectedProvider && (
            <>
              <div>
                <label
                  htmlFor="ai-model-select"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  Model
                </label>
                <select
                  id="ai-model-select"
                  value={settings.aiModel}
                  onChange={(e) => void setAiProvider(selectedProvider.id, e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  {selectedProvider.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.id}
                    </option>
                  ))}
                </select>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedProvider.envVarName
                  ? selectedProvider.configured
                    ? `Server key ${selectedProvider.envVarName} is active.`
                    : `Set ${selectedProvider.envVarName} in your environment or Settings > Secrets panel to use this provider.`
                  : 'Offline deterministic test provider requires no API key.'}
              </p>
            </>
          )}
        </div>

        {/* Usage & Spending Guardrail */}
        <div className="pt-1 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-600 dark:text-slate-300">
              Estimated token usage ({usage.requests} replies)
            </span>
            <span className="font-mono-tabular text-slate-900 dark:text-slate-100">
              {totalTokens.toLocaleString()} /{' '}
              {settings.tokenBudget > 0 ? settings.tokenBudget.toLocaleString() : 'Unlimited'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <select
              aria-label="Token budget limit"
              value={settings.tokenBudget}
              onChange={(e) => void setTokenBudget(Number(e.target.value))}
              className="px-2.5 py-1.5 text-xs font-mono-tabular bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-800 rounded-lg"
            >
              <option value={50000}>Cap: 50,000 tokens</option>
              <option value={250000}>Cap: 250,000 tokens</option>
              <option value={1000000}>Cap: 1,000,000 tokens</option>
              <option value={0}>No local cap</option>
            </select>
            <button
              type="button"
              onClick={() => void resetUsage()}
              className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              Reset Usage
            </button>
          </div>
        </div>
      </section>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Voice & Audio Interaction */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-1.5">
            <Mic className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span>Voice & Audio</span>
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Local voice runs first without sending audio unless you choose Gemini Cloud Audio.
            Text input remains 100% available anytime.
          </p>
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-3 py-1">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Microphone permission
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Status:{' '}
                <span className="font-mono-tabular">
                  {settings.micPermissionGranted ? 'granted' : micPermissionState}
                </span>
              </div>
            </div>
            {settings.micPermissionGranted ? (
              <button
                type="button"
                onClick={() => void revokeMicrophonePermission()}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Turn Off Mic
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void requestMicrophonePermission()}
                className="px-2.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
              >
                Allow Microphone
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor="voice-provider-select"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
            >
              Voice Engine
            </label>
            <select
              id="voice-provider-select"
              value={settings.voiceProvider}
              onChange={(e) => void setVoiceProvider(e.target.value as VoiceProviderId)}
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
            >
              {(voiceProviders.length > 0
                ? voiceProviders
                : [
                    {
                      id: 'local' as VoiceProviderId,
                      displayName: 'Local Voice Engine (Web Speech / Windows SAPI)',
                      configured: true,
                    },
                    {
                      id: 'gemini' as VoiceProviderId,
                      displayName: 'Gemini Cloud Audio',
                      configured: false,
                    },
                  ]
              ).map((vp) => (
                <option key={vp.id} value={vp.id}>
                  {vp.displayName}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label
                htmlFor="voice-language-select"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Speech Language
              </label>
              <select
                id="voice-language-select"
                value={settings.sttLanguage}
                onChange={(e) => void setSttLanguage(e.target.value)}
                className="w-full px-2.5 py-2 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="en-US">English (US)</option>
                <option value="en-IN">English (India)</option>
                <option value="hi-IN">Hindi (India)</option>
                <option value="kn-IN">Kannada (India)</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="voice-rate-select"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Speaking Speed
              </label>
              <select
                id="voice-rate-select"
                value={String(settings.speechRate)}
                onChange={(e) => void setSpeechRate(Number(e.target.value))}
                className="w-full px-2.5 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg"
              >
                <option value="0.85">0.85x (Slower)</option>
                <option value="1">1.0x (Normal)</option>
                <option value="1.15">1.15x (Brisk)</option>
                <option value="1.3">1.3x (Fast)</option>
              </select>
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Speak assistant replies aloud
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Automatically reads replies and task questions (interruptible anytime).
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.voiceOutputEnabled}
              onChange={(e) => void toggleVoiceOutput(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
            <div>
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                Filter background noise & low-confidence clips
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                Asks you to repeat instead of acting on noisy or unclear audio.
              </div>
            </div>
            <input
              type="checkbox"
              checked={settings.noiseSuppressionEnabled}
              onChange={(e) => void toggleNoiseSuppression(e.target.checked)}
              className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
            />
          </label>

          <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2">
            <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
              <div>
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Wake-word activation (Optional)
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Hands-free trigger phrase. Listens locally only when explicitly turned on.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.wakeWordEnabled}
                onChange={(e) => void toggleWakeWord(e.target.checked)}
                className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
              />
            </label>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={wakePhraseDraft}
                onChange={(e) => setWakePhraseDraft(e.target.value)}
                aria-label="Wake word phrase"
                placeholder="hey assistant"
                className="flex-1 min-w-0 px-3 py-1.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
              />
              <button
                type="button"
                onClick={() =>
                  void setWakeWordPhrase(wakePhraseDraft).then((ok) => {
                    if (ok) {
                      setWakeSavedNotice(true);
                      setTimeout(() => setWakeSavedNotice(false), 2000);
                    }
                  })
                }
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Save Phrase
              </button>
            </div>
            {wakeSavedNotice && (
              <p className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                <Check className="w-3 h-3" aria-hidden="true" />
                <span>Wake phrase saved.</span>
              </p>
            )}
          </div>
        </div>
      </section>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Keyboard Shortcut */}
      <section className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Global Keyboard Shortcut
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Show or hide the floating assistant window from anywhere.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Keyboard
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={recording ? 'Press your key combo...' : normalizeShortcutLabel(shortcutDraft)}
              readOnly={recording}
              onChange={(e) => setShortcutDraft(e.target.value)}
              onKeyDown={(e) => {
                if (!recording) return;
                e.preventDefault();
                const combo = formatKeyCombo(e);
                if (combo) {
                  setShortcutDraft(combo);
                  setRecording(false);
                }
              }}
              aria-label="Global keyboard shortcut"
              className="w-full pl-9 pr-3 py-2 text-xs font-mono-tabular bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-600"
            />
          </div>

          <button
            type="button"
            onClick={() => setRecording((r) => !r)}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            {recording ? 'Cancel' : 'Record'}
          </button>

          <button
            type="button"
            onClick={() => void handleApplyShortcut()}
            className="px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 whitespace-nowrap shrink-0"
          >
            Apply
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {SHORTCUT_PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => {
                setShortcutDraft(preset);
                void handleApplyShortcut(preset);
              }}
              className={`px-2.5 py-1 text-[11px] font-mono-tabular rounded-md border transition-colors whitespace-nowrap ${
                settings.shortcut === preset
                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-slate-300'
              }`}
            >
              {normalizeShortcutLabel(preset)}
            </button>
          ))}
        </div>

        {shortcutError && (
          <p className="text-xs text-red-600 dark:text-red-400" role="alert">
            {shortcutError}
          </p>
        )}
        {savedNotice && !shortcutError && (
          <p className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Shortcut updated.</span>
          </p>
        )}
      </section>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Window & Startup Preferences */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Window & Startup
        </h2>

        <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Start automatically on Windows login
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {isTauriRuntime()
                ? 'Registers assistant in Windows startup apps.'
                : 'Preference saved locally (applied by Tauri on Windows).'}
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.autostart}
            onChange={(e) => void toggleAutostart(e.target.checked)}
            className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
          />
        </label>

        <label className="flex items-center justify-between gap-4 py-1 cursor-pointer">
          <div>
            <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
              Keep floating window always on top
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              Stays visible above browsers and desktop apps.
            </div>
          </div>
          <input
            type="checkbox"
            checked={settings.alwaysOnTop}
            onChange={(e) => void toggleAlwaysOnTop(e.target.checked)}
            className="w-4 h-4 accent-blue-600 rounded cursor-pointer"
          />
        </label>

        <div className="flex items-center justify-between gap-4 py-1">
          <div className="text-xs font-medium text-slate-800 dark:text-slate-200">Appearance</div>
          <div className="flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-800 rounded-lg">
            <button
              type="button"
              onClick={() => void setTheme('light')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                settings.theme === 'light'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Light</span>
            </button>
            <button
              type="button"
              onClick={() => void setTheme('dark')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                settings.theme === 'dark'
                  ? 'bg-slate-700 text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Dark</span>
            </button>
          </div>
        </div>
      </section>

      <hr className="border-slate-200 dark:border-slate-800" />

      {/* Background Service & Connection */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Local Background Service
          </h2>
          <button
            type="button"
            onClick={sendWsPing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            <span>Ping WebSocket</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs py-2 border-y border-slate-200/80 dark:border-slate-800/80">
          <div className="text-slate-500 dark:text-slate-400">Service status</div>
          <div className="font-mono-tabular text-slate-900 dark:text-slate-100 text-right">
            {health ? health.status : 'offline'}
          </div>

          <div className="text-slate-500 dark:text-slate-400">WebSocket stream</div>
          <div className="font-mono-tabular text-slate-900 dark:text-slate-100 text-right">
            {wsStatus}
            {lastPing ? ` (${lastPing.latencyMs} ms)` : ''}
          </div>

          <div className="text-slate-500 dark:text-slate-400">Local endpoint</div>
          <div className="font-mono-tabular text-slate-900 dark:text-slate-100 text-right truncate">
            {connection ? `127.0.0.1:${connection.port}` : '—'}
          </div>

          <div className="text-slate-500 dark:text-slate-400">Backend uptime</div>
          <div className="font-mono-tabular text-slate-900 dark:text-slate-100 text-right">
            {health ? `${health.uptimeSeconds.toFixed(1)}s (PID ${health.pid})` : '—'}
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void toggleBackgroundPaused(!settings.backgroundPaused)}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {settings.backgroundPaused ? (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Resume Background</span>
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pause Background</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void quitApp()}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/50 whitespace-nowrap"
          >
            <Power className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Quit Assistant</span>
          </button>
        </div>
      </section>
    </div>
  );
};
