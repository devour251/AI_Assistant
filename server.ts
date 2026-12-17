import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import { AgentOrchestrator } from './server/agent/orchestrator.ts';
import type { TaskRecord } from './server/agent/types.ts';
import { BrowserManager } from './server/browser/manager.ts';
import { extractDocumentInfoWithPermission } from './server/documents/ocr.ts';
import { buildDocumentChecklist, listAllPortalRequirements } from './server/documents/requirements.ts';
import { DocumentValidationError, RestrictedDocumentVault } from './server/documents/vault.ts';
import { PHASE2_SYSTEM_PROMPT } from './server/llm/prompts.ts';
import { LLMProviderRegistry } from './server/llm/registry.ts';
import { LLMProviderError, type ConversationTurn, type LLMProviderId } from './server/llm/types.ts';
import type { ProfileCategory } from './server/profile/types.ts';
import { EncryptedProfileVault, ProfileValidationError } from './server/profile/vault.ts';
import { redactSensitiveText } from './server/safety/redaction.ts';
import type { AuditLogEntry } from './server/safety/types.ts';
import { createSamplePortalRouter } from './server/sample-portal/router.ts';
import { createDefaultToolRegistry } from './server/tools/builtin.ts';
import type { ToolRegistry } from './server/tools/registry.ts';
import { VoiceEngineRegistry } from './server/voice/providers.ts';
import { VoiceEngineError, type VoiceProviderId } from './server/voice/types.ts';
import { extractWakeWordCommand } from './server/voice/wakeWord.ts';

const PORT = 3000;
const HOST = '0.0.0.0';
const DATA_DIR = path.resolve(process.cwd(), '.assistant_preview_data');
const STATE_FILE = path.join(DATA_DIR, 'phase1_state.json');

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  createdAt: string;
  provider?: string;
  model?: string;
}

export interface AssistantSettings {
  shortcut: string;
  autostart: boolean;
  alwaysOnTop: boolean;
  backgroundPaused: boolean;
  theme: 'light' | 'dark';
  aiProvider: LLMProviderId;
  aiModel: string;
  cloudAiConsentAccepted: boolean;
  tokenBudget: number;
  inputMode: 'text' | 'voice';
  voiceOutputEnabled: boolean;
  micPermissionGranted: boolean;
  voiceProvider: VoiceProviderId;
  sttLanguage: string;
  speechRate: number;
  noiseSuppressionEnabled: boolean;
  wakeWordEnabled: boolean;
  wakeWordPhrase: string;
}

export interface UsageStats {
  requests: number;
  inputTokens: number;
  outputTokens: number;
}

interface PersistedState {
  messages: ChatMessage[];
  settings: AssistantSettings;
  usage: UsageStats;
  lastInteractionId: string | null;
  activeTask: TaskRecord | null;
  auditLogs: AuditLogEntry[];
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

function loadPersistedState(): PersistedState {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STATE_FILE)) {
      const raw = fs.readFileSync(STATE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      return {
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
        settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
        usage: { ...DEFAULT_USAGE, ...(parsed.usage ?? {}) },
        lastInteractionId: typeof parsed.lastInteractionId === 'string' ? parsed.lastInteractionId : null,
        activeTask: parsed.activeTask ?? null,
        auditLogs: Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [],
      };
    }
  } catch {
    // Fall back to clean initial state if state file is unreadable
  }
  return {
    messages: [],
    settings: { ...DEFAULT_SETTINGS },
    usage: { ...DEFAULT_USAGE },
    lastInteractionId: null,
    activeTask: null,
    auditLogs: [],
  };
}

