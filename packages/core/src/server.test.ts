import { mkdtempSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { WebSocketServer } from 'ws';
import { openDb } from '@hub/db';
import { HashEmbedder } from '@hub/context-hub';
import { Orchestrator } from './orchestrator';
import { serve } from './server';
import { coreToken } from './token';

const PORT = 47_317;
const TOKEN = 'x'.repeat(43);

function attempt(query: string, origin?: string): Promise<'open' | 'rejected'> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/${query}`, origin ? { origin } : {});
    ws.on('open', () => {
      ws.close();
      resolve('open');
    });
    ws.on('error', () => resolve('rejected'));
  });
}

describe('core WebSocket (ADR-0012)', () => {
  let orch: Orchestrator;
  let wss: WebSocketServer;
  beforeAll(async () => {
    orch = new Orchestrator({
      watchCity: false,
      repoPath: mkdtempSync(join(tmpdir(), 'hub-srv-')),
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      adapters: [],
    });
    await orch.init();
    wss = serve(orch, PORT, TOKEN);
  });
  afterAll(() => {
    wss.close();
    orch.close();
  });

  it('accepts the app with the token', async () => {
    expect(await attempt(`?token=${TOKEN}`, 'http://localhost:1420')).toBe('open');
    expect(await attempt(`?token=${TOKEN}`, 'tauri://localhost')).toBe('open');
    expect(await attempt(`?token=${TOKEN}`)).toBe('open');
  });

  it('rejects a missing or wrong token, and other websites even with the token', async () => {
    expect(await attempt('', 'http://localhost:1420')).toBe('rejected');
    expect(await attempt(`?token=${'y'.repeat(43)}`, 'http://localhost:1420')).toBe('rejected');
    expect(await attempt(`?token=${TOKEN}`, 'https://evil.example')).toBe('rejected');
  });

  it('creates a private token file once and reuses it', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hub-tok-')), 'sub', 'core-token');
    const a = coreToken(file);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(coreToken(file)).toBe(a);
    // Windows has no such bits: the user's folder is already private there.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });
});
