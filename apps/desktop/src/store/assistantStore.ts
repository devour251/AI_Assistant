import { create } from 'zustand';
import { AssistantApiClient } from '../services/apiClient';
import {
  getAutostartEnabled,
  getBackendConnection,
  getShortcutState,
  hideAssistantWindow,
  isTauriRuntime,
  quitAssistantApp,
  setAutostartEnabled,
  setNativeBackgroundPaused,
  setWindowAlwaysOnTop,
  showAssistantWindow,
  subscribeToTauriEvents,
  updateGlobalShortcut,
} from '../services/tauriBridge';
import {
  desktopVoiceController,
  queryMicrophonePermission,
  requestMicrophoneAccess,
} from '../services/voiceService';
import { AssistantWsClient } from '../services/wsClient';
import type {
  ActiveView,
  AssistantSettings,
  AuditLogEntry,
  BackendConnectionInfo,
  BackendHealth,
  BrowserSessionStatus,
  ChatErrorState,
  ChatMessage,
  DocumentRequirement,
  LLMProviderId,
  LLMProviderInfo,
  MicPermissionState,
  OcrExtractionResult,
  PingResult,
  ProfileCategory,
  ProfileSummary,
  ReviewFieldItem,
  StoredDocumentRecord,
  TaskRecord,
  ToolDescriptor,
  UsageStats,
  VoiceListeningState,
  VoiceProviderId,
  VoiceProviderInfo,
  WsConnectionStatus,
} from '../types/assistant';

interface AssistantStoreState {
  initialized: boolean;
  loading: boolean;
  sending: boolean;
  streamingText: string;
  activeView: ActiveView;
  windowVisible: boolean;
  quitRequested: boolean;
  messages: ChatMessage[];
  providers: LLMProviderInfo[];
  usage: UsageStats;
  settings: AssistantSettings;
  connection: BackendConnectionInfo | null;
  health: BackendHealth | null;
  wsStatus: WsConnectionStatus;
  lastPing: PingResult | null;
  shortcutError: string | null;
  errorMessage: string | null;
  chatError: ChatErrorState | null;
  activeTask: TaskRecord | null;
  tools: ToolDescriptor[];
  auditLogs: AuditLogEntry[];
  browserStatus: BrowserSessionStatus | null;
  taskActionPending: boolean;
  profileSummary: ProfileSummary | null;
  documents: StoredDocumentRecord[];
  requirementsByPortal: Record<string, DocumentRequirement[]>;
  profileRevealSensitive: boolean;
  profileActionPending: boolean;
  ocrPendingDocId: string | null;
  lastOcrPreview: { docId: string; fileName: string; result: OcrExtractionResult } | null;
  voiceProviders: VoiceProviderInfo[];
  micPermissionState: MicPermissionState;
  voiceListeningState: VoiceListeningState;
  audioLevels: number[];
  interimTranscript: string;
  voiceError: string | null;
  isSpeaking: boolean;

  initialize: () => Promise<() => void>;
  refreshHealth: () => Promise<void>;
  setActiveView: (view: ActiveView) => void;
  showWindow: () => Promise<void>;
  hideWindow: () => Promise<void>;
  toggleWindow: () => Promise<void>;
  sendMessage: (content: string) => Promise<void>;
  retryLastFailedMessage: () => Promise<void>;
  stopGenerating: () => void;
  runTask: (instruction: string, untrustedContext?: { source: string; content: string }) => Promise<void>;
  approveTaskPermission: (approved: boolean) => Promise<void>;
  respondToTaskQuestion: (answer: string) => Promise<void>;
  editReviewField: (fieldId: string, value: string) => Promise<boolean>;
  submitTaskApplication: (approved: boolean) => Promise<void>;
  stopActiveTask: () => Promise<void>;
  refreshTaskState: () => Promise<void>;
  refreshBrowserStatus: () => Promise<void>;
  closeBrowserSession: () => Promise<void>;
  clearHistory: () => Promise<void>;
  acceptCloudConsent: () => Promise<void>;
  setAiProvider: (provider: LLMProviderId, model?: string) => Promise<void>;
  setTokenBudget: (budget: number) => Promise<void>;
  resetUsage: () => Promise<void>;
  updateShortcut: (shortcut: string) => Promise<boolean>;
  toggleAutostart: (enabled: boolean) => Promise<void>;
  toggleAlwaysOnTop: (enabled: boolean) => Promise<void>;
  toggleBackgroundPaused: (paused: boolean) => Promise<void>;
  setTheme: (theme: 'light' | 'dark') => Promise<void>;
  sendWsPing: () => void;
  quitApp: () => Promise<void>;
  restartPreviewSession: () => Promise<void>;
  clearError: () => void;
  refreshProfileAndDocs: (reveal?: boolean) => Promise<void>;
  toggleRevealSensitive: () => Promise<void>;
  saveProfileFields: (
    fields: Array<{
      key: string;
      value: string;
      label?: string;
      category?: ProfileCategory;
      sensitive?: boolean;
    }>,
    source?: 'manual' | 'task_confirmed'
  ) => Promise<boolean>;
  deleteProfileField: (key: string) => Promise<void>;
  clearProfile: () => Promise<void>;
  selectDocumentFile: (payload: {
    fileName: string;
    contentBase64: string;
    mimeType?: string;
    requirementId?: string;
    maxSizeBytes?: number;
    acceptedFormats?: string[];
  }) => Promise<StoredDocumentRecord | null>;
  requestDocumentOcr: (docId: string, permissionGranted: boolean) => Promise<void>;
  clearOcrPreview: () => void;
  saveOcrFieldsToProfile: () => Promise<boolean>;
  deleteDocumentFile: (docId: string) => Promise<void>;
  saveTaskAnswersToProfile: (items: ReviewFieldItem[]) => Promise<number>;
  requestMicrophonePermission: () => Promise<boolean>;
  revokeMicrophonePermission: () => Promise<void>;
  startVoiceListening: () => Promise<void>;
  stopVoiceListening: () => Promise<void>;
  cancelVoiceListening: () => Promise<void>;
  submitSimulatedVoiceTranscript: (
    transcript: string,
    options?: { confidence?: number; simulatedScenario?: string }
  ) => Promise<void>;
  speakText: (text: string) => Promise<void>;
  interruptSpeech: () => void;
  setInputMode: (mode: 'text' | 'voice') => Promise<void>;
  toggleVoiceOutput: (enabled: boolean) => Promise<void>;
  setVoiceProvider: (provider: VoiceProviderId) => Promise<void>;
  setSttLanguage: (lang: string) => Promise<void>;
  setSpeechRate: (rate: number) => Promise<void>;
  toggleNoiseSuppression: (enabled: boolean) => Promise<void>;
  toggleWakeWord: (enabled: boolean) => Promise<boolean>;
  setWakeWordPhrase: (phrase: string) => Promise<boolean>;
  triggerWakeWordTranscript: (transcript: string) => Promise<boolean>;
  clearVoiceError: () => void;
}

