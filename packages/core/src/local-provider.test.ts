import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalAdapter } from '@hub/adapters';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];

let srv: Server;
let base = '';
let now = 1_000_000;

beforeEach(async () => {
  now = 1_000_000;
  srv = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }] }));
      if (req.url === '/v1/chat/completions') return res.end(JSON.stringify({ choices: [{ message: { content: '{"level":1}' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } }));
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`;
});
afterEach(() => {
  srv.close();
});

/** Bounded polling: `cond` is retried every 20 ms for up to 3 s. */
async function until(cond: () => boolean, ms = 3_000): Promise<void> {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
}

async function setup(localRun?: LocalAdapter['run']) {
  // The fake CLI has no one-shot mode: the cloud classifier answers level 2 directly.
  const cloud = {
    ...fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') }),
    structured: async () => ({ output: '{"level":2}' }),
  };
  const local = new LocalAdapter({ settings: () => orch.routing.settings().local, now: () => now });
  if (localRun) local.run = localRun;
  const orch: Orchestrator = new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    adapters: [cloud, local],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  return { orch, events, local };
}

describe('local provider in the core', () => {
  it('refreshCatalog() picks up the local models and pushes them as settings.updated', async () => {
    const { orch, events } = await setup();
    expect(orch.snapshot().models.some((m) => m.provider === 'local')).toBe(false);
    orch.routing.updateSettings({ local: { baseUrl: base } });
    await orch.refreshCatalog();
    expect(orch.modelRef('local/llama3.2')).toMatchObject({ provider: 'local', label: 'llama3.2 · Local' });
    const last = events.findLast((e) => e.t === 'settings.updated') as Extract<HubEvent, { t: 'settings.updated' }>;
    expect(last.models?.map((m) => m.model)).toContain('local/llama3.2');
  });

  it('a chain with a local model picks it online and skips it as offline when the server stops', async () => {
    const { orch } = await setup();
    orch.routing.updateSettings({ local: { baseUrl: base }, llmClassifier: false });
    await orch.refreshCatalog();
    const chain = ['local/llama3.2', 'claude-sonnet-5-5'];
    const t = orch.routing.settings().table;
    orch.routing.updateSettings({ table: { ...t, defaultChain: chain, rows: t.rows.map((r) => ({ ...r, chain })) } });
    expect(orch.routing.route(3).chosen?.model).toBe('local/llama3.2');
    await new Promise<void>((r) => srv.close(() => r()));
    now += 31_000;
    // Each route() read kicks the async health refresh until it lands.
    await until(() => orch.routing.route(3).steps[0]?.skipped?.code === 'router.skip.offline');
    const r = orch.routing.route(3);
    expect(r.chosen?.model).toBe('claude-sonnet-5-5');
    expect(r.steps[0]).toMatchObject({ model: 'local/llama3.2', skipped: { code: 'router.skip.offline' } });
  });

  it('internalModel failing falls back to the cloud with a single notice', async () => {
    const { orch, events, local } = await setup();
    orch.routing.updateSettings({ local: { baseUrl: base }, internalModel: 'local/llama3.2' });
    await orch.refreshCatalog();
    // Healthy: the local model answers and nothing is announced.
    const ok = await orch.routing.classify('Actualizar el README', undefined, []);
    expect(ok.model?.provider).toBe('local');
    expect(events.filter((e) => e.t === 'notice')).toHaveLength(0);
    await new Promise<void>((r) => srv.close(() => r()));
    now += 31_000;
    await until(() => !local.online());
    for (let i = 0; i < 2; i++) {
      const a = await orch.routing.classify('Actualizar el README', undefined, []);
      expect(a.model?.provider).toBe('claude');
    }
    const notices = events.filter((e) => e.t === 'notice') as Extract<HubEvent, { t: 'notice' }>[];
    expect(notices).toHaveLength(1);
    expect(notices[0]!.msg.code).toBe('local.internalFallback');
  });

  it('a configured local model with the server down at startup is skipped as offline, not unknown', async () => {
    await new Promise<void>((r) => srv.close(() => r()));
    const { orch } = await setup();
    orch.routing.updateSettings({ local: { baseUrl: base, models: [{ id: 'llama3.2', label: 'llama3.2 · Local' }] } });
    await orch.refreshCatalog();
    const chain = ['local/llama3.2', 'claude-sonnet-5-5'];
    const t = orch.routing.settings().table;
    orch.routing.updateSettings({ table: { ...t, defaultChain: chain, rows: t.rows.map((r) => ({ ...r, chain })) } });
    const r = orch.routing.route(3);
    expect(r.chosen?.model).toBe('claude-sonnet-5-5');
    expect(r.steps[0]).toMatchObject({ model: 'local/llama3.2', skipped: { code: 'router.skip.offline' } });
  });

  it('a failing cloud internalModel does not raise the local fallback notice', async () => {
    const { orch, events } = await setup();
    orch.routing.updateSettings({ internalModel: 'claude-sonnet-5-5' });
    // Sonnet answers with garbage, so Haiku (also cloud) takes over.
    (orch as unknown as { cfg: { adapters: { structured?: unknown }[] } }).cfg.adapters[0]!.structured = (() => {
      let n = 0;
      return async () => ({ output: n++ === 0 ? 'garbage' : '{"level":2}' });
    })();
    const r = await orch.routing.classify('Actualizar el README', undefined, []);
    expect(r.model?.model).toBe('claude-haiku-5-5');
    expect(events.filter((e) => e.t === 'notice')).toHaveLength(0);
  });

  it('local.test reports models, latency and json_schema support without saving anything', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'local.test', baseUrl: base, apiKey: 'k' });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(res).toMatchObject({ ok: true, models: ['qwen2.5-coder:14b', 'llama3.2'], jsonSchema: true });
    expect(orch.routing.settings().local).toBeUndefined();
    await orch.handle({ c: 'local.test', baseUrl: 'http://127.0.0.1:9/v1' });
    const bad = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(bad).toMatchObject({ ok: false, models: [], msg: { code: 'local.unreachable' } });
  });

  it('a local agent run that loses its server proposes a switch to the next model', async () => {
    const { orch, events } = await setup(async function* () {
      yield { type: 'error', message: 'The local server is not responding.', retryable: true, unreachable: true };
      yield { type: 'done', ok: false };
    });
    orch.routing.updateSettings({ local: { baseUrl: base } });
    await orch.refreshCatalog();
    const t = orch.createTask('Actualizar el README', undefined, 'local/llama3.2');
    await orch.startRun(t.id);
    await orch.idle();
    const proposed = events.find((e) => e.t === 'switch.proposed') as Extract<HubEvent, { t: 'switch.proposed' }> | undefined;
    expect(proposed).toMatchObject({ taskId: t.id, from: { provider: 'local' }, reasonMsg: { code: 'local.unreachable', params: { url: base } } });
    orch.close();
  });
});
