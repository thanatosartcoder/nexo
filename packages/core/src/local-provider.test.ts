import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalAdapter } from '@hub/adapters';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { LOCAL_API_KEY_MASK, type HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];

let srv: Server;
let base = '';
let now = 1_000_000;
let ollama = false;
let hang = false;
let chatModels: string[] = [];
let auths: (string | undefined)[] = [];
const M24 = { totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84, formFactor: 'laptop' as const };
/** Cold server: nothing is loaded until the probe's chat lands, and llama3.2 is installed too. */
let cold = false;
let chatted = false;
/** The probe model pins its own num_ctx in its Modelfile. */
let probeNumCtx = false;

beforeEach(async () => {
  now = 1_000_000;
  ollama = false;
  hang = false;
  cold = false;
  chatted = false;
  probeNumCtx = false;
  chatModels = [];
  auths = [];
  srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') auths.push(req.headers.authorization);
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }, ...(ollama ? [{ id: 'gemma4:31b-cloud' }] : [])] }));
      if (ollama && req.url === '/api/tags')
        return res.end(
          JSON.stringify({
            models: [
              { name: 'gemma4:31b-cloud', size: 342, details: {} },
              { name: 'qwen2.5-coder:14b', size: 9_000_000_000, details: { parameter_size: '14.8B' } },
              ...(cold ? [{ name: 'llama3.2', size: 2_000_000_000, details: { parameter_size: '3.2B' } }] : []),
            ],
          }),
        );
      if (ollama && req.url === '/api/show')
        return res.end(
          JSON.stringify({
            capabilities: ['completion', 'tools'],
            ...(probeNumCtx && JSON.parse(body).model === 'qwen2.5-coder:14b' ? { parameters: 'num_ctx                        32768' } : {}),
            model_info: cold ? { 'general.architecture': 'llama', 'llama.context_length': 131072 } : {},
          }),
        );
      if (ollama && req.url === '/api/ps')
        return res.end(JSON.stringify({ models: cold && !chatted ? [] : [{ name: 'qwen2.5-coder:14b', context_length: 32768 }] }));
      if (req.url === '/v1/chat/completions') {
        try {
          chatModels.push(JSON.parse(body).model);
          chatted = true;
        } catch {
          /* ignore */
        }
        if (hang) return; // never answers; the client times out
      }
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

