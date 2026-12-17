import type {
  AssistantSettings,
  AuditLogEntry,
  BackendConnectionInfo,
  BackendHealth,
  BrowserSessionStatus,
  ChatMessage,
  DocumentRequirement,
  LLMProviderInfo,
  OcrExtractionResult,
  ProfileCategory,
  ProfileSummary,
  StoredDocumentRecord,
  SttResult,
  TaskRecord,
  ToolDescriptor,
  TtsResult,
  UsageStats,
  VoiceProviderInfo,
} from '../types/assistant';

export class ApiClientError extends Error {
  status: number;
  code: string;
  retryable: boolean;

  constructor(message: string, status = 500, code = 'api_error', retryable = false) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export interface StreamChatCallbacks {
  onStart?: (userMessage: ChatMessage) => void;
  onDelta: (textChunk: string) => void;
  onDone: (payload: {
    userMessage: ChatMessage;
    assistantMessage: ChatMessage;
    usage: UsageStats;
  }) => void;
  onError: (err: { code: string; message: string; retryable: boolean }) => void;
}

export class AssistantApiClient {
  private connection: BackendConnectionInfo;

  constructor(connection: BackendConnectionInfo) {
    this.connection = connection;
  }

  updateConnection(connection: BackendConnectionInfo): void {
    this.connection = connection;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const base = this.connection.baseUrl.replace(/\/$/, '');
    let response: Response;
    try {
      response = await fetch(`${base}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.connection.token}`,
          ...(init?.headers ?? {}),
        },
      });
    } catch {
      throw new ApiClientError(
        'Cannot reach the local background service. Check that it is running and try again.',
        0,
        'network_unreachable',
        true
      );
    }

    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const errMsg =
        payload?.error?.message ||
        payload?.detail ||
        `Request failed with status ${response.status}`;
      const errCode = payload?.error?.code || 'http_error';
      const retryable = Boolean(payload?.error?.retryable ?? response.status >= 500);
      throw new ApiClientError(errMsg, response.status, errCode, retryable);
    }
    return payload as T;
  }

  async getHealth(): Promise<BackendHealth> {
    return this.request<BackendHealth>('/health');
  }

  async listProviders(): Promise<{ providers: LLMProviderInfo[]; usage: UsageStats }> {
    return this.request<{ providers: LLMProviderInfo[]; usage: UsageStats }>('/api/providers');
  }

  async listMessages(): Promise<{ messages: ChatMessage[]; usage: UsageStats }> {
    return this.request<{ messages: ChatMessage[]; usage: UsageStats }>('/api/chat/messages');
  }

  async streamMessage(
    content: string,
    callbacks: StreamChatCallbacks,
    signal?: AbortSignal
  ): Promise<void> {
    const base = this.connection.baseUrl.replace(/\/$/, '');
    let response: Response;
    try {
      response = await fetch(`${base}/api/chat/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.connection.token}`,
        },
        body: JSON.stringify({ content }),
        signal,
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        callbacks.onError({
          code: 'cancelled',
          message: 'Response generation was stopped.',
          retryable: false,
        });
        return;
      }
      callbacks.onError({
        code: 'network_error',
        message: 'Could not reach the local assistant service.',
        retryable: true,
      });
      return;
    }

    if (!response.ok) {
      const payload = await response.json().catch(() => ({}));
      const msg =
        payload?.error?.message ||
        payload?.detail ||
        `AI request failed (${response.status}).`;
      callbacks.onError({
        code: payload?.error?.code || 'http_error',
        message: msg,
        retryable: Boolean(payload?.error?.retryable ?? response.status >= 500),
      });
      return;
    }

    if (!response.body) {
      callbacks.onError({
        code: 'provider_error',
        message: 'Streaming response body is unavailable.',
        retryable: true,
      });
      return;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    const processEventBlock = (block: string) => {
      const lines = block.split('\n');
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      try {
        const parsed = JSON.parse(dataLines.join('\n'));
        if (eventName === 'start' && parsed.userMessage) {
          callbacks.onStart?.(parsed.userMessage as ChatMessage);
        } else if (eventName === 'delta' && typeof parsed.text === 'string') {
          callbacks.onDelta(parsed.text);
        } else if (eventName === 'done') {
          completed = true;
          callbacks.onDone(parsed);
        } else if (eventName === 'error') {
          completed = true;
          callbacks.onError({
            code: parsed.code || 'provider_error',
            message: parsed.message || 'The AI provider encountered an error.',
            retryable: Boolean(parsed.retryable),
          });
        }
      } catch {
        // Ignore malformed SSE frame
      }
    };

    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';
        for (const block of blocks) {
          if (block.trim()) processEventBlock(block);
        }
      }
      if (buffer.trim()) {
        processEventBlock(buffer);
      }
      if (!completed) {
        callbacks.onError({
          code: 'network_error',
          message: 'Connection closed before the AI response finished.',
          retryable: true,
        });
      }
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        callbacks.onError({
          code: 'cancelled',
          message: 'Response generation was stopped.',
          retryable: false,
        });
      } else {
        callbacks.onError({
          code: 'network_error',
          message: 'Network stream interrupted while receiving AI reply.',
          retryable: true,
        });
      }
    }
  }

  async clearMessages(): Promise<void> {
    await this.request<{ cleared: boolean }>('/api/chat/messages', {
      method: 'DELETE',
    });
  }

  async resetUsage(): Promise<UsageStats> {
    const data = await this.request<{ usage: UsageStats }>('/api/usage/reset', {
      method: 'POST',
    });
    return data.usage;
  }

  async getSettings(): Promise<AssistantSettings> {
    const data = await this.request<{ settings: AssistantSettings }>('/api/settings');
    return data.settings;
  }

  async updateSettings(patch: Partial<AssistantSettings>): Promise<AssistantSettings> {
    const data = await this.request<{ settings: AssistantSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return data.settings;
  }

  async listTools(): Promise<ToolDescriptor[]> {
    const data = await this.request<{ tools: ToolDescriptor[] }>('/api/tools');
    return data.tools;
  }

  async getCurrentTask(): Promise<{ task: TaskRecord | null; usage: UsageStats }> {
    return this.request<{ task: TaskRecord | null; usage: UsageStats }>('/api/tasks/current');
  }

  async listAuditLogs(): Promise<AuditLogEntry[]> {
    const data = await this.request<{ auditLogs: AuditLogEntry[] }>('/api/audit');
    return data.auditLogs;
  }

  async runTask(
    instruction: string,
    untrustedContext?: { source: string; content: string }
  ): Promise<TaskRecord> {
    const data = await this.request<{ task: TaskRecord }>('/api/tasks/run', {
      method: 'POST',
      body: JSON.stringify({ instruction, untrustedContext }),
    });
    return data.task;
  }

  async approveTaskPermission(
    taskId: string,
    stepId: string,
    approved: boolean
  ): Promise<TaskRecord | null> {
    const data = await this.request<{ ok: boolean; task: TaskRecord | null }>(
      `/api/tasks/${encodeURIComponent(taskId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ stepId, approved }),
      }
    );
    return data.task;
  }

  async respondToTaskQuestion(
    taskId: string,
    stepId: string,
    answer: string
  ): Promise<TaskRecord | null> {
    const data = await this.request<{ ok: boolean; task: TaskRecord | null }>(
      `/api/tasks/${encodeURIComponent(taskId)}/respond`,
      {
        method: 'POST',
        body: JSON.stringify({ stepId, answer }),
      }
    );
    return data.task;
  }

  async editTaskReviewField(
    taskId: string,
    fieldId: string,
    value: string
  ): Promise<TaskRecord | null> {
    const data = await this.request<{ ok: boolean; task: TaskRecord | null }>(
      `/api/tasks/${encodeURIComponent(taskId)}/edit-field`,
      {
        method: 'POST',
        body: JSON.stringify({ fieldId, value }),
      }
    );
    return data.task;
  }

  async submitTaskApplication(
    taskId: string,
    approved: boolean
  ): Promise<TaskRecord | null> {
    const data = await this.request<{ ok: boolean; task: TaskRecord | null }>(
      `/api/tasks/${encodeURIComponent(taskId)}/submit`,
      {
        method: 'POST',
        body: JSON.stringify({ approved }),
      }
    );
    return data.task;
  }

  async stopTask(taskId: string): Promise<TaskRecord | null> {
    const data = await this.request<{ stopped: boolean; task: TaskRecord | null }>(
      `/api/tasks/${encodeURIComponent(taskId)}/stop`,
      { method: 'POST' }
    );
    return data.task;
  }

  async getBrowserStatus(): Promise<BrowserSessionStatus> {
    const data = await this.request<{ browser: BrowserSessionStatus }>('/api/browser/status');
    return data.browser;
  }

  async closeBrowser(): Promise<BrowserSessionStatus> {
    const data = await this.request<{ closed: boolean; browser: BrowserSessionStatus }>(
      '/api/browser/close',
      { method: 'POST' }
    );
    return data.browser;
  }

  async getProfile(reveal = false): Promise<ProfileSummary> {
    const suffix = reveal ? '?reveal=1' : '';
    const data = await this.request<{ profile: ProfileSummary }>(`/api/profile${suffix}`);
    return data.profile;
  }

  async saveProfileFields(
    fields: Array<{
      key: string;
      value: string;
      label?: string;
      category?: ProfileCategory;
      sensitive?: boolean;
    }>,
    source: 'manual' | 'task_confirmed' = 'manual'
  ): Promise<ProfileSummary> {
    const data = await this.request<{ profile: ProfileSummary }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify({ fields, source }),
    });
    return data.profile;
  }

  async updateProfileField(payload: {
    key: string;
    value: string;
    label?: string;
    category?: ProfileCategory;
    sensitive?: boolean;
  }): Promise<ProfileSummary> {
    const data = await this.request<{ profile: ProfileSummary }>('/api/profile/field', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    return data.profile;
  }

  async deleteProfileField(key: string): Promise<ProfileSummary> {
    const data = await this.request<{ deleted: boolean; profile: ProfileSummary }>(
      `/api/profile/field/${encodeURIComponent(key)}`,
      { method: 'DELETE' }
    );
    return data.profile;
  }

  async clearProfile(): Promise<ProfileSummary> {
    const data = await this.request<{ cleared: boolean; profile: ProfileSummary }>('/api/profile', {
      method: 'DELETE',
    });
    return data.profile;
  }

  async listDocuments(): Promise<{
    documents: StoredDocumentRecord[];
    requirementsByPortal: Record<string, DocumentRequirement[]>;
  }> {
    return this.request<{
      documents: StoredDocumentRecord[];
      requirementsByPortal: Record<string, DocumentRequirement[]>;
    }>('/api/documents');
  }

  async selectDocument(payload: {
    fileName: string;
    contentBase64: string;
    mimeType?: string;
    requirementId?: string;
    maxSizeBytes?: number;
    acceptedFormats?: string[];
  }): Promise<{ document: StoredDocumentRecord; documents: StoredDocumentRecord[] }> {
    return this.request<{ document: StoredDocumentRecord; documents: StoredDocumentRecord[] }>(
      '/api/documents/select',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  }

  async runDocumentOcr(
    docId: string,
    permissionGranted: boolean
  ): Promise<{ document: StoredDocumentRecord; ocrResult: OcrExtractionResult }> {
    return this.request<{ document: StoredDocumentRecord; ocrResult: OcrExtractionResult }>(
      `/api/documents/${encodeURIComponent(docId)}/ocr`,
      {
        method: 'POST',
        body: JSON.stringify({ permissionGranted }),
      }
    );
  }

  async deleteDocument(docId: string): Promise<StoredDocumentRecord[]> {
    const data = await this.request<{ deleted: boolean; documents: StoredDocumentRecord[] }>(
      `/api/documents/${encodeURIComponent(docId)}`,
      { method: 'DELETE' }
    );
    return data.documents;
  }

  async listVoiceProviders(): Promise<VoiceProviderInfo[]> {
    const data = await this.request<{ providers: VoiceProviderInfo[] }>('/api/voice/providers');
    return data.providers;
  }

  async transcribeVoice(payload: {
    audioBase64?: string;
    mimeType?: string;
    clientTranscript?: string;
    confidence?: number;
    language?: string;
    simulatedScenario?: string;
    providerId?: string;
  }): Promise<SttResult> {
    const data = await this.request<{ result: SttResult }>('/api/voice/transcribe', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.result;
  }

  async synthesizeSpeech(payload: {
    text: string;
    language?: string;
    speechRate?: number;
    voice?: string;
    providerId?: string;
  }): Promise<TtsResult> {
    const data = await this.request<{ result: TtsResult }>('/api/voice/speak', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return data.result;
  }

  async evaluateWakeWord(transcript: string): Promise<{
    detected: boolean;
    phraseConfigured: string;
    commandText: string;
    exactWakeOnly: boolean;
  }> {
    const data = await this.request<{
      result: {
        detected: boolean;
        phraseConfigured: string;
        commandText: string;
        exactWakeOnly: boolean;
      };
    }>('/api/voice/wake-word/evaluate', {
      method: 'POST',
      body: JSON.stringify({ transcript }),
    });
    return data.result;
  }
}
