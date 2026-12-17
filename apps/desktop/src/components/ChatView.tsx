import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Loader2,
  Mic,
  PauseCircle,
  RotateCcw,
  ShieldCheck,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { useAssistantStore } from '../store/assistantStore';
import { VoiceControlBar } from './VoiceControlBar';

const STARTER_PROMPTS = [
  'I want to apply for a student bus pass',
  'Explain what a Bonafide Certificate means in simple words',
  'What details should I keep ready before filling an online form?',
];

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export const ChatView: React.FC = () => {
  const messages = useAssistantStore((s) => s.messages);
  const sending = useAssistantStore((s) => s.sending);
  const streamingText = useAssistantStore((s) => s.streamingText);
  const loading = useAssistantStore((s) => s.loading);
  const settings = useAssistantStore((s) => s.settings);
  const providers = useAssistantStore((s) => s.providers);
  const chatError = useAssistantStore((s) => s.chatError);

  const sendMessage = useAssistantStore((s) => s.sendMessage);
  const stopGenerating = useAssistantStore((s) => s.stopGenerating);
  const retryLastFailedMessage = useAssistantStore((s) => s.retryLastFailedMessage);
  const clearHistory = useAssistantStore((s) => s.clearHistory);
  const acceptCloudConsent = useAssistantStore((s) => s.acceptCloudConsent);
  const toggleBackgroundPaused = useAssistantStore((s) => s.toggleBackgroundPaused);
  const setActiveView = useAssistantStore((s) => s.setActiveView);
  const clearError = useAssistantStore((s) => s.clearError);
  const voiceListeningState = useAssistantStore((s) => s.voiceListeningState);
  const startVoiceListening = useAssistantStore((s) => s.startVoiceListening);
  const stopVoiceListening = useAssistantStore((s) => s.stopVoiceListening);
  const speakText = useAssistantStore((s) => s.speakText);

  const [draft, setDraft] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  const activeProvider = providers.find((p) => p.id === settings.aiProvider);
  const needsCloudConsent =
    Boolean(activeProvider?.isCloud) && !settings.cloudAiConsentAccepted;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingText, chatError]);

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || sending || needsCloudConsent) return;
    setDraft('');
    await sendMessage(text);
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  return (
    <div className="flex flex-col flex-1 min-h-0 bg-slate-50 dark:bg-slate-950">
      {settings.backgroundPaused && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-amber-200 dark:border-amber-900/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-xs">
          <span className="inline-flex items-center gap-1.5">
            <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Background assistant is paused.</span>
          </span>
          <button
            type="button"
            onClick={() => void toggleBackgroundPaused(false)}
            className="font-semibold underline underline-offset-2 hover:opacity-80 whitespace-nowrap shrink-0"
          >
            Resume
          </button>
        </div>
      )}

      {/* Quiet metadata sub-bar (no pill capsules) */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-200/80 dark:border-slate-800/80 text-xs text-slate-500 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50">
        <button
          type="button"
          onClick={() => setActiveView('settings')}
          className="text-left hover:text-slate-900 dark:hover:text-slate-100 transition-colors truncate"
          title="Change AI provider or model in Settings"
        >
          <span>{activeProvider?.displayName ?? settings.aiProvider}</span>
          <span aria-hidden="true"> · </span>
          <span className="font-mono-tabular">{settings.aiModel}</span>
        </button>

        {messages.length > 0 && (
          <div className="flex items-center gap-2 shrink-0">
            {confirmClear ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    void clearHistory();
                  }}
                  className="text-red-600 dark:text-red-400 font-medium hover:underline whitespace-nowrap"
                >
                  Confirm clear
                </button>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                >
                  Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Clear history</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Main Message History */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {needsCloudConsent && (
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldCheck
                className="w-4 h-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Cloud AI Conversation Notice
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  Messages and task plans you run here will be processed by{' '}
                  <span className="font-medium text-slate-900 dark:text-slate-100">
                    {activeProvider?.displayName}
                  </span>{' '}
                  using your server environment key. Automated actions require your explicit
                  permission before running, and personal passwords or OTPs should never be shared.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void acceptCloudConsent()}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-slate-900 dark:bg-blue-600 text-white hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors whitespace-nowrap"
              >
                Accept & Start Chatting
              </button>
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Choose Provider
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-3 py-4" aria-label="Loading conversation">
            <div className="h-12 w-3/4 rounded-xl bg-slate-200/70 dark:bg-slate-800/70" />
            <div className="h-16 w-4/5 rounded-xl bg-slate-200/70 dark:bg-slate-800/70 ml-auto" />
          </div>
        ) : messages.length === 0 && !sending ? (
          <div className="py-4 space-y-5">
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                How can I help you today?
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Ask me anything in plain words. I can break down confusing form terms, ask follow-up
                questions, and remember context across our conversation.
              </p>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Try asking
              </p>
              <div className="flex flex-col gap-2">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    disabled={sending || needsCloudConsent}
                    onClick={() => void sendMessage(prompt)}
                    className="text-left px-3.5 py-2.5 text-sm text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl hover:border-blue-400 dark:hover:border-blue-500 disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words ${
                    isUser
                      ? 'bg-slate-900 dark:bg-blue-600 text-white'
                      : 'bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {msg.content}
                </div>
                <div className="mt-1 px-1 flex items-center gap-2 text-[11px] text-slate-400 dark:text-slate-500 font-mono-tabular">
                  <span>
                    {isUser ? 'You' : 'Assistant'} · {formatTime(msg.createdAt)}
                  </span>
                  {!isUser && (
                    <button
                      type="button"
                      onClick={() => void speakText(msg.content)}
                      aria-label="Read message aloud"
                      title="Read message aloud"
                      className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                    >
                      <Volume2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}

        {/* Live streaming assistant reply or loading indicator */}
        {sending && (
          <div className="flex flex-col items-start">
            <div className="max-w-[88%] px-3.5 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap break-words bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-800">
              {streamingText ? (
                streamingText
              ) : (
                <span className="inline-flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Thinking...</span>
                </span>
              )}
            </div>
          </div>
        )}

        {/* Clear inline error recovery card */}
        {chatError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-200 space-y-2.5"
          >
            <div className="flex items-start gap-2 text-xs leading-relaxed">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-semibold">Unable to complete reply</div>
                <div>{chatError.message}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {chatError.retryable && chatError.failedPrompt && (
                <button
                  type="button"
                  onClick={() => void retryLastFailedMessage()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-red-700 text-white hover:bg-red-800 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-300 dark:border-red-800 hover:bg-red-100 dark:hover:bg-red-900/40 whitespace-nowrap"
              >
                AI Settings
              </button>
              <button
                type="button"
                onClick={clearError}
                className="px-2 py-1.5 text-xs text-red-700 dark:text-red-300 hover:underline whitespace-nowrap"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Message & Voice Composer */}
      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shrink-0 space-y-2">
        <VoiceControlBar
          disabled={sending || needsCloudConsent}
          contextLabel="Press Speak to talk or switch to Text anytime"
        />

        {settings.inputMode === 'text' && (
          <form onSubmit={(e) => void handleSubmit(e)}>
            <div className="flex items-end gap-2 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 focus-within:border-blue-600 dark:focus-within:border-blue-500 transition-colors">
              <textarea
                ref={inputRef}
                rows={1}
                value={draft}
                disabled={needsCloudConsent}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={
                  needsCloudConsent
                    ? 'Accept the Cloud AI notice above to start...'
                    : 'Ask a question or describe what you need...'
                }
                aria-label="Message input"
                className="flex-1 resize-none bg-transparent text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none max-h-28 py-1 disabled:opacity-50"
              />

              <button
                type="button"
                disabled={sending || needsCloudConsent}
                onClick={() =>
                  voiceListeningState === 'listening'
                    ? void stopVoiceListening()
                    : void startVoiceListening()
                }
                aria-label={
                  voiceListeningState === 'listening' ? 'Stop voice dictation' : 'Dictate with microphone'
                }
                title={
                  voiceListeningState === 'listening' ? 'Finish speaking' : 'Speak using microphone'
                }
                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors shrink-0 ${
                  voiceListeningState === 'listening'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
              </button>

              {sending ? (
                <button
                  type="button"
                  onClick={stopGenerating}
                  aria-label="Stop generating"
                  title="Stop generating"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-red-600 text-white hover:bg-red-700 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-red-600"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!draft.trim() || needsCloudConsent}
                  aria-label="Send message"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-900 dark:bg-blue-600 text-white disabled:opacity-40 hover:bg-slate-800 dark:hover:bg-blue-500 transition-colors shrink-0 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
