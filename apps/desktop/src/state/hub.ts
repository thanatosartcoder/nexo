import { connectWebSocket, type HubTransport } from '@hub/shared';
import { coreStatus, coreToken, inTauri, onCoreStatus, type CoreStatus } from './core';
import { useHub } from './store';

const WS_URL = import.meta.env.VITE_HUB_WS ?? 'ws://127.0.0.1:4317';

let transport: HubTransport | undefined;
let connecting = false;

/** The core only accepts connections that carry its token (ADR-0012). */
async function wsUrl(): Promise<string> {
  const token = await coreToken();
  return token ? `${WS_URL}?token=${encodeURIComponent(token)}` : WS_URL;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function wire(t: HubTransport, mode: 'ws' | 'in-process'): void {
  t.subscribe((e) => useHub.getState().apply(e));
  useHub.setState({ connected: mode, send: (cmd) => t.send(cmd) });
  t.send({ c: 'hello' });
}

const coreUp = (s?: CoreStatus) => s?.state === 'running' || s?.state === 'external';

/** Connects (with retries) while the desktop shell reports the core as up. */
async function connectWs(): Promise<void> {
  if (transport || connecting) return;
  connecting = true;
  try {
    for (let i = 0; i < 30 && !transport && coreUp(useHub.getState().core); i++) {
      try {
        transport = await connectWebSocket(await wsUrl(), 800, onDrop);
      } catch {
        await sleep(500);
      }
    }
  } finally {
    connecting = false;
  }
  if (transport) wire(transport, 'ws');
}

/** The core stopped or restarted (e.g. project change): wait for it and reconnect. */
function onDrop(): void {
  transport = undefined;
  useHub.setState({ connected: 'connecting', send: () => {} });
  setTimeout(() => void connectWs(), 1_000);
}

/**
 * Desktop app: the Tauri shell launches and supervises the orchestrator
 * (src-tauri/src/core.rs); the UI follows its status and connects when it's up.
 * There is no simulated fallback here: the screens show the real state.
 */
async function connectViaShell(): Promise<void> {
  const apply = (s: CoreStatus) => {
    useHub.setState({ core: s });
    if (coreUp(s)) void connectWs();
  };
  await onCoreStatus(apply);
  apply(await coreStatus());
}

/**
 * Browser (vite dev): WebSocket to a core started with `pnpm core`; if none is
 * running, an in-process FakeCore so the UI always has data.
 */
export async function connectHub(): Promise<void> {
  if (transport) return;
  if (inTauri()) return connectViaShell();
  try {
    transport = await connectWebSocket(await wsUrl());
    wire(transport, 'ws');
  } catch {
    const { createFakeCore } = await import('@hub/fake-core');
    transport = createFakeCore();
    wire(transport, 'in-process');
  }
}