const DEFAULT_SETTINGS: AssistantSettings = {
  shortcut: 'CommandOrControl+Shift+Space',
  autostart: false,
  alwaysOnTop: true,
  backgroundPaused: false,
  theme: 'light',
  aiProvider: 'gemini',
  aiModel: 'gemini-4-hydrogen',
  cloudAiConsentAccepted: false,
  tokenBudget: 250000,
  inputMode: 'text',
  voiceOutputEnabled: false,
  micPermissionGranted: false,
  voiceProvider: 'local',
  sttLanguage: 'en-US',
  speechRate: 1.0,
  noiseSuppressionEnabled: true,
  wakeWordEnabled: false,
  wakeWordPhrase: 'hey assistant',
};

const DEFAULT_USAGE: UsageStats = {
  requests: 0,
  inputTokens: 0,
  outputTokens: 0,
};

let apiClient: AssistantApiClient | null = null;
let wsClient: AssistantWsClient | null = null;
let healthTimer: number | null = null;
let activeStreamController: AbortController | null = null;
let lastSpokenTaskKey = '';

function applyThemeClass(theme: 'light' | 'dark') {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }
}

export const useAssistantStore = create<AssistantStoreState>((set, get) => ({
  initialized: false,
  loading: true,
  sending: false,
  streamingText: '',
  activeView: 'chat',
  windowVisible: true,
  quitRequested: false,
  messages: [],
  providers: [],
  usage: DEFAULT_USAGE,
  settings: DEFAULT_SETTINGS,
  connection: null,
  health: null,
  wsStatus: 'disconnected',
  lastPing: null,
  shortcutError: null,
  errorMessage: null,
  chatError: null,
  activeTask: null,
  tools: [],
  auditLogs: [],
  browserStatus: null,
  taskActionPending: false,
  profileSummary: null,
  documents: [],
  requirementsByPortal: {},
  profileRevealSensitive: false,
  profileActionPending: false,
  ocrPendingDocId: null,
  lastOcrPreview: null,
  voiceProviders: [],
  micPermissionState: 'prompt',
  voiceListeningState: 'idle',
  audioLevels: [],
  interimTranscript: '',
  voiceError: null,
  isSpeaking: false,

  initialize: async () => {
    set({ loading: true, errorMessage: null });

    let unlistenTauri = () => {};
    try {
      const conn = await getBackendConnection();
      apiClient = new AssistantApiClient(conn);

      const [
        chatData,
        providerData,
        settings,
        health,
        nativeAutostart,
        shortcutState,
        tools,
        currentTaskData,
        auditLogs,
        browserStatus,
        profileSummary,
        docsPayload,
        voiceProviders,
        micPermissionState,
      ] = await Promise.all([
        apiClient.listMessages(),
        apiClient.listProviders(),
        apiClient.getSettings(),
        apiClient.getHealth(),
        getAutostartEnabled().catch(() => false),
        getShortcutState().catch(() => null),
        apiClient.listTools().catch(() => []),
        apiClient.getCurrentTask().catch(() => ({ task: null, usage: DEFAULT_USAGE })),
        apiClient.listAuditLogs().catch(() => []),
        apiClient.getBrowserStatus().catch(() => null),
        apiClient.getProfile(false).catch(() => null),
        apiClient.listDocuments().catch(() => ({ documents: [], requirementsByPortal: {} })),
        apiClient.listVoiceProviders().catch(() => []),
        queryMicrophonePermission().catch(() => 'prompt' as MicPermissionState),
      ]);

      const mergedSettings: AssistantSettings = {
        ...DEFAULT_SETTINGS,
        ...settings,
        autostart: isTauriRuntime() ? nativeAutostart : settings.autostart,
        shortcut: shortcutState?.shortcut || settings.shortcut,
      };
      applyThemeClass(mergedSettings.theme);

      if (wsClient) wsClient.disconnect();
      wsClient = new AssistantWsClient(conn, {
        onStatusChange: (wsStatus) => set({ wsStatus }),
        onBackgroundPaused: (paused) =>
          set((s) => ({
            settings: { ...s.settings, backgroundPaused: paused },
          })),
        onTaskUpdated: (activeTask) => {
          set({ activeTask });
          if (get().settings.voiceOutputEnabled && activeTask) {
            const promptText =
              activeTask.pendingQuestion?.question ||
              activeTask.pendingPermission?.prompt ||
              (activeTask.phase === 'AWAITING_SUBMISSION_APPROVAL'
                ? 'Please review your filled form details before approving submission.'
                : '');
            const dedupeKey = `${activeTask.id}:${activeTask.phase}:${promptText}`;
            if (promptText && dedupeKey !== lastSpokenTaskKey) {
              lastSpokenTaskKey = dedupeKey;
              void get().speakText(promptText);
            }
          }
        },
        onAuditLogged: (entry) =>
          set((s) => ({
            auditLogs: [...s.auditLogs.filter((a) => a.id !== entry.id), entry].slice(-100),
          })),
        onBrowserStatus: (nextBrowser) => set({ browserStatus: nextBrowser }),
        onPong: (latencyMs, timestamp) => set({ lastPing: { latencyMs, timestamp } }),
        onError: (msg) => set({ errorMessage: msg }),
      });
      wsClient.connect();

      if (healthTimer !== null) clearInterval(healthTimer);
      healthTimer = window.setInterval(() => {
        if (!get().quitRequested) {
          void get().refreshHealth();
          const currentPhase = get().activeTask?.phase;
          if (
            currentPhase &&
            !['COMPLETED', 'FAILED', 'CANCELLED', 'IDLE'].includes(currentPhase)
          ) {
            void get().refreshTaskState();
          }
        }
      }, 2500);

      unlistenTauri = await subscribeToTauriEvents({
        onNavigate: (view) => set({ activeView: view, windowVisible: true }),
        onBackgroundPaused: (paused) =>
          set((s) => ({
            settings: { ...s.settings, backgroundPaused: paused },
          })),
        onVisibility: (visible) => set({ windowVisible: visible }),
        onBackendStatus: () => {
          void get().refreshHealth();
        },
      });

      set({
        initialized: true,
        loading: false,
        quitRequested: false,
        connection: conn,
        messages: chatData.messages,
        usage: providerData.usage ?? chatData.usage ?? DEFAULT_USAGE,
        providers: providerData.providers,
        settings: mergedSettings,
        health,
        tools,
        activeTask: currentTaskData.task,
        auditLogs,
        browserStatus,
        profileSummary,
        documents: docsPayload.documents,
        requirementsByPortal: docsPayload.requirementsByPortal,
        voiceProviders,
        micPermissionState:
          micPermissionState === 'denied' || micPermissionState === 'unavailable'
            ? micPermissionState
            : mergedSettings.micPermissionGranted
              ? 'granted'
              : micPermissionState,
      });
      syncWakeWordMonitor(get, set);
    } catch (err) {
      set({
        initialized: true,
        loading: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to connect to local service.',
      });
    }

    return () => {
      unlistenTauri();
      activeStreamController?.abort();
      desktopVoiceController.stopWakeWordMonitor();
      void desktopVoiceController.abortCapture();
      desktopVoiceController.interruptSpeech();
      if (healthTimer !== null) {
        clearInterval(healthTimer);
        healthTimer = null;
      }
      if (wsClient) {
        wsClient.disconnect();
        wsClient = null;
      }
    };
  },

  refreshHealth: async () => {
    if (!apiClient || get().quitRequested) return;
    try {
      const health = await apiClient.getHealth();
      set({ health });
    } catch {
      set({ health: null });
    }
  },

  setActiveView: (activeView) => set({ activeView }),

  showWindow: async () => {
    await showAssistantWindow();
    set({ windowVisible: true });
  },

  hideWindow: async () => {
    await hideAssistantWindow();
    set({ windowVisible: false });
  },

  toggleWindow: async () => {
    if (get().windowVisible) {
      await get().hideWindow();
    } else {
      await get().showWindow();
    }
  },

  sendMessage: async (content) => {
    const trimmed = content.trim();
    if (!trimmed || !apiClient || get().sending) return;

    activeStreamController?.abort();
    activeStreamController = new AbortController();

    set({ sending: true, streamingText: '', chatError: null, errorMessage: null });

    let addedUserMsg = false;

    await apiClient.streamMessage(
      trimmed,
      {
        onStart: (userMessage) => {
          addedUserMsg = true;
          set((s) => ({
            messages: [...s.messages, userMessage],
          }));
        },
        onDelta: (chunk) => {
          set((s) => ({ streamingText: s.streamingText + chunk }));
        },
        onDone: ({ userMessage, assistantMessage, usage }) => {
          activeStreamController = null;
          set((s) => {
            const base = addedUserMsg ? s.messages : [...s.messages, userMessage];
            return {
              sending: false,
              streamingText: '',
              messages: [...base, assistantMessage],
              usage,
              chatError: null,
            };
          });
          if (get().settings.voiceOutputEnabled && assistantMessage.content) {
            void get().speakText(assistantMessage.content);
          }
        },
        onError: (err) => {
          activeStreamController = null;
          set({
            sending: false,
            streamingText: '',
            chatError:
              err.code === 'cancelled'
                ? null
                : {
                    code: err.code,
                    message: err.message,
                    retryable: err.retryable,
                    failedPrompt: trimmed,
                  },
          });
        },
      },
      activeStreamController.signal
    );
  },

  retryLastFailedMessage: async () => {
    const failedPrompt = get().chatError?.failedPrompt;
    if (!failedPrompt) return;
    await get().sendMessage(failedPrompt);
  },

  stopGenerating: () => {
    activeStreamController?.abort();
    activeStreamController = null;
  },

  runTask: async (instruction, untrustedContext) => {
    const trimmed = instruction.trim();
    if (!trimmed || !apiClient || get().taskActionPending) return;
    set({ taskActionPending: true, errorMessage: null });
    try {
      const task = await apiClient.runTask(trimmed, untrustedContext);
      set({ activeTask: task, taskActionPending: false });
    } catch (err) {
      set({
        taskActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to start task.',
      });
    }
  },

  approveTaskPermission: async (approved) => {
    const task = get().activeTask;
    if (!apiClient || !task?.pendingPermission) return;
    set({ taskActionPending: true, errorMessage: null });
    try {
      const updated = await apiClient.approveTaskPermission(
        task.id,
        task.pendingPermission.stepId,
        approved
      );
      set({ activeTask: updated, taskActionPending: false });
    } catch (err) {
      set({
        taskActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to submit permission decision.',
      });
    }
  },

  respondToTaskQuestion: async (answer) => {
    const task = get().activeTask;
    const trimmed = answer.trim();
    if (!apiClient || !task?.pendingQuestion || !trimmed) return;
    set({ taskActionPending: true, errorMessage: null });
    try {
      const updated = await apiClient.respondToTaskQuestion(
        task.id,
        task.pendingQuestion.stepId,
        trimmed
      );
      set({ activeTask: updated, taskActionPending: false });
    } catch (err) {
      set({
        taskActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to submit answer.',
      });
    }
  },

  editReviewField: async (fieldId, value) => {
    const task = get().activeTask;
    const trimmed = value.trim();
    if (!apiClient || !task || !trimmed) return false;
    set({ taskActionPending: true, errorMessage: null });
    try {
      const updated = await apiClient.editTaskReviewField(task.id, fieldId, trimmed);
      set({ activeTask: updated, taskActionPending: false });
      return true;
    } catch (err) {
      set({
        taskActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to update review field.',
      });
      return false;
    }
  },

  submitTaskApplication: async (approved) => {
    const task = get().activeTask;
    if (!apiClient || !task) return;
    set({ taskActionPending: true, errorMessage: null });
    try {
      const updated = await apiClient.submitTaskApplication(task.id, approved);
      set({ activeTask: updated, taskActionPending: false });
    } catch (err) {
      set({
        taskActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Failed to apply submission decision.',
      });
    }
  },

  stopActiveTask: async () => {
    const task = get().activeTask;
    if (!task) return;
    wsClient?.sendStop(task.id);
    if (!apiClient) return;
    try {
      const updated = await apiClient.stopTask(task.id);
      set({ activeTask: updated, taskActionPending: false });
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to stop task.',
      });
    }
  },

  refreshTaskState: async () => {
    if (!apiClient) return;
    try {
      const [taskData, auditLogs, browserStatus] = await Promise.all([
        apiClient.getCurrentTask(),
        apiClient.listAuditLogs(),
        apiClient.getBrowserStatus().catch(() => get().browserStatus),
      ]);
      set({ activeTask: taskData.task, usage: taskData.usage, auditLogs, browserStatus });
    } catch {
      // Ignore silent background refresh errors
    }
  },

  refreshBrowserStatus: async () => {
    if (!apiClient) return;
    try {
      const browserStatus = await apiClient.getBrowserStatus();
      set({ browserStatus });
    } catch {
      // Ignore transient poll errors
    }
  },

  closeBrowserSession: async () => {
    if (!apiClient) return;
    set({ errorMessage: null });
    try {
      const browserStatus = await apiClient.closeBrowser();
      set({ browserStatus });
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to close browser window.',
      });
    }
  },

  clearHistory: async () => {
    if (!apiClient) return;
    set({ errorMessage: null, chatError: null });
    try {
      await apiClient.clearMessages();
      set({ messages: [], streamingText: '' });
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to clear message history.',
      });
    }
  },

  acceptCloudConsent: async () => {
    if (!apiClient) return;
    set({ errorMessage: null, chatError: null });
    try {
      const updated = await apiClient.updateSettings({ cloudAiConsentAccepted: true });
      set((s) => ({ settings: { ...s.settings, ...updated } }));
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to save Cloud AI preference.',
      });
    }
  },

  setAiProvider: async (aiProvider, aiModel) => {
    if (!apiClient) return;
    set({ errorMessage: null, chatError: null });
    try {
      const updated = await apiClient.updateSettings({ aiProvider, aiModel });
      set((s) => ({ settings: { ...s.settings, ...updated } }));
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to update AI provider.',
      });
    }
  },

  setTokenBudget: async (tokenBudget) => {
    if (!apiClient) return;
    set({ errorMessage: null });
    try {
      const updated = await apiClient.updateSettings({ tokenBudget });
      set((s) => ({ settings: { ...s.settings, ...updated } }));
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to update token limit.',
      });
    }
  },

  resetUsage: async () => {
    if (!apiClient) return;
    set({ errorMessage: null });
    try {
      const usage = await apiClient.resetUsage();
      set({ usage, chatError: null });
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to reset usage counters.',
      });
    }
  },

  updateShortcut: async (shortcut) => {
    set({ shortcutError: null, errorMessage: null });
    try {
      const state = await updateGlobalShortcut(shortcut);
      if (apiClient) {
        const updated = await apiClient.updateSettings({ shortcut: state.shortcut });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } else {
        set((s) => ({ settings: { ...s.settings, shortcut: state.shortcut } }));
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Shortcut could not be updated.';
      set({ shortcutError: msg });
      return false;
    }
  },

  toggleAutostart: async (enabled) => {
    set({ errorMessage: null });
    try {
      const confirmed = await setAutostartEnabled(enabled);
      if (apiClient) {
        const updated = await apiClient.updateSettings({ autostart: confirmed });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } else {
        set((s) => ({ settings: { ...s.settings, autostart: confirmed } }));
      }
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to update startup setting.',
      });
    }
  },

  toggleAlwaysOnTop: async (enabled) => {
    set({ errorMessage: null });
    try {
      const confirmed = await setWindowAlwaysOnTop(enabled);
      if (apiClient) {
        const updated = await apiClient.updateSettings({ alwaysOnTop: confirmed });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } else {
        set((s) => ({ settings: { ...s.settings, alwaysOnTop: confirmed } }));
      }
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to update window pin state.',
      });
    }
  },

  toggleBackgroundPaused: async (paused) => {
    set({ errorMessage: null });
    try {
      await setNativeBackgroundPaused(paused);
      if (apiClient) {
        const updated = await apiClient.updateSettings({ backgroundPaused: paused });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } else {
        set((s) => ({ settings: { ...s.settings, backgroundPaused: paused } }));
      }
      wsClient?.sendBackgroundPause(paused);
      await get().refreshHealth();
    } catch (err) {
      set({
        errorMessage: err instanceof Error ? err.message : 'Failed to toggle background state.',
      });
    }
  },

  setTheme: async (theme) => {
    applyThemeClass(theme);
    set((s) => ({ settings: { ...s.settings, theme } }));
    if (apiClient) {
      try {
        await apiClient.updateSettings({ theme });
      } catch {
        // Non-fatal UI preference error
      }
    }
  },

  sendWsPing: () => {
    wsClient?.sendPing();
  },

  quitApp: async () => {
    activeStreamController?.abort();
    desktopVoiceController.stopWakeWordMonitor();
    await desktopVoiceController.abortCapture();
    desktopVoiceController.interruptSpeech();
    set({
      quitRequested: true,
      windowVisible: false,
      wsStatus: 'disconnected',
      health: null,
      isSpeaking: false,
      voiceListeningState: 'idle',
    });
    if (healthTimer !== null) {
      clearInterval(healthTimer);
      healthTimer = null;
    }
    wsClient?.disconnect();
    await quitAssistantApp();
  },

  restartPreviewSession: async () => {
    await get().initialize();
    set({ windowVisible: true });
  },

  clearError: () => set({ errorMessage: null, shortcutError: null, chatError: null }),

  refreshProfileAndDocs: async (reveal) => {
    if (!apiClient) return;
    const shouldReveal = typeof reveal === 'boolean' ? reveal : get().profileRevealSensitive;
    try {
      const [profileSummary, docsPayload] = await Promise.all([
        apiClient.getProfile(shouldReveal),
        apiClient.listDocuments(),
      ]);
      set({
        profileSummary,
        documents: docsPayload.documents,
        requirementsByPortal: docsPayload.requirementsByPortal,
      });
    } catch (err) {
      set({
        errorMessage:
          err instanceof Error ? err.message : 'Failed to refresh profile and documents.',
      });
    }
  },

  toggleRevealSensitive: async () => {
    const nextReveal = !get().profileRevealSensitive;
    set({ profileRevealSensitive: nextReveal });
    await get().refreshProfileAndDocs(nextReveal);
  },

  saveProfileFields: async (fields, source = 'manual') => {
    if (!apiClient || fields.length === 0) return false;
    set({ profileActionPending: true, errorMessage: null });
    try {
      await apiClient.saveProfileFields(fields, source);
      const refreshed = await apiClient.getProfile(get().profileRevealSensitive);
      set({ profileSummary: refreshed, profileActionPending: false });
      return true;
    } catch (err) {
      set({
        profileActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Could not save profile details.',
      });
      return false;
    }
  },

  deleteProfileField: async (key) => {
    if (!apiClient) return;
    set({ profileActionPending: true, errorMessage: null });
    try {
      await apiClient.deleteProfileField(key);
      const refreshed = await apiClient.getProfile(get().profileRevealSensitive);
      set({ profileSummary: refreshed, profileActionPending: false });
    } catch (err) {
      set({
        profileActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Could not remove profile field.',
      });
    }
  },

  clearProfile: async () => {
    if (!apiClient) return;
    set({ profileActionPending: true, errorMessage: null });
    try {
      const profileSummary = await apiClient.clearProfile();
      set({ profileSummary, profileActionPending: false });
    } catch (err) {
      set({
        profileActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Could not clear profile.',
      });
    }
  },

  selectDocumentFile: async (payload) => {
    if (!apiClient) return null;
    set({ profileActionPending: true, errorMessage: null });
    try {
      const res = await apiClient.selectDocument(payload);
      const docsPayload = await apiClient.listDocuments();
      set({
        documents: docsPayload.documents,
        requirementsByPortal: docsPayload.requirementsByPortal,
        profileActionPending: false,
      });
      return res.document;
    } catch (err) {
      set({
        profileActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'File could not be validated.',
      });
      return null;
    }
  },

  requestDocumentOcr: async (docId, permissionGranted) => {
    if (!apiClient) return;
    set({ ocrPendingDocId: docId, errorMessage: null });
    try {
      const { document, ocrResult } = await apiClient.runDocumentOcr(docId, permissionGranted);
      const docsPayload = await apiClient.listDocuments();
      set({
        documents: docsPayload.documents,
        requirementsByPortal: docsPayload.requirementsByPortal,
        ocrPendingDocId: null,
        lastOcrPreview: {
          docId: document.id,
          fileName: document.originalName,
          result: ocrResult,
        },
      });
    } catch (err) {
      set({
        ocrPendingDocId: null,
        errorMessage: err instanceof Error ? err.message : 'Document OCR failed.',
      });
    }
  },

  clearOcrPreview: () => set({ lastOcrPreview: null }),

  saveOcrFieldsToProfile: async () => {
    const preview = get().lastOcrPreview;
    if (!preview || !preview.result.ok) return false;
    const entries = Object.entries(preview.result.extractedFields).map(([key, item]) => ({
      key,
      value: item.value,
      label: item.label,
    }));
    if (entries.length === 0) return false;
    const ok = await get().saveProfileFields(entries, 'manual');
    if (ok) {
      set({ lastOcrPreview: null });
    }
    return ok;
  },

  deleteDocumentFile: async (docId) => {
    if (!apiClient) return;
    set({ profileActionPending: true, errorMessage: null });
    try {
      await apiClient.deleteDocument(docId);
      const docsPayload = await apiClient.listDocuments();
      const currentPreview = get().lastOcrPreview;
      set({
        documents: docsPayload.documents,
        requirementsByPortal: docsPayload.requirementsByPortal,
        profileActionPending: false,
        lastOcrPreview: currentPreview?.docId === docId ? null : currentPreview,
      });
    } catch (err) {
      set({
        profileActionPending: false,
        errorMessage: err instanceof Error ? err.message : 'Could not delete document.',
      });
    }
  },

  saveTaskAnswersToProfile: async (items) => {
    if (!apiClient || items.length === 0) return 0;
    const labelToKey: Array<{ re: RegExp; key: string; label: string; category: ProfileCategory; sensitive: boolean }> = [
      { re: /\bfull\s*name\b|\bapplicant\s*name\b|\byour\s*name\b/i, key: 'fullName', label: 'Full Name', category: 'identity', sensitive: false },
      { re: /\bdate\s*of\s*birth\b|\bdob\b/i, key: 'dob', label: 'Date of Birth', category: 'identity', sensitive: true },
      { re: /\bemail\b/i, key: 'email', label: 'Email Address', category: 'contact', sensitive: false },
      { re: /\bphone\b|\bmobile\b/i, key: 'phone', label: 'Phone Number', category: 'contact', sensitive: true },
      { re: /\baddress\b/i, key: 'address', label: 'Residential Address', category: 'contact', sensitive: true },
      { re: /\bcollege\b|\binstitution\b|\buniversity\b/i, key: 'collegeName', label: 'College / Institution', category: 'academic', sensitive: false },
      { re: /\bcourse\b|\bprogram\b|\bdegree\b/i, key: 'courseName', label: 'Course / Program', category: 'academic', sensitive: false },
      { re: /\bapaar\b/i, key: 'apaarId', label: 'APAAR ID (12-digit)', category: 'academic', sensitive: true },
      { re: /\bdomicile\b/i, key: 'domicileStatus', label: 'Domicile Status', category: 'identity', sensitive: false },
      { re: /\bincome\b/i, key: 'incomeBracket', label: 'Annual Family Income Bracket', category: 'financial', sensitive: true },
      { re: /\baccount\s*holder\b/i, key: 'accountHolderName', label: 'Bank Account Holder Name', category: 'financial', sensitive: false },
      { re: /\bifsc\b/i, key: 'ifscCode', label: 'Bank IFSC Code', category: 'financial', sensitive: true },
    ];
    const forbiddenRe = /\b(password|passcode|pin|otp|cvv|secret|token)\b/i;
    const fieldsToSave: Array<{
      key: string;
      value: string;
      label: string;
      category: ProfileCategory;
      sensitive: boolean;
    }> = [];
    const seen = new Set<string>();

    for (const item of items) {
      if (item.controlType === 'checkbox' || item.controlType === 'file') continue;
      if (!item.value || item.value === 'Confirmed (Yes)' || item.value === 'No') continue;
      if (forbiddenRe.test(item.label)) continue;
      const meta = labelToKey.find((m) => m.re.test(item.label));
      if (!meta || seen.has(meta.key)) continue;
      seen.add(meta.key);
      fieldsToSave.push({
        key: meta.key,
        value: item.value,
        label: meta.label,
        category: meta.category,
        sensitive: meta.sensitive,
      });
    }

    if (fieldsToSave.length === 0) return 0;
    const ok = await get().saveProfileFields(fieldsToSave, 'task_confirmed');
    return ok ? fieldsToSave.length : 0;
  },

  requestMicrophonePermission: async () => {
    set({ voiceError: null });
    const result = await requestMicrophoneAccess();
    const granted = result.state === 'granted';
    set({
      micPermissionState: result.state,
      voiceError: result.errorMessage ?? null,
    });
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ micPermissionGranted: granted });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal settings sync error
      }
    }
    return granted;
  },

  revokeMicrophonePermission: async () => {
    desktopVoiceController.stopWakeWordMonitor();
    await desktopVoiceController.abortCapture();
    set({
      micPermissionState: 'prompt',
      voiceListeningState: 'idle',
      audioLevels: [],
      interimTranscript: '',
      voiceError: null,
    });
    if (apiClient) {
      const updated = await apiClient.updateSettings({
        micPermissionGranted: false,
        wakeWordEnabled: false,
      });
      set((s) => ({ settings: { ...s.settings, ...updated } }));
    }
  },

  startVoiceListening: async () => {
    if (get().settings.backgroundPaused) {
      set({ voiceError: 'Background assistant is paused. Resume it before using voice.' });
      return;
    }
    // Barge-in: immediately stop assistant speech when user presses Speak
    get().interruptSpeech();
    set({ voiceError: null, interimTranscript: '', audioLevels: [] });

    if (!get().settings.micPermissionGranted) {
      const ok = await get().requestMicrophonePermission();
      if (!ok) {
        set({ voiceListeningState: 'error' });
        return;
      }
    }

    try {
      set({ voiceListeningState: 'listening' });
      await desktopVoiceController.startCapture({
        language: get().settings.sttLanguage,
        noiseSuppressionEnabled: get().settings.noiseSuppressionEnabled,
        onLevels: (audioLevels) => {
          if (get().voiceListeningState === 'listening') {
            set({ audioLevels });
          }
        },
        onInterimTranscript: (interimTranscript) => {
          set({ interimTranscript });
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start microphone listening.';
      set({
        voiceListeningState: 'error',
        audioLevels: [],
        voiceError: msg,
      });
      if (msg.toLowerCase().includes('denied')) {
        set({ micPermissionState: 'denied' });
      }
    }
  },

  stopVoiceListening: async () => {
    if (!desktopVoiceController.isCapturing()) {
      set({ voiceListeningState: 'idle', audioLevels: [] });
      return;
    }
    set({ voiceListeningState: 'processing', audioLevels: [] });
    const captured = await desktopVoiceController.stopCapture();

    if (captured.recognitionError === 'mic_denied') {
      set({
        voiceListeningState: 'error',
        micPermissionState: 'denied',
        voiceError: 'Microphone permission denied. Allow mic access or switch to typing.',
      });
      return;
    }

    if (!apiClient) {
      set({ voiceListeningState: 'idle' });
      return;
    }

    try {
      const stt = await apiClient.transcribeVoice({
        audioBase64: captured.audioBase64 || undefined,
        mimeType: captured.mimeType,
        clientTranscript: captured.clientTranscript,
        confidence: captured.confidence,
        language: get().settings.sttLanguage,
        providerId: get().settings.voiceProvider,
      });

      if (!stt.ok || !stt.transcript) {
        set({
          voiceListeningState: 'error',
          interimTranscript: '',
          voiceError:
            stt.message ||
            'No clear speech was detected. Try speaking again or switch to typing.',
        });
        return;
      }

      set({ voiceListeningState: 'idle', interimTranscript: '', voiceError: null });
      await dispatchRecognizedVoiceCommand(get, stt.transcript);
      syncWakeWordMonitor(get, set);
    } catch (err) {
      set({
        voiceListeningState: 'error',
        interimTranscript: '',
        voiceError:
          err instanceof Error
            ? err.message
            : 'Speech recognition failed. You can switch to text anytime.',
      });
    }
  },

  cancelVoiceListening: async () => {
    await desktopVoiceController.abortCapture();
    set({
      voiceListeningState: 'idle',
      audioLevels: [],
      interimTranscript: '',
      voiceError: null,
    });
  },

  submitSimulatedVoiceTranscript: async (transcript, options) => {
    if (!apiClient) return;
    get().interruptSpeech();
    set({ voiceListeningState: 'processing', voiceError: null });
    try {
      const stt = await apiClient.transcribeVoice({
        clientTranscript: transcript,
        confidence: options?.confidence,
        simulatedScenario: options?.simulatedScenario,
        language: get().settings.sttLanguage,
        providerId: get().settings.voiceProvider,
      });
      if (!stt.ok || !stt.transcript) {
        set({
          voiceListeningState: 'error',
          voiceError: stt.message || 'Voice command was not clear enough.',
        });
        return;
      }
      set({ voiceListeningState: 'idle', voiceError: null });
      await dispatchRecognizedVoiceCommand(get, stt.transcript);
    } catch (err) {
      set({
        voiceListeningState: 'error',
        voiceError: err instanceof Error ? err.message : 'Voice transcription error.',
      });
    }
  },

  speakText: async (text) => {
    if (!apiClient || !text.trim()) return;
    try {
      const tts = await apiClient.synthesizeSpeech({
        text: text.trim().slice(0, 2400),
        language: get().settings.sttLanguage,
        speechRate: get().settings.speechRate,
        providerId: get().settings.voiceProvider,
      });
      if (!tts.ok) return;
      await desktopVoiceController.playSpeech({
        speechText: tts.speechText,
        audioBase64: tts.audioBase64,
        mimeType: tts.mimeType,
        speechRate: get().settings.speechRate,
        language: get().settings.sttLanguage,
        onStart: () => set({ isSpeaking: true }),
        onEnd: () => set({ isSpeaking: false }),
      });
    } catch {
      set({ isSpeaking: false });
    }
  },

  interruptSpeech: () => {
    desktopVoiceController.interruptSpeech();
    set({ isSpeaking: false });
  },

  setInputMode: async (inputMode) => {
    set((s) => ({ settings: { ...s.settings, inputMode }, voiceError: null }));
    if (inputMode === 'text' && desktopVoiceController.isCapturing()) {
      await get().cancelVoiceListening();
    }
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ inputMode });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  toggleVoiceOutput: async (voiceOutputEnabled) => {
    if (!voiceOutputEnabled) {
      get().interruptSpeech();
    }
    set((s) => ({ settings: { ...s.settings, voiceOutputEnabled } }));
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ voiceOutputEnabled });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  setVoiceProvider: async (voiceProvider) => {
    set((s) => ({ settings: { ...s.settings, voiceProvider }, voiceError: null }));
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ voiceProvider });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  setSttLanguage: async (sttLanguage) => {
    set((s) => ({ settings: { ...s.settings, sttLanguage } }));
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ sttLanguage });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  setSpeechRate: async (speechRate) => {
    set((s) => ({ settings: { ...s.settings, speechRate } }));
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ speechRate });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  toggleNoiseSuppression: async (noiseSuppressionEnabled) => {
    set((s) => ({ settings: { ...s.settings, noiseSuppressionEnabled } }));
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ noiseSuppressionEnabled });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        // Non-fatal
      }
    }
  },

  toggleWakeWord: async (enabled) => {
    set({ voiceError: null });
    if (enabled && !get().settings.micPermissionGranted) {
      const granted = await get().requestMicrophonePermission();
      if (!granted) {
        return false;
      }
    }
    if (!enabled) {
      desktopVoiceController.stopWakeWordMonitor();
    }
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ wakeWordEnabled: enabled });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        set((s) => ({ settings: { ...s.settings, wakeWordEnabled: enabled } }));
      }
    } else {
      set((s) => ({ settings: { ...s.settings, wakeWordEnabled: enabled } }));
    }
    syncWakeWordMonitor(get, set);
    return get().settings.wakeWordEnabled;
  },

  setWakeWordPhrase: async (phrase) => {
    const cleaned = phrase.trim().toLowerCase();
    if (cleaned.length < 3 || cleaned.length > 40) {
      set({ voiceError: 'Wake phrase must be between 3 and 40 characters.' });
      return false;
    }
    set({ voiceError: null });
    if (apiClient) {
      try {
        const updated = await apiClient.updateSettings({ wakeWordPhrase: cleaned });
        set((s) => ({ settings: { ...s.settings, ...updated } }));
      } catch {
        set((s) => ({ settings: { ...s.settings, wakeWordPhrase: cleaned } }));
      }
    } else {
      set((s) => ({ settings: { ...s.settings, wakeWordPhrase: cleaned } }));
    }
    syncWakeWordMonitor(get, set);
    return true;
  },

  triggerWakeWordTranscript: async (transcript) => {
    if (!apiClient) return false;
    try {
      const match = await apiClient.evaluateWakeWord(transcript);
      if (!match.detected) return false;
      get().interruptSpeech();
      if (match.commandText) {
        await dispatchRecognizedVoiceCommand(get, match.commandText);
      } else {
        await get().startVoiceListening();
      }
      return true;
    } catch (err) {
      set({
        voiceError: err instanceof Error ? err.message : 'Wake-word evaluation failed.',
      });
      return false;
    }
  },

  clearVoiceError: () => set({ voiceError: null, voiceListeningState: 'idle' }),
}));