describe('local api key redaction', () => {
  it('never emits the real key and keeps it when a patch omits it or sends the mask', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: 'sk-secret' } } });
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base } } });
    expect(orch.routing.settings().local?.apiKey).toBe('sk-secret');
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: LOCAL_API_KEY_MASK } } });
    expect(orch.routing.settings().local?.apiKey).toBe('sk-secret');
    await orch.handle({ c: 'settings.update', patch: { switchAtPct: 91 } });
    const emitted = JSON.stringify([...events, { snapshot: orch.snapshot().settings }]);
    expect(emitted).not.toContain('sk-secret');
    const last = events.findLast((e) => e.t === 'settings.updated') as Extract<HubEvent, { t: 'settings.updated' }>;
    expect(last.settings.local?.apiKey).toBe(LOCAL_API_KEY_MASK);
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: 'new-key' } } });
    expect(orch.routing.settings().local?.apiKey).toBe('new-key');
  });

  it('an empty key clears the stored one and the emitted settings carry no mask', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: 'sk-secret' } } });
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: '' } } });
    expect(orch.routing.settings().local).not.toHaveProperty('apiKey');
    const last = events.findLast((e) => e.t === 'settings.updated') as Extract<HubEvent, { t: 'settings.updated' }>;
    expect(last.settings.local).not.toHaveProperty('apiKey');
  });

  it('local.test without a key falls back to the stored one', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: base, apiKey: 'sk-secret' } } });
    auths = [];
    await orch.handle({ c: 'local.test', baseUrl: base });
    expect(auths).toContain('Bearer sk-secret');
  });

  it('local.test against a different server never sends the stored key', async () => {
    const { orch } = await setup();
    // Same server written with a trailing slash: the stored key is reused.
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: `${base}/`, apiKey: 'sk-secret' } } });
    auths = [];
    await orch.handle({ c: 'local.test', baseUrl: base });
    expect(auths).toContain('Bearer sk-secret');
    // The key belongs to another server: the test server gets no key at all.
    await orch.handle({ c: 'settings.update', patch: { local: { baseUrl: 'http://127.0.0.1:9/v1' } } });
    expect(orch.routing.settings().local?.apiKey).toBe('sk-secret');
    auths = [];
    await orch.handle({ c: 'local.test', baseUrl: base });
    expect(auths.length).toBeGreaterThan(0);
    expect(auths.every((h) => h === undefined)).toBe(true);
  });
});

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

  it("internalModel: '' switches internal work back to the cloud order", async () => {
    const { orch } = await setup();
    orch.routing.updateSettings({ local: { baseUrl: base } });
    await orch.refreshCatalog();
    await orch.handle({ c: 'settings.update', patch: { internalModel: 'local/llama3.2' } });
    expect((await orch.routing.classify('Actualizar el README', undefined, [])).model?.provider).toBe('local');
    // What the UI sends for "cloud model" (JSON would drop `undefined`).
    await orch.handle({ c: 'settings.update', patch: { internalModel: '' } });
    expect(orch.routing.settings()).not.toHaveProperty('internalModel');
    chatModels = [];
    const r = await orch.routing.classify('Actualizar el README', undefined, []);
    expect(r.model?.model).toBe('claude-haiku-5-5');
    expect(chatModels).toEqual([]);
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

  it('machine.info answers with the machine, with no local server configured', async () => {
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    await orch.handle({ c: 'machine.info' });
    expect(events.findLast((e) => e.t === 'machine.info')).toEqual({ t: 'machine.info', machine: M24 });
    expect(orch.routing.settings().local).toBeUndefined();
  });

  it('local.test reports models, latency and json_schema support without saving anything', async () => {
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    await orch.handle({ c: 'local.test', baseUrl: base, apiKey: 'k' });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(res).toMatchObject({ ok: true, ids: ['qwen2.5-coder:14b', 'llama3.2'], jsonSchema: true });
    expect(res.machine).toEqual(M24);
    expect(res.recommendations).toHaveLength(4);
    expect(res.fits?.map((f) => f.id)).toEqual(['qwen2.5-coder:14b', 'llama3.2']);
    expect(res.fits?.every((f) => f.fit === 'unknown')).toBe(true);
    expect(orch.routing.settings().local).toBeUndefined();
    await orch.handle({ c: 'local.test', baseUrl: 'http://127.0.0.1:9/v1' });
    const bad = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(bad).toMatchObject({ ok: false, ids: [], msg: { code: 'local.unreachable' } });
  });

  it('local.test on an Ollama server carries fits, machine and recommendations', async () => {
    ollama = true;
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    await orch.handle({ c: 'local.test', baseUrl: base });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(res.machine).toEqual(M24);
    expect(res.recommendations).toHaveLength(4);
    expect(res.fits?.find((f) => f.id === 'gemma4:31b-cloud')).toMatchObject({ cloud: true, fit: 'unknown' });
    expect(res.fits?.find((f) => f.id === 'qwen2.5-coder:14b')).toMatchObject({ cloud: false, agent: 'yes', loadedContext: 32768 });
    // The cloud model is listed first by Ollama; the probe must skip it.
    expect(chatModels).toEqual(['qwen2.5-coder:14b']);
  });

  it('on a cold server, models that are not loaded take the context the probe revealed', async () => {
    ollama = true;
    cold = true;
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    await orch.handle({ c: 'local.test', baseUrl: base });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(chatModels).toEqual(['qwen2.5-coder:14b']);
    expect(res.fits?.find((f) => f.id === 'qwen2.5-coder:14b')).toMatchObject({ agent: 'yes', loadedContext: 32768 });
    expect(res.fits?.find((f) => f.id === 'llama3.2')).toMatchObject({ agent: 'yes', configuredContext: 32768, maxContext: 131072 });
    expect(res.fits?.find((f) => f.id === 'llama3.2')).not.toHaveProperty('loadedContext');
  });

  it('a probe model with its own num_ctx says nothing about the server default', async () => {
    ollama = true;
    cold = true;
    probeNumCtx = true;
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    await orch.handle({ c: 'local.test', baseUrl: base });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    expect(res.fits?.find((f) => f.id === 'qwen2.5-coder:14b')).toMatchObject({ agent: 'yes', loadedContext: 32768, configuredContext: 32768 });
    const other = res.fits?.find((f) => f.id === 'llama3.2');
    expect(other?.agent).toBe('unknown');
    expect(other).not.toHaveProperty('configuredContext');
  });

  it('a probe that times out marks the model slow, internal-only and leaves jsonSchema unknown', async () => {
    ollama = true;
    hang = true;
    const { orch, events } = await setup();
    orch.machineReader = async () => M24;
    orch.localProbeTimeoutMs = 150;
    await orch.handle({ c: 'local.test', baseUrl: base });
    const res = events.findLast((e) => e.t === 'local.testResult') as Extract<HubEvent, { t: 'local.testResult' }>;
    const f = res.fits?.find((x) => x.id === 'qwen2.5-coder:14b');
    expect(f?.agent).toBe('internalOnly');
    expect(f?.notes.map((n) => n.code)).toContain('local.slowFirstToken');
    expect(res.jsonSchema).toBeUndefined();
    expect(res.ok).toBe(true);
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
