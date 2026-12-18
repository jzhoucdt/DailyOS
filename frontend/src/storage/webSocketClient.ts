import { apiClient, type ApiClient } from '../lib/apiClient';

export interface SyncSocketEvent {
  type: 'sync_available' | 'focus_state_changed' | 'preferences_updated';
  payload?: unknown;
  data?: unknown;
}

interface WebSocketClientOptions {
  api?: ApiClient;
  onEvent: (event: SyncSocketEvent) => void;
  onReconnect?: () => void;
  onConnectionChange?: (connected: boolean) => void;
  onRevoked?: (code: number) => void;
}

export class WebSocketClient {
  private readonly api: ApiClient;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private running = false;
  private attempts = 0;
  private connectedBefore = false;

  constructor(private readonly options: WebSocketClientOptions) {
    this.api = options.api ?? apiClient;
  }

  start(): void {
    if (this.running || typeof WebSocket === 'undefined') return;
    this.running = true;
    this.connect();
  }

  stop = (): void => {
    this.running = false;
    this.attempts = 0;
    this.connectedBefore = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.options.onConnectionChange?.(false);
  };

  private connect(): void {
    if (!this.running) return;
    const token = this.api.getAccessToken();
    if (!token) {
      this.stop();
      return;
    }
    const url = this.api.resolveUrl('/ws');
    url.searchParams.set('token', token);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.reconnect();
      return;
    }
    this.socket = socket;
    const startedAt = Date.now();
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      if (this.connectedBefore || this.attempts > 0) this.options.onReconnect?.();
      this.connectedBefore = true;
      this.options.onConnectionChange?.(true);
      clearInterval(this.heartbeat);
      this.heartbeat = setInterval(() => {
        if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
        try { socket.send('ping'); } catch { /* the close event will reconnect the socket */ }
      }, 25_000);
    });
    socket.addEventListener('message', (message) => {
      if (this.socket !== socket || typeof message.data !== 'string') return;
      if (message.data === 'pong') return;
      let event: Partial<SyncSocketEvent> | null;
      try {
        event = JSON.parse(message.data);
      } catch {
        return;
      }
      if (event?.type === 'sync_available' || event?.type === 'focus_state_changed' || event?.type === 'preferences_updated') {
        this.options.onEvent(event as SyncSocketEvent);
      }
    });
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      clearInterval(this.heartbeat);
      this.heartbeat = undefined;
      this.socket = undefined;
      this.options.onConnectionChange?.(false);
      if ([4001, 4401, 4403].includes(event.code)) {
        this.running = false;
        this.options.onRevoked?.(event.code);
        return;
      }
      if (Date.now() - startedAt >= 30_000) this.attempts = 0;
      this.reconnect();
    });
  }

  private reconnect(): void {
    if (!this.running) return;
    const delay = Math.min(30_000, 500 * 2 ** Math.min(this.attempts++, 6));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.connect();
    }, delay * (0.75 + Math.random() * 0.25));
  }
}
