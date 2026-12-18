import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketClient } from './webSocketClient';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  listeners = new Map<string, (event: { code: number; data?: string }) => void>();
  constructor(_url: URL) { FakeWebSocket.instances.push(this); }
  addEventListener(type: string, listener: (event: { code: number; data?: string }) => void) {
    this.listeners.set(type, listener);
  }
  close() { this.listeners.get('close')?.({ code: 1000 }); }
  send() {}
  emitClose(code: number) { this.listeners.get('close')?.({ code }); }
}

describe('WebSocketClient session revocation closes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    FakeWebSocket.instances = [];
  });

  it.each([4001, 4401, 4403])('reports close code %i without reconnecting', (code) => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const onRevoked = vi.fn();
    const client = new WebSocketClient({
      api: {
        getAccessToken: () => 'token',
        resolveUrl: () => new URL('https://daily.example.com/ws'),
      } as never,
      onEvent: () => undefined,
      onRevoked,
    });

    client.start();
    FakeWebSocket.instances[0]!.emitClose(code);
    vi.advanceTimersByTime(60_000);

    expect(onRevoked).toHaveBeenCalledExactlyOnceWith(code);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
