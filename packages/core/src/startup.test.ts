import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openGlobalDb, type GlobalDb } from '@hub/db';
import type { HubEvent, ModelInfo, ProviderAdapter } from '@hub/shared';
import { savedCatalog } from './catalog';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { Workspace } from './workspace';

const env = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };
const model = (id: string): ModelInfo => ({ id, label: id, provider: 'claude' });

/** An adapter whose model list waits for `gate`, counting how often it is asked. */
function slowAdapter(id: string, gate: Promise<void> = Promise.resolve()) {
  const calls = { installed: 0, listed: 0 };
  const base = fakeAdapter('claude', [], env);
  const adapter: ProviderAdapter = {
    ...base,
    isInstalled: async () => (calls.installed++, true),
    listModels: async () => {
      calls.listed++;
      await gate;
      return [model(id)];
    },
  };
  return { adapter, calls };
}

function deferred() {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  return { gate, open };
}

const open: { ws: Workspace; db?: GlobalDb }[] = [];
function workspace(initialRepo: string, globalDb: GlobalDb, adapter: ProviderAdapter): Workspace {
  const ws = new Workspace({
    initialRepo,
    globalDb,
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    adapters: [adapter],
    watchCity: false,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
  });
  open.push({ ws });
  return ws;
}

/** A previous session with `repos` open, the first one active, and `old` as its only model. */
async function previousSession(repos: string[]): Promise<GlobalDb> {
  const db = openGlobalDb(':memory:');
  open.push({ ws: undefined as never, db });
  const ws = workspace(repos[0]!, db, slowAdapter('old').adapter);
  await ws.init();
  for (const r of repos.slice(1)) await ws.addRepo(r);
  await ws.switchRepo(repos[0]!);
  ws.close();
  return db;
}

afterEach(() => {
  for (const o of open) o.ws?.close();
  for (const o of open) o.db?.close();
  open.length = 0;
});

describe('fast start-up', () => {
  it('is ready with only the active repo open, lists the others at once and opens them afterwards', async () => {
    const [a, b, c] = [gitRepo(), gitRepo(), gitRepo()];
    const db = await previousSession([a, b, c]);
    const ws = workspace(a, db, slowAdapter('new').adapter);
    await ws.init();
    expect(ws.orchestratorFor(a)).toBeDefined();
    expect(ws.orchestratorFor(c)).toBeUndefined();
    expect(ws.snapshot().repos?.map((r) => r.path)).toEqual([a, b, c]);
    await ws.settled();
    expect(ws.orchestratorFor(b)).toBeDefined();
    expect(ws.orchestratorFor(c)).toBeDefined();
    expect(ws.snapshot().repos?.map((r) => r.path)).toEqual([a, b, c]);
  });

  it('restores the repo that was active, not the one of --repo', async () => {
    const [a, b] = [gitRepo(), gitRepo()];
    const db = await previousSession([a, b]);
    const ws = workspace(b, db, slowAdapter('new').adapter);
    await ws.init();
    expect(ws.snapshot().repoPath).toBe(a);
    expect(ws.orchestratorFor(b)).toBeUndefined();
  });

  it('starts with the models of last session, asks the CLI once and updates every repo', async () => {
    const [a, b] = [gitRepo(), gitRepo()];
    const db = await previousSession([a, b]);
    const { gate, open: answer } = deferred();
    const { adapter, calls } = slowAdapter('new', gate);
    const ws = workspace(a, db, adapter);
    const events: HubEvent[] = [];
    ws.subscribe((e) => events.push(e));
    await ws.init();
    expect(ws.snapshot().models.map((m) => m.model)).toEqual(['old']);
    answer();
    await ws.settled();
    expect(ws.snapshot().models.map((m) => m.model)).toEqual(['new']);
    expect(events.some((e) => e.t === 'settings.updated' && e.models?.[0]?.model === 'new')).toBe(true);
    await ws.switchRepo(b);
    expect(ws.snapshot().models.map((m) => m.model)).toEqual(['new']);
    expect(calls).toEqual({ installed: 1, listed: 1 });
    expect([...savedCatalog(db, [adapter])!.models.keys()]).toEqual(['new']);
  });

  it('a run started before the CLIs answer waits for them', async () => {
    const a = gitRepo();
    const db = await previousSession([a]);
    const { gate, open: answer } = deferred();
    const ws = workspace(a, db, slowAdapter('new', gate).adapter);
    await ws.init();
    const orch = ws.orchestratorFor(a)!;
    await ws.handle({ c: 'task.create', title: 'T' });
    const id = ws.snapshot().tasks[0]!.id;
    const run = orch.startRun(id, { model: 'new' });
    await new Promise((r) => setTimeout(r, 50));
    expect(orch.activeCount).toBe(0);
    answer();
    expect((await run).model.label).toBe('new');
    await ws.idle();
  });

  it('switching to a repo that is still opening waits for it, and the last choice wins', async () => {
    const [a, b, c] = [gitRepo(), gitRepo(), gitRepo()];
    const db = await previousSession([a, b, c]);
    const ws = workspace(a, db, slowAdapter('new').adapter);
    await ws.init();
    const toC = ws.handle({ c: 'workspace.switchRepo', path: c });
    const toB = ws.handle({ c: 'workspace.switchRepo', path: b });
    await Promise.all([toC, toB]);
    expect(ws.snapshot().repoPath).toBe(b);
    await ws.settled();
    expect(ws.snapshot().repoPath).toBe(b);
  });

  it('drops from the list a repo that cannot be opened', async () => {
    const a = gitRepo();
    const db = await previousSession([a]);
    const broken = mkdtempSync(join(tmpdir(), 'hub-broken-'));
    // `.hub` as a file: the database cannot be created inside it.
    writeFileSync(join(broken, '.hub'), '');
    db.prepare('INSERT INTO workspace_repos (path, name, added_at, active) VALUES (?, ?, ?, 0)').run(broken, 'broken', '2099');
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ws = workspace(a, db, slowAdapter('new').adapter);
    const events: HubEvent[] = [];
    ws.subscribe((e) => events.push(e));
    await ws.init();
    await ws.settled();
    log.mockRestore();
    const last = events.findLast((e) => e.t === 'workspace.profiles');
    expect(last?.t === 'workspace.profiles' && last.repos.map((r) => r.path)).toEqual([a]);
  });

  it('closing while the rest is still opening leaves nothing behind', async () => {
    const [a, b, c] = [gitRepo(), gitRepo(), gitRepo()];
    const db = await previousSession([a, b, c]);
    const ws = workspace(a, db, slowAdapter('new').adapter);
    await ws.init();
    ws.close();
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await ws.settled();
    log.mockRestore();
    warn.mockRestore();
    expect(ws.orchestratorFor(b)).toBeUndefined();
    expect(ws.orchestratorFor(c)).toBeUndefined();
  });
});