function savePersistedState(state: PersistedState): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  }
  const tmpFile = `${STATE_FILE}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmpFile, STATE_FILE);
}

const ALLOWED_STATIC_ORIGINS = new Set([
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
]);

function isOriginAllowed(req: express.Request | http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (ALLOWED_STATIC_ORIGINS.has(origin)) return true;
  try {
    const parsedOrigin = new URL(origin);
    const forwardedHost = req.headers['x-forwarded-host'];
    const hostHeader = Array.isArray(forwardedHost)
      ? forwardedHost[0]
      : forwardedHost || req.headers.host;
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function createServer(options?: {
  registry?: LLMProviderRegistry;
  toolRegistry?: ToolRegistry;
  browserManager?: BrowserManager;
  profileVault?: EncryptedProfileVault;
  documentVault?: RestrictedDocumentVault;
  voiceRegistry?: VoiceEngineRegistry;
}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  const state = loadPersistedState();
  const browserManager = options?.browserManager ?? new BrowserManager();
  const registry = options?.registry ?? new LLMProviderRegistry();
  const voiceRegistry = options?.voiceRegistry ?? new VoiceEngineRegistry();
  const profileVault = options?.profileVault ?? new EncryptedProfileVault(DATA_DIR);
  const documentVault = options?.documentVault ?? new RestrictedDocumentVault(DATA_DIR);
  const toolRegistry =
    options?.toolRegistry ??
    createDefaultToolRegistry({
      browserManager,
      profileVault,
      documentVault,
      getAiProviderId: () => state.settings.aiProvider,
    });
  const sessionToken = crypto.randomBytes(32).toString('hex');
  const startedAt = Date.now();

  // Safe local sample portal for Playwright browser automation tests
  app.use('/sample-portal', createSamplePortalRouter());

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  const broadcastWs = (payload: unknown) => {
    const serialized = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === 1) {
        client.send(serialized);
      }
    }
  };

  browserManager.onStatusChange((status) => {
    broadcastWs({ type: 'browser.status', payload: status });
  });

  const orchestrator = new AgentOrchestrator({
    toolRegistry,
    browserManager,
    profileVault,
    documentVault,
    initialTask: state.activeTask,
    initialAuditLogs: state.auditLogs,
    onStateChange: (task, auditLogs) => {
      state.activeTask = task;
      state.auditLogs = auditLogs;
      savePersistedState(state);
    },
    onBroadcast: (event) => {
      broadcastWs(event);
    },
    onUsage: (inputTokens, outputTokens) => {
      state.usage.requests += 1;
      state.usage.inputTokens += inputTokens;
      state.usage.outputTokens += outputTokens;
      savePersistedState(state);
    },
  });

  function requireAuth(
    req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) {
    if (!isOriginAllowed(req)) {
      res.status(403).json({
        error: { code: 'origin_forbidden', message: 'Origin is not allowed.' },
      });
      return;
    }
    const authHeader = req.headers.authorization || '';
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!token || !constantTimeEquals(token, sessionToken)) {
      res.status(401).json({
        error: { code: 'unauthorized', message: 'Missing or invalid session token.' },
      });
      return;
    }
    next();
  }

  function toConversationHistory(): ConversationTurn[] {
    return state.messages
      .filter((m): m is ChatMessage & { role: 'user' | 'assistant' } =>
        m.role === 'user' || m.role === 'assistant'
      )
      .map((m) => ({ role: m.role, content: m.content }));
  }

  function validateChatPreconditions() {
    if (state.settings.backgroundPaused) {
      throw new LLMProviderError({
        code: 'provider_error',
        message: 'Background assistant is paused. Resume it from the tray or Settings to send messages.',
        provider: state.settings.aiProvider,
        statusCode: 409,
        retryable: false,
      });
    }

    const provider = registry.get(state.settings.aiProvider);
    if (!provider) {
      throw new LLMProviderError({
        code: 'provider_error',
        message: `Configured AI provider '${state.settings.aiProvider}' is not available.`,
        provider: state.settings.aiProvider,
        statusCode: 400,
        retryable: false,
      });
    }

    if (provider.info.isCloud && !state.settings.cloudAiConsentAccepted) {
      throw new LLMProviderError({
        code: 'provider_error',
        message:
          'Please review and accept the Cloud AI notice before sending messages to an external AI provider.',
        provider: provider.info.id,
        statusCode: 403,
        retryable: false,
      });
    }

    const totalUsed = state.usage.inputTokens + state.usage.outputTokens;
    if (state.settings.tokenBudget > 0 && totalUsed >= state.settings.tokenBudget) {
      throw new LLMProviderError({
        code: 'quota_exceeded',
        message:
          'Your local token spending limit has been reached. Increase the limit in Settings or reset usage to continue.',
        provider: provider.info.id,
        statusCode: 429,
        retryable: false,
      });
    }

    return provider;
  }

  // Same-origin session bootstrap for browser preview (token kept in JS memory only)
  app.get('/api/session', (req, res) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({
        error: { code: 'origin_forbidden', message: 'Origin is not allowed.' },
      });
      return;
    }
    const forwardedHost = req.headers['x-forwarded-host'];
    const host =
      (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) ||
      req.headers.host ||
      `127.0.0.1:${PORT}`;
    const proto = req.headers['x-forwarded-proto'] === 'https' || req.secure ? 'https' : 'http';
    const wsProto = proto === 'https' ? 'wss' : 'ws';

    res.json({
      baseUrl: `${proto}://${host}`,
      wsUrl: `${wsProto}://${host}/ws`,
      token: sessionToken,
      port: PORT,
      pid: process.pid,
      status: 'running',
      lastError: null,
    });
  });

  app.get('/health', requireAuth, (_req, res) => {
    res.json({
      status: state.settings.backgroundPaused ? 'paused' : 'ok',
      service: 'universal-ai-assistant-preview-backend',
      version: '0.7.0',
      phase: 7,
      pid: process.pid,
      uptimeSeconds: Number(((Date.now() - startedAt) / 1000).toFixed(2)),
      backgroundPaused: state.settings.backgroundPaused,
    });
  });

  app.get('/api/providers', requireAuth, (_req, res) => {
    res.json({ providers: registry.listInfo(), usage: state.usage });
  });

  app.get('/api/chat/messages', requireAuth, (_req, res) => {
    res.json({ messages: state.messages, usage: state.usage });
  });

  // Streaming SSE endpoint for real-time AI responses
  app.post('/api/chat/stream', requireAuth, async (req, res) => {
    const rawContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!rawContent || rawContent.length > 4000) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'Message must be between 1 and 4000 characters.' },
      });
      return;
    }

    let provider;
    try {
      provider = validateChatPreconditions();
    } catch (err) {
      if (err instanceof LLMProviderError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, retryable: err.retryable },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Failed to prepare AI request.' },
      });
      return;
    }

    const history = toConversationHistory();
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: rawContent,
      createdAt: new Date().toISOString(),
    };
    state.messages.push(userMessage);
    savePersistedState(state);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeSse = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    writeSse('start', { userMessage, provider: provider.info.id, model: state.settings.aiModel });

    let fullText = '';
    let nextInteractionId: string | null = null;

    try {
      const stream = provider.streamChat(
        {
          model: state.settings.aiModel || provider.info.defaultModel,
          userMessage: rawContent,
          history,
          previousInteractionId:
            provider.info.id === 'gemini' ? state.lastInteractionId : null,
          systemInstruction: PHASE2_SYSTEM_PROMPT,
        },
        abortController.signal
      );

      for await (const ev of stream) {
        if (ev.type === 'interaction') {
          nextInteractionId = ev.interactionId;
        } else if (ev.type === 'delta') {
          fullText += ev.text;
          writeSse('delta', { text: ev.text });
        } else if (ev.type === 'done') {
          fullText = ev.fullText || fullText;
          if (ev.interactionId) {
            nextInteractionId = ev.interactionId;
          }
          state.usage.requests += 1;
          state.usage.inputTokens += ev.estimatedInputTokens;
          state.usage.outputTokens += ev.estimatedOutputTokens;
        }
      }

      if (!fullText.trim()) {
        throw new LLMProviderError({
          code: 'provider_error',
          message: 'The AI provider returned an empty response. Please try again.',
          provider: provider.info.id,
          statusCode: 502,
          retryable: true,
        });
      }

      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: fullText,
        createdAt: new Date().toISOString(),
        provider: provider.info.id,
        model: state.settings.aiModel || provider.info.defaultModel,
      };
      state.messages.push(assistantMessage);
      if (provider.info.id === 'gemini' && nextInteractionId) {
        state.lastInteractionId = nextInteractionId;
      }
      savePersistedState(state);

      writeSse('done', {
        userMessage,
        assistantMessage,
        usage: state.usage,
      });
      res.end();
    } catch (err) {
      if (err instanceof LLMProviderError && err.code === 'cancelled') {
        if (fullText.trim()) {
          const partialMsg: ChatMessage = {
            id: crypto.randomUUID(),
            role: 'assistant',
            content: `${fullText}\n\n[Stopped]`,
            createdAt: new Date().toISOString(),
            provider: provider.info.id,
            model: state.settings.aiModel || provider.info.defaultModel,
          };
          state.messages.push(partialMsg);
          savePersistedState(state);
          writeSse('done', { userMessage, assistantMessage: partialMsg, usage: state.usage });
        } else {
          writeSse('error', { code: 'cancelled', message: err.message, retryable: false });
        }
        res.end();
        return;
      }

      const normalized =
        err instanceof LLMProviderError
          ? err
          : new LLMProviderError({
              code: 'provider_error',
              message: 'Unexpected AI provider error. Please try again.',
              provider: provider.info.id,
              statusCode: 502,
              retryable: true,
            });

      writeSse('error', {
        code: normalized.code,
        message: redactSensitiveText(normalized.message),
        retryable: normalized.retryable,
      });
      res.end();
    }
  });

  // Non-streaming JSON endpoint backed by the same provider registry
  app.post('/api/chat/messages', requireAuth, async (req, res) => {
    const rawContent = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!rawContent || rawContent.length > 4000) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'Message must be between 1 and 4000 characters.' },
      });
      return;
    }

    let provider;
    try {
      provider = validateChatPreconditions();
    } catch (err) {
      if (err instanceof LLMProviderError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, retryable: err.retryable },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Failed to prepare AI request.' },
      });
      return;
    }

    const history = toConversationHistory();
    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: rawContent,
      createdAt: new Date().toISOString(),
    };
    state.messages.push(userMessage);
    savePersistedState(state);

    let fullText = '';
    let nextInteractionId: string | null = null;
    try {
      for await (const ev of provider.streamChat({
        model: state.settings.aiModel || provider.info.defaultModel,
        userMessage: rawContent,
        history,
        previousInteractionId:
          provider.info.id === 'gemini' ? state.lastInteractionId : null,
        systemInstruction: PHASE2_SYSTEM_PROMPT,
      })) {
        if (ev.type === 'interaction') nextInteractionId = ev.interactionId;
        if (ev.type === 'delta') fullText += ev.text;
        if (ev.type === 'done') {
          fullText = ev.fullText || fullText;
          if (ev.interactionId) nextInteractionId = ev.interactionId;
          state.usage.requests += 1;
          state.usage.inputTokens += ev.estimatedInputTokens;
          state.usage.outputTokens += ev.estimatedOutputTokens;
        }
      }

      const assistantMessage: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: fullText,
        createdAt: new Date().toISOString(),
        provider: provider.info.id,
        model: state.settings.aiModel || provider.info.defaultModel,
      };
      state.messages.push(assistantMessage);
      if (provider.info.id === 'gemini' && nextInteractionId) {
        state.lastInteractionId = nextInteractionId;
      }
      savePersistedState(state);
      res.json({ userMessage, assistantMessage, usage: state.usage });
    } catch (err) {
      if (err instanceof LLMProviderError) {
        res.status(err.statusCode).json({
          error: {
            code: err.code,
            message: redactSensitiveText(err.message),
            retryable: err.retryable,
          },
        });
        return;
      }
      res.status(502).json({
        error: { code: 'provider_error', message: 'Unexpected AI provider error.', retryable: true },
      });
    }
  });

  app.delete('/api/chat/messages', requireAuth, (_req, res) => {
    state.messages = [];
    state.lastInteractionId = null;
    savePersistedState(state);
    res.json({ cleared: true });
  });

  app.post('/api/usage/reset', requireAuth, (_req, res) => {
    state.usage = { ...DEFAULT_USAGE };
    savePersistedState(state);
    res.json({ usage: state.usage });
  });

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json({ settings: state.settings });
  });

  app.patch('/api/settings', requireAuth, (req, res) => {
    const body = req.body ?? {};
    const next: AssistantSettings = { ...state.settings };
    if (
      typeof body.shortcut === 'string' &&
      body.shortcut.trim().length >= 3 &&
      body.shortcut.trim().length <= 64
    ) {
      next.shortcut = body.shortcut.trim();
    }
    if (typeof body.autostart === 'boolean') next.autostart = body.autostart;
    if (typeof body.alwaysOnTop === 'boolean') next.alwaysOnTop = body.alwaysOnTop;
    if (typeof body.backgroundPaused === 'boolean') next.backgroundPaused = body.backgroundPaused;
    if (body.theme === 'light' || body.theme === 'dark') next.theme = body.theme;
    if (typeof body.cloudAiConsentAccepted === 'boolean') {
      next.cloudAiConsentAccepted = body.cloudAiConsentAccepted;
    }
    if (typeof body.tokenBudget === 'number' && Number.isFinite(body.tokenBudget) && body.tokenBudget >= 0) {
      next.tokenBudget = Math.round(body.tokenBudget);
    }
    if (typeof body.aiProvider === 'string' && registry.get(body.aiProvider)) {
      if (body.aiProvider !== next.aiProvider) {
        state.lastInteractionId = null;
      }
      next.aiProvider = body.aiProvider as LLMProviderId;
      const providerInfo = registry.get(next.aiProvider)!.info;
      if (typeof body.aiModel !== 'string') {
        next.aiModel = providerInfo.defaultModel;
      }
    }
    if (typeof body.aiModel === 'string' && body.aiModel.trim()) {
      next.aiModel = body.aiModel.trim();
    }
    if (body.inputMode === 'text' || body.inputMode === 'voice') {
      next.inputMode = body.inputMode;
    }
    if (typeof body.voiceOutputEnabled === 'boolean') {
      next.voiceOutputEnabled = body.voiceOutputEnabled;
    }
    if (typeof body.micPermissionGranted === 'boolean') {
      next.micPermissionGranted = body.micPermissionGranted;
      if (!body.micPermissionGranted) {
        next.wakeWordEnabled = false;
      }
    }
    if (typeof body.voiceProvider === 'string' && voiceRegistry.get(body.voiceProvider)) {
      next.voiceProvider = body.voiceProvider as VoiceProviderId;
    }
    if (typeof body.sttLanguage === 'string' && body.sttLanguage.trim().length >= 2) {
      next.sttLanguage = body.sttLanguage.trim().slice(0, 20);
    }
    if (
      typeof body.speechRate === 'number' &&
      Number.isFinite(body.speechRate) &&
      body.speechRate >= 0.5 &&
      body.speechRate <= 2.0
    ) {
      next.speechRate = Number(body.speechRate.toFixed(2));
    }
    if (typeof body.noiseSuppressionEnabled === 'boolean') {
      next.noiseSuppressionEnabled = body.noiseSuppressionEnabled;
    }
    if (typeof body.wakeWordEnabled === 'boolean') {
      next.wakeWordEnabled = body.wakeWordEnabled && next.micPermissionGranted;
    }
    if (
      typeof body.wakeWordPhrase === 'string' &&
      body.wakeWordPhrase.trim().length >= 3 &&
      body.wakeWordPhrase.trim().length <= 40
    ) {
      next.wakeWordPhrase = body.wakeWordPhrase.trim().toLowerCase();
    }

    state.settings = next;
    savePersistedState(state);
    res.json({ settings: state.settings });
  });

  // Phase 7: Voice Interaction APIs (STT, TTS & Voice Providers)
  app.get('/api/voice/providers', requireAuth, (_req, res) => {
    res.json({ providers: voiceRegistry.listInfo(), settings: state.settings });
  });

  app.post('/api/voice/transcribe', requireAuth, async (req, res) => {
    if (state.settings.backgroundPaused) {
      res.status(409).json({
        error: {
          code: 'background_paused',
          message: 'Background assistant is paused. Resume it before using voice input.',
        },
      });
      return;
    }

    if (!state.settings.micPermissionGranted) {
      res.status(403).json({
        error: {
          code: 'mic_permission_required',
          message:
            'Microphone access is turned off. Grant microphone permission before using voice commands.',
        },
      });
      return;
    }

    const body = req.body ?? {};
    const requestedProvider =
      typeof body.providerId === 'string' ? body.providerId : state.settings.voiceProvider;
    const engine = voiceRegistry.get(requestedProvider) ?? voiceRegistry.get('local')!;

    try {
      const result = await engine.transcribe({
        audioBase64: typeof body.audioBase64 === 'string' ? body.audioBase64 : undefined,
        mimeType: typeof body.mimeType === 'string' ? body.mimeType : 'audio/wav',
        clientTranscript:
          typeof body.clientTranscript === 'string' ? body.clientTranscript : undefined,
        confidence: typeof body.confidence === 'number' ? body.confidence : undefined,
        language:
          typeof body.language === 'string' && body.language.trim()
            ? body.language.trim()
            : state.settings.sttLanguage,
        noiseSuppressionEnabled: state.settings.noiseSuppressionEnabled,
        simulatedScenario:
          typeof body.simulatedScenario === 'string' ? body.simulatedScenario : undefined,
      });
      res.json({ result });
    } catch (err) {
      if (err instanceof VoiceEngineError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, retryable: err.retryable },
        });
        return;
      }
      res.status(502).json({
        error: {
          code: 'provider_error',
          message: 'Unexpected speech recognition failure. You can switch back to typing anytime.',
          retryable: true,
        },
      });
    }
  });

  app.post('/api/voice/speak', requireAuth, async (req, res) => {
    const body = req.body ?? {};
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 2500) {
      res.status(400).json({
        error: {
          code: 'invalid_input',
          message: 'Speech text must be between 1 and 2500 characters.',
        },
      });
      return;
    }

    const requestedProvider =
      typeof body.providerId === 'string' ? body.providerId : state.settings.voiceProvider;
    const engine = voiceRegistry.get(requestedProvider) ?? voiceRegistry.get('local')!;

    try {
      const result = await engine.synthesize({
        text,
        language:
          typeof body.language === 'string' && body.language.trim()
            ? body.language.trim()
            : state.settings.sttLanguage,
        speechRate:
          typeof body.speechRate === 'number' ? body.speechRate : state.settings.speechRate,
        voice: typeof body.voice === 'string' ? body.voice : undefined,
      });
      res.json({ result });
    } catch (err) {
      if (err instanceof VoiceEngineError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, retryable: err.retryable },
        });
        return;
      }
      res.status(502).json({
        error: {
          code: 'tts_unavailable',
          message: 'Unable to synthesize speech right now.',
          retryable: true,
        },
      });
    }
  });

  app.post('/api/voice/wake-word/evaluate', requireAuth, (req, res) => {
    if (state.settings.backgroundPaused) {
      res.status(409).json({
        error: {
          code: 'background_paused',
          message: 'Background assistant is paused. Wake word detection is paused.',
        },
      });
      return;
    }
    if (!state.settings.micPermissionGranted || !state.settings.wakeWordEnabled) {
      res.status(403).json({
        error: {
          code: 'wake_word_disabled',
          message: 'Wake-word activation is turned off or microphone permission is not granted.',
        },
      });
      return;
    }
    const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript : '';
    const match = extractWakeWordCommand(transcript, state.settings.wakeWordPhrase);
    res.json({ result: match });
  });

  // Phase 3: Controlled Tool Registry, Agent Orchestrator & Audit endpoints
  app.get('/api/tools', requireAuth, (_req, res) => {
    res.json({ tools: toolRegistry.listDescriptors() });
  });

  app.get('/api/tasks/current', requireAuth, (_req, res) => {
    res.json({
      task: orchestrator.getCurrentTask(),
      usage: state.usage,
    });
  });

  app.get('/api/audit', requireAuth, (_req, res) => {
    res.json({ auditLogs: orchestrator.getAuditLogs() });
  });

  // Phase 4: Controlled Playwright Browser status & shutdown
  app.get('/api/browser/status', requireAuth, (_req, res) => {
    res.json({ browser: browserManager.getStatus() });
  });

  app.post('/api/browser/close', requireAuth, async (_req, res) => {
    await browserManager.closeBrowser();
    res.json({ closed: true, browser: browserManager.getStatus() });
  });

  // Phase 6: Encrypted User Profile & Restricted Document Assistance APIs
  app.get('/api/profile', requireAuth, (req, res) => {
    const revealSensitive = req.query.reveal === '1' || req.query.reveal === 'true';
    res.json({ profile: profileVault.getSummary({ revealSensitive }) });
  });

  app.put('/api/profile', requireAuth, (req, res) => {
    const rawFields = req.body?.fields;
    const source = req.body?.source === 'task_confirmed' ? 'task_confirmed' : 'manual';
    if (!Array.isArray(rawFields)) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'Request body must include a "fields" array.' },
      });
      return;
    }
    try {
      const normalized = rawFields.map((item: Record<string, unknown>) => ({
        key: typeof item?.key === 'string' ? item.key : '',
        value: typeof item?.value === 'string' ? item.value : '',
        label: typeof item?.label === 'string' ? item.label : undefined,
        category: (typeof item?.category === 'string' ? item.category : undefined) as
          | ProfileCategory
          | undefined,
        sensitive: typeof item?.sensitive === 'boolean' ? item.sensitive : undefined,
      }));
      const profile = profileVault.upsertFields(normalized, source);
      res.json({ profile });
    } catch (err) {
      if (err instanceof ProfileValidationError) {
        res.status(err.statusCode).json({
          error: { code: 'profile_validation_error', message: err.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Could not save user profile.' },
      });
    }
  });

  app.patch('/api/profile/field', requireAuth, (req, res) => {
    const key = typeof req.body?.key === 'string' ? req.body.key : '';
    const value = typeof req.body?.value === 'string' ? req.body.value : '';
    if (!key.trim()) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'Profile field "key" is required.' },
      });
      return;
    }
    try {
      const profile = profileVault.updateField(key, value, {
        label: typeof req.body?.label === 'string' ? req.body.label : undefined,
        category: (typeof req.body?.category === 'string' ? req.body.category : undefined) as
          | ProfileCategory
          | undefined,
        sensitive: typeof req.body?.sensitive === 'boolean' ? req.body.sensitive : undefined,
      });
      res.json({ profile });
    } catch (err) {
      if (err instanceof ProfileValidationError) {
        res.status(err.statusCode).json({
          error: { code: 'profile_validation_error', message: err.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Could not update profile field.' },
      });
    }
  });

  app.delete('/api/profile/field/:key', requireAuth, (req, res) => {
    try {
      const deleted = profileVault.deleteField(req.params.key);
      if (!deleted) {
        res.status(404).json({
          error: { code: 'not_found', message: `Profile field '${req.params.key}' was not found.` },
        });
        return;
      }
      res.json({ deleted: true, profile: profileVault.getSummary({ revealSensitive: false }) });
    } catch (err) {
      if (err instanceof ProfileValidationError) {
        res.status(err.statusCode).json({
          error: { code: 'profile_validation_error', message: err.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Could not delete profile field.' },
      });
    }
  });

  app.delete('/api/profile', requireAuth, (_req, res) => {
    profileVault.clearAll();
    res.json({ cleared: true, profile: profileVault.getSummary({ revealSensitive: false }) });
  });

  app.get('/api/documents', requireAuth, (_req, res) => {
    const documents = documentVault.listDocuments();
    const rawByPortal = listAllPortalRequirements();
    const requirementsByPortal = Object.fromEntries(
      Object.keys(rawByPortal).map((portalId) => [
        portalId,
        buildDocumentChecklist({ portalId, selectedDocuments: documents }),
      ])
    );
    res.json({ documents, requirementsByPortal });
  });

  app.get('/api/documents/requirements', requireAuth, (req, res) => {
    const portalId = typeof req.query.portalId === 'string' ? req.query.portalId.trim() : '';
    const docs = documentVault.listDocuments();
    if (portalId) {
      res.json({
        portalId,
        requirements: buildDocumentChecklist({ portalId, selectedDocuments: docs }),
      });
      return;
    }
    const rawByPortal = listAllPortalRequirements();
    const requirementsByPortal = Object.fromEntries(
      Object.keys(rawByPortal).map((pid) => [
        pid,
        buildDocumentChecklist({ portalId: pid, selectedDocuments: docs }),
      ])
    );
    res.json({ requirementsByPortal });
  });

  app.post('/api/documents/select', requireAuth, (req, res) => {
    const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : '';
    const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
    if (!fileName.trim() || !contentBase64.trim()) {
      res.status(400).json({
        error: {
          code: 'invalid_input',
          message: 'Please select a non-empty file (fileName and contentBase64 required).',
        },
      });
      return;
    }
    try {
      const document = documentVault.selectDocument({
        fileName,
        contentBase64,
        mimeType: typeof req.body?.mimeType === 'string' ? req.body.mimeType : undefined,
        requirementId:
          typeof req.body?.requirementId === 'string' ? req.body.requirementId : undefined,
        maxSizeBytes:
          typeof req.body?.maxSizeBytes === 'number' ? req.body.maxSizeBytes : undefined,
        acceptedFormats: Array.isArray(req.body?.acceptedFormats)
          ? (req.body.acceptedFormats as unknown[]).filter((x): x is string => typeof x === 'string')
          : undefined,
      });
      res.json({ document, documents: documentVault.listDocuments() });
    } catch (err) {
      if (err instanceof DocumentValidationError) {
        res.status(err.statusCode).json({
          error: { code: 'document_validation_error', message: err.message },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Could not save selected document.' },
      });
    }
  });

  app.post('/api/documents/:id/ocr', requireAuth, async (req, res) => {
    if (req.body?.permissionGranted !== true) {
      res.status(403).json({
        error: {
          code: 'permission_required',
          message:
            'Explicit user permission (permissionGranted: true) is required before scanning document text with OCR.',
        },
      });
      return;
    }
    const doc = documentVault.getDocument(req.params.id);
    const confinedPath = documentVault.getConfinedFilePath(req.params.id);
    if (!doc || !confinedPath) {
      res.status(404).json({
        error: { code: 'not_found', message: 'Selected document was not found in the restricted vault.' },
      });
      return;
    }
    const ocrResult = await extractDocumentInfoWithPermission({
      doc,
      confinedFilePath: confinedPath,
      providerId: state.settings.aiProvider,
    });
    const updatedDoc = documentVault.updateDocumentOcr(doc.id, {
      ocrStatus: ocrResult.ok ? 'extracted' : 'failed',
      ocrExtractedFields: ocrResult.extractedFields,
      ocrSummary: ocrResult.summary,
    });
    res.json({ document: updatedDoc ?? doc, ocrResult });
  });

  app.delete('/api/documents/:id', requireAuth, (req, res) => {
    const deleted = documentVault.deleteDocument(req.params.id);
    if (!deleted) {
      res.status(404).json({
        error: { code: 'not_found', message: 'Document not found.' },
      });
      return;
    }
    res.json({ deleted: true, documents: documentVault.listDocuments() });
  });

  app.post('/api/tasks/run', requireAuth, async (req, res) => {
    const instruction =
      typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';
    if (!instruction || instruction.length > 2000) {
      res.status(400).json({
        error: {
          code: 'invalid_input',
          message: 'Task instruction must be between 1 and 2000 characters.',
        },
      });
      return;
    }

    let provider;
    try {
      provider = validateChatPreconditions();
    } catch (err) {
      if (err instanceof LLMProviderError) {
        res.status(err.statusCode).json({
          error: { code: err.code, message: err.message, retryable: err.retryable },
        });
        return;
      }
      res.status(500).json({
        error: { code: 'internal_error', message: 'Failed to prepare task run.' },
      });
      return;
    }

    const rawUntrusted = req.body?.untrustedContext;
    const untrustedContext =
      rawUntrusted &&
      typeof rawUntrusted === 'object' &&
      typeof rawUntrusted.content === 'string' &&
      rawUntrusted.content.trim()
        ? {
            source:
              typeof rawUntrusted.source === 'string' && rawUntrusted.source.trim()
                ? rawUntrusted.source.trim()
                : 'external-webpage',
            content: rawUntrusted.content.trim(),
          }
        : undefined;

    const stepDelayMs =
      typeof req.body?.stepDelayMs === 'number' &&
      Number.isFinite(req.body.stepDelayMs) &&
      req.body.stepDelayMs >= 0 &&
      req.body.stepDelayMs <= 500
        ? req.body.stepDelayMs
        : undefined;

    const rawProfileSeed = req.body?.profileSeed;
    let profileSeed: Record<string, string> | undefined;
    if (rawProfileSeed && typeof rawProfileSeed === 'object' && !Array.isArray(rawProfileSeed)) {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(rawProfileSeed as Record<string, unknown>)) {
        if (typeof v === 'string' && v.trim()) {
          cleaned[k] = v.trim().slice(0, 300);
        }
      }
      if (Object.keys(cleaned).length > 0) {
        profileSeed = cleaned;
      }
    }

    const addr = server.address();
    const listeningPort =
      addr && typeof addr === 'object' && 'port' in addr ? addr.port : PORT;
    const localPortalBaseUrl = `http://127.0.0.1:${listeningPort}/sample-portal`;

    const task = await orchestrator.startTask({
      instruction,
      providerId: provider.info.id,
      modelId: state.settings.aiModel || provider.info.defaultModel,
      localPortalBaseUrl,
      profileSeed,
      untrustedContext,
      stepDelayMs,
    });
    res.json({ task });
  });

  app.post('/api/tasks/:id/approve', requireAuth, (req, res) => {
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId.trim() : '';
    const approved = Boolean(req.body?.approved);
    if (!stepId) {
      res.status(400).json({ error: { code: 'invalid_input', message: 'stepId is required.' } });
      return;
    }
    const result = orchestrator.approvePermission(req.params.id, stepId, approved);
    if (!result.ok) {
      res.status(409).json({
        error: { code: 'invalid_state', message: result.error || 'Cannot apply decision.' },
      });
      return;
    }
    res.json({ ok: true, task: orchestrator.getCurrentTask() });
  });

  app.post('/api/tasks/:id/respond', requireAuth, (req, res) => {
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId.trim() : '';
    const answer = typeof req.body?.answer === 'string' ? req.body.answer.trim() : '';
    if (!stepId || !answer) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'stepId and non-empty answer are required.' },
      });
      return;
    }
    const result = orchestrator.submitUserAnswer(req.params.id, stepId, answer);
    if (!result.ok) {
      res.status(409).json({
        error: { code: 'invalid_state', message: result.error || 'Cannot submit answer.' },
      });
      return;
    }
    res.json({ ok: true, task: orchestrator.getCurrentTask() });
  });

  app.post('/api/tasks/:id/edit-field', requireAuth, async (req, res) => {
    const fieldId = typeof req.body?.fieldId === 'string' ? req.body.fieldId.trim() : '';
    const value = typeof req.body?.value === 'string' ? req.body.value.trim() : '';
    if (!fieldId || !value) {
      res.status(400).json({
        error: { code: 'invalid_input', message: 'fieldId and non-empty value are required.' },
      });
      return;
    }
    const result = await orchestrator.editReviewField(req.params.id, fieldId, value);
    if (!result.ok) {
      res.status(409).json({
        error: { code: 'invalid_state', message: result.error || 'Cannot edit field.' },
        task: result.task,
      });
      return;
    }
    res.json({ ok: true, task: result.task });
  });

  app.post('/api/tasks/:id/submit', requireAuth, (req, res) => {
    const approved = Boolean(req.body?.approved);
    const result = orchestrator.approveSubmission(req.params.id, approved);
    if (!result.ok) {
      res.status(409).json({
        error: { code: 'invalid_state', message: result.error || 'Cannot apply submission decision.' },
      });
      return;
    }
    res.json({ ok: true, task: orchestrator.getCurrentTask() });
  });

  app.post('/api/tasks/:id/stop', requireAuth, (req, res) => {
    const result = orchestrator.stopTask(req.params.id);
    res.json({ stopped: result.stopped, task: result.task });
  });

  server.on('upgrade', (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', `http://${request.headers.host || '127.0.0.1'}`);
    if (reqUrl.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!isOriginAllowed(request)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    const token = reqUrl.searchParams.get('token') || '';
    if (!token || !constantTimeEquals(token, sessionToken)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws: WebSocket) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    const activeTask = orchestrator.getCurrentTask();
    ws.send(
      JSON.stringify({
        type: 'task.state',
        payload: {
          state: state.settings.backgroundPaused
            ? 'PAUSED'
            : activeTask?.phase ?? 'IDLE',
          backgroundPaused: state.settings.backgroundPaused,
          pid: process.pid,
          timestamp: new Date().toISOString(),
        },
      })
    );
    if (activeTask) {
      ws.send(JSON.stringify({ type: 'task.updated', payload: { task: activeTask } }));
    }
    ws.send(JSON.stringify({ type: 'browser.status', payload: browserManager.getStatus() }));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'ping') {
          ws.send(
            JSON.stringify({
              type: 'pong',
              payload: {
                timestamp: new Date().toISOString(),
                echo: msg.payload ?? null,
              },
            })
          );
        } else if (msg.type === 'background.pause') {
          state.settings.backgroundPaused = Boolean(msg.payload?.paused);
          savePersistedState(state);
          ws.send(
            JSON.stringify({
              type: 'task.state',
              payload: {
                state: state.settings.backgroundPaused ? 'PAUSED' : 'IDLE',
                backgroundPaused: state.settings.backgroundPaused,
              },
            })
          );
        } else if (msg.type === 'stop') {
          const result = orchestrator.stopTask(msg.payload?.taskId);
          ws.send(
            JSON.stringify({
              type: 'task.updated',
              payload: { task: result.task },
            })
          );
        }
      } catch {
        ws.send(
          JSON.stringify({
            type: 'error',
            payload: { code: 'invalid_json', message: 'Invalid WebSocket payload' },
          })
        );
      }
    });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  return {
    app,
    server,
    registry,
    voiceRegistry,
    toolRegistry,
    orchestrator,
    browserManager,
    profileVault,
    documentVault,
  };
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('server.ts');

if (isEntrypoint) {
  createServer()
    .then(({ server, browserManager }) => {
      let shuttingDown = false;
      const cleanup = () => {
        if (shuttingDown) return;
        shuttingDown = true;
        Promise.allSettled([
          browserManager.closeBrowser(),
          new Promise<void>((resolve) => {
            server.closeAllConnections?.();
            server.close(() => resolve());
          }),
        ]).finally(() => {
          process.exit(0);
        });
      };
      process.once('SIGTERM', cleanup);
      process.once('SIGINT', cleanup);
      server.listen(PORT, HOST, () => {
        console.log(`Universal AI Assistant server listening on http://${HOST}:${PORT}`);
      });
    })
    .catch((err) => {
      console.error('Failed to start server:', err);
      process.exit(1);
    });
}
