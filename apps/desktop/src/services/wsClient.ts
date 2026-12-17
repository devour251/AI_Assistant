import type {
  AuditLogEntry,
  BackendConnectionInfo,
  BrowserSessionStatus,
  TaskRecord,
  WsConnectionStatus,
} from '../types/assistant';

export interface WsEventCallbacks {
  onStatusChange: (status: WsConnectionStatus) => void;
  onBackgroundPaused?: (paused: boolean) => void;
  onTaskUpdated?: (task: TaskRecord | null) => void;
  onAuditLogged?: (entry: AuditLogEntry) => void;
  onBrowserStatus?: (status: BrowserSessionStatus) => void;
  onPong?: (latencyMs: number, timestamp: string) => void;
  onError?: (message: string) => void;
}

export class AssistantWsClient {
  private ws: WebSocket | null = null;
  private connection: BackendConnectionInfo;
  private callbacks: WsEventCallbacks;
  private reconnectTimer: number | null = null;
  private closedByUser = false;
  private pendingPingAt: number | null = null;

  constructor(connection: BackendConnectionInfo, callbacks: WsEventCallbacks) {
    this.connection = connection;
    this.callbacks = callbacks;
  }

  connect(): void {
    this.closedByUser = false;
    this.callbacks.onStatusChange('connecting');

    const url = new URL(this.connection.wsUrl);
    url.searchParams.set('token', this.connection.token);

    try {
      this.ws = new WebSocket(url.toString());
    } catch {
      this.callbacks.onStatusChange('error');
      this.scheduleReconnect();
      return;
    }

    this.ws.onopen = () => {
      this.callbacks.onStatusChange('connected');
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data));
        if (msg.type === 'pong') {
          const latencyMs =
            this.pendingPingAt !== null ? Math.max(1, Math.round(performance.now() - this.pendingPingAt)) : 1;
          this.pendingPingAt = null;
          this.callbacks.onPong?.(latencyMs, msg.payload?.timestamp ?? new Date().toISOString());
        } else if (msg.type === 'task.state') {
          if (typeof msg.payload?.backgroundPaused === 'boolean') {
            this.callbacks.onBackgroundPaused?.(msg.payload.backgroundPaused);
          }
        } else if (msg.type === 'task.updated') {
          this.callbacks.onTaskUpdated?.((msg.payload?.task ?? null) as TaskRecord | null);
        } else if (msg.type === 'audit.logged' && msg.payload) {
          this.callbacks.onAuditLogged?.(msg.payload as AuditLogEntry);
        } else if (msg.type === 'browser.status' && msg.payload) {
          this.callbacks.onBrowserStatus?.(msg.payload as BrowserSessionStatus);
        } else if (msg.type === 'error') {
          this.callbacks.onError?.(msg.payload?.message ?? 'WebSocket error');
        }
      } catch {
        // Ignore malformed non-JSON frame
      }
    };

    this.ws.onerror = () => {
      this.callbacks.onStatusChange('error');
    };

    this.ws.onclose = () => {
      this.ws = null;
      if (!this.closedByUser) {
        this.callbacks.onStatusChange('disconnected');
        this.scheduleReconnect();
      } else {
        this.callbacks.onStatusChange('disconnected');
      }
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closedByUser) {
        this.connect();
      }
    }, 2000);
  }

  sendPing(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      this.callbacks.onError?.('WebSocket is not connected yet.');
      return;
    }
    this.pendingPingAt = performance.now();
    this.ws.send(JSON.stringify({ type: 'ping', payload: 'phase1-check' }));
  }

  sendBackgroundPause(paused: boolean): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'background.pause', payload: { paused } }));
    }
  }

  sendStop(taskId?: string): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ type: 'stop', payload: { taskId } }));
    }
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }
}