function syncWakeWordMonitor(
  get: () => AssistantStoreState,
  set: (
    partial:
      | Partial<AssistantStoreState>
      | ((state: AssistantStoreState) => Partial<AssistantStoreState>)
  ) => void
): void {
  const state = get();
  const shouldRun =
    state.settings.wakeWordEnabled &&
    state.settings.micPermissionGranted &&
    !state.settings.backgroundPaused &&
    !state.quitRequested;

  if (!shouldRun) {
    desktopVoiceController.stopWakeWordMonitor();
    if (state.voiceListeningState === 'wake_listening') {
      set({ voiceListeningState: 'idle' });
    }
    return;
  }

  const started = desktopVoiceController.startWakeWordMonitor({
    phrase: state.settings.wakeWordPhrase,
    language: state.settings.sttLanguage,
    onWakeDetected: (commandText, exactWakeOnly) => {
      void (async () => {
        if (!exactWakeOnly && commandText) {
          await dispatchRecognizedVoiceCommand(get, commandText);
          syncWakeWordMonitor(get, set);
        } else {
          await get().startVoiceListening();
        }
      })();
    },
    onError: (reason) => {
      set({ voiceError: reason, voiceListeningState: 'error' });
    },
  });
  if (started && state.voiceListeningState === 'idle') {
    set({ voiceListeningState: 'wake_listening' });
  }
}

