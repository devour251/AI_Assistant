import React from 'react';
import {
  AlertTriangle,
  Keyboard,
  Loader2,
  Mic,
  MicOff,
  Square,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';

interface VoiceControlBarProps {
  disabled?: boolean;
  contextLabel?: string;
}

export const VoiceControlBar: React.FC<VoiceControlBarProps> = ({
  disabled = false,
  contextLabel = 'Tap Mic and speak clearly',
}) => {
  const settings = useAssistantStore((s) => s.settings);
  const micPermissionState = useAssistantStore((s) => s.micPermissionState);
  const voiceListeningState = useAssistantStore((s) => s.voiceListeningState);
  const audioLevels = useAssistantStore((s) => s.audioLevels);
  const interimTranscript = useAssistantStore((s) => s.interimTranscript);
  const voiceError = useAssistantStore((s) => s.voiceError);
  const isSpeaking = useAssistantStore((s) => s.isSpeaking);

  const setInputMode = useAssistantStore((s) => s.setInputMode);
  const toggleVoiceOutput = useAssistantStore((s) => s.toggleVoiceOutput);
  const requestMicrophonePermission = useAssistantStore((s) => s.requestMicrophonePermission);
  const startVoiceListening = useAssistantStore((s) => s.startVoiceListening);
  const stopVoiceListening = useAssistantStore((s) => s.stopVoiceListening);
  const cancelVoiceListening = useAssistantStore((s) => s.cancelVoiceListening);
  const interruptSpeech = useAssistantStore((s) => s.interruptSpeech);
  const clearVoiceError = useAssistantStore((s) => s.clearVoiceError);

  const isListening = voiceListeningState === 'listening';
  const isProcessing = voiceListeningState === 'processing';
  const needsMicPermission =
    !settings.micPermissionGranted ||
    micPermissionState === 'denied' ||
    micPermissionState === 'unavailable';

  return (
    <div className="space-y-2">
      {/* Compact Text/Voice & Spoken Audio Control Strip */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div
          className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg"
          role="group"
          aria-label="Input mode switch"
        >
          <button
            type="button"
            onClick={() => void setInputMode('text')}
            aria-pressed={settings.inputMode === 'text'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
              settings.inputMode === 'text'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Keyboard className="w-3 h-3" aria-hidden="true" />
            <span>Text</span>
          </button>
          <button
            type="button"
            onClick={() => void setInputMode('voice')}
            aria-pressed={settings.inputMode === 'voice'}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
              settings.inputMode === 'voice'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Mic className="w-3 h-3" aria-hidden="true" />
            <span>Voice</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isSpeaking && (
            <button
              type="button"
              onClick={interruptSpeech}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-red-600 text-white font-medium hover:bg-red-700 transition-colors whitespace-nowrap shrink-0"
              aria-label="Stop speaking"
            >
              <Square className="w-2.5 h-2.5 fill-current" aria-hidden="true" />
              <span>Stop Speaking</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void toggleVoiceOutput(!settings.voiceOutputEnabled)}
            aria-pressed={settings.voiceOutputEnabled}
            title={
              settings.voiceOutputEnabled
                ? 'Spoken replies are unmuted (click to mute)'
                : 'Spoken replies are muted (click to hear replies aloud)'
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border font-medium transition-colors whitespace-nowrap shrink-0 ${
              settings.voiceOutputEnabled
                ? 'border-blue-300 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {settings.voiceOutputEnabled ? (
              <>
                <Volume2 className="w-3 h-3" aria-hidden="true" />
                <span>Read Aloud On</span>
              </>
            ) : (
              <>
                <VolumeX className="w-3 h-3" aria-hidden="true" />
                <span>Muted</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Voice Error Notice with Instant Text Recovery */}
      {voiceError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs"
        >
          <div className="flex items-start gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
            <span className="leading-snug">{voiceError}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void setInputMode('text')}
              className="font-medium underline underline-offset-2 whitespace-nowrap"
            >
              Type instead
            </button>
            <button
              type="button"
              onClick={clearVoiceError}
              aria-label="Dismiss voice warning"
              className="p-0.5 hover:opacity-75"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Voice Capture Panel (Active when Voice mode selected OR currently listening/processing) */}
      {(settings.inputMode === 'voice' || isListening || isProcessing) && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 space-y-2">
          {needsMicPermission ? (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 text-xs text-slate-600 dark:text-slate-300">
                <MicOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span className="truncate">
                  {micPermissionState === 'denied'
                    ? 'Microphone blocked in browser/Windows.'
                    : micPermissionState === 'unavailable'
                      ? 'No microphone detected.'
                      : 'Microphone permission is required for voice.'}
                </span>
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void requestMicrophonePermission()}
                className="px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                Allow Mic
              </button>
            </div>
          ) : isListening ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div
                    className="flex items-end gap-0.5 h-4 shrink-0"
                    aria-label="Live microphone audio meter"
                  >
                    {(audioLevels.length > 0
                      ? audioLevels
                      : [0.15, 0.25, 0.4, 0.3, 0.2, 0.35, 0.25, 0.15]
                    ).map((level, idx) => (
                      <span
                        key={idx}
                        className="w-1 rounded-xs bg-blue-600 dark:bg-blue-400 transition-[height] duration-75"
                        style={{ height: `${Math.max(20, Math.round(level * 100))}%` }}
                      />
                    ))}
                  </div>
                  <span className="text-xs font-medium text-blue-700 dark:text-blue-300">
                    Listening...
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void stopVoiceListening()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    <span>Done</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void cancelVoiceListening()}
                    aria-label="Cancel voice input"
                    className="px-2 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              </div>

              {interimTranscript && (
                <p className="text-xs text-slate-700 dark:text-slate-200 italic break-words">
                  “{interimTranscript}”
                </p>
              )}
            </div>
          ) : isProcessing ? (
            <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 py-0.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
              <span>Checking speech audio and recognizing words...</span>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {settings.wakeWordEnabled && voiceListeningState === 'wake_listening'
                  ? `Say "${settings.wakeWordPhrase}" or tap Speak`
                  : contextLabel}
              </span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => void startVoiceListening()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-40 whitespace-nowrap shrink-0"
              >
                <Mic className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Speak</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
