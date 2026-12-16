import type { HubCommand, HubEvent } from './events';

export type Listener = (event: HubEvent) => void;

/** How the UI talks to the orchestrator; the same interface for WebSocket and in-process. */
export interface HubTransport {
  subscribe(listener: Listener): () => void;
  send(command: HubCommand): void;
  close(): void;
}

/** Shared fan-out used by every transport implementation. */
export class ListenerSet {
  private listeners = new Set<Listener>();

  add(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(event: HubEvent): void {
    for (const l of this.listeners) l(event);
  }

  clear(): void {
    this.listeners.clear();
  }
}

/**
 * Browser WebSocket transport. Resolves once the socket opens; rejects on error
 * or after `timeoutMs`, so callers can fall back to an in-process core.
 */
export function connectWebSocket(url: string, timeoutMs = 800, onClose?: () => void): Promise<HubTransport> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const listeners = new ListenerSet();
    const timer = setTimeout(() => {
      ws.close();
      reject(new Error(`timeout connecting to ${url}`));
    }, timeoutMs);

    ws.onmessage = (msg) => {
      try {
        listeners.emit(JSON.parse(String(msg.data)) as HubEvent);
      } catch {
        // Ignore malformed frames; the core only sends JSON.
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`cannot connect to ${url}`));
    };
    ws.onopen = () => {
      clearTimeout(timer);
      // After opening, a drop means the core stopped or restarted.
      ws.onclose = () => onClose?.();
      const transport: HubTransport = {
        subscribe: (l) => listeners.add(l),
        send: (cmd) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(cmd)),
        close: () => {
          listeners.clear();
          ws.close();
        },
      };
      resolve(transport);
    };
  });
}