async function dispatchRecognizedVoiceCommand(
  get: () => AssistantStoreState,
  transcript: string
): Promise<void> {
  const cleaned = transcript.trim();
  if (!cleaned) return;
  const lower = cleaned.toLowerCase();
  const state = get();
  const activeTask = state.activeTask;

  // Voice barge-in command to stop active speech or task cleanly
  if (lower === 'stop speaking' || lower === 'be quiet' || lower === 'mute') {
    state.interruptSpeech();
    return;
  }

  if (state.activeView === 'tasks' && activeTask) {
    if (activeTask.phase === 'WAITING_FOR_USER' && activeTask.pendingQuestion) {
      await state.respondToTaskQuestion(cleaned);
      return;
    }
    if (activeTask.phase === 'AWAITING_PERMISSION' && activeTask.pendingPermission) {
      if (/\b(allow|yes|approve|proceed|ok|okay|confirm)\b/i.test(lower)) {
        await state.approveTaskPermission(true);
        return;
      }
      if (/\b(deny|no|cancel|reject|stop)\b/i.test(lower)) {
        await state.approveTaskPermission(false);
        return;
      }
    }
    if (
      activeTask.phase === 'AWAITING_SUBMISSION_APPROVAL' &&
      /\b(cancel without submitting|do not submit|cancel submission)\b/i.test(lower)
    ) {
      await state.submitTaskApplication(false);
      return;
    }
    await state.runTask(cleaned);
    return;
  }

  await state.sendMessage(cleaned);
}
