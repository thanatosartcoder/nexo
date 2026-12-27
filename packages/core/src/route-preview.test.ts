import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { HubError, type HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];

async function setup() {
  const orch = new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    adapters: [fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') })],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  return { orch, events };
}

describe('route preview and table restore', () => {
  it('sends the preview after a settings update', async () => {
    const { orch, events } = await setup();
    events.length = 0;
    await orch.handle({ c: 'settings.update', patch: { switchAtPct: 90 } });
    const ev = events.find((e) => e.t === 'routing.preview') as Extract<HubEvent, { t: 'routing.preview' }>;
    expect(ev.preview[0]?.key).toBe('default');
    expect(ev.preview.length).toBe(orch.routing.settings().table.rows.length + 1);
  });

  it('restores the built-in table with table: null', async () => {
    const { orch } = await setup();
    const t = orch.routing.settings().table;
    await orch.handle({ c: 'settings.update', patch: { table: { ...t, defaultChain: ['claude-haiku-5-5'] } } });
    expect(orch.routing.settings().table.defaultChain).toEqual(['claude-haiku-5-5']);
    await orch.handle({ c: 'settings.update', patch: { table: null } });
    expect(orch.routing.settings().table).toEqual(t);
  });

  it('sends the preview after refreshCatalog()', async () => {
    const { orch, events } = await setup();
    events.length = 0;
    await orch.refreshCatalog();
    expect(events.some((e) => e.t === 'routing.preview')).toBe(true);
  });

  it('sends the preview when a quota change alters the choice, and not for an identical update', async () => {
    const { orch, events } = await setup();
    const hint = (usedPct: number) => ({ type: 'quota_hint' as const, window: '5h' as const, usedPct, resetsAt: '2099-01-01T00:00:00Z', scope: 'account' as const });
    const record = (usedPct: number) => (orch as unknown as { recordQuota(p: string, ev: ReturnType<typeof hint>): void }).recordQuota('claude', hint(usedPct));
    const previews = () => events.filter((e) => e.t === 'routing.preview') as Extract<HubEvent, { t: 'routing.preview' }>[];
    record(10);
    events.length = 0;
    record(10);
    record(10);
    expect(previews().length).toBe(0);
    record(99);
    expect(previews().length).toBe(1);
    record(99);
    expect(previews().length).toBe(1);
  });

  it('a step whose provider is configured but not installed is skipped as notInstalled; unknown ids stay unknownModel', async () => {
    const missingGemini = {
      ...fakeAdapter('gemini', [{ id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'gemini' }], {}),
      isInstalled: async () => false,
    };
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: gitRepo(),
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      adapters: [fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') }), missingGemini],
    });
    await orch.init();
    // No OpenCode adapter at all, and an id with no recognisable provider: both stay unknownModel.
    const chain = ['gemini-4-carbon', 'openrouter/qwen3', 'mystery-model', 'claude-sonnet-5-5'];
    const t = orch.routing.settings().table;
    orch.routing.updateSettings({ table: { ...t, defaultChain: chain, rows: t.rows.map((r) => ({ ...r, chain })) } });
    const r = orch.routing.route(3);
    expect(r.chosen?.model).toBe('claude-sonnet-5-5');
    expect(r.steps.map((s) => s.skipped?.code)).toEqual(['router.skip.notInstalled', 'router.skip.unknownModel', 'router.skip.unknownModel', undefined]);
    expect(orch.routing.routePreview()[0]!.steps[0]!.skipped?.code).toBe('router.skip.notInstalled');
  });

  it('rejects an invalid table without saving it', () => {
    const t = orch0().routing.settings().table;
    expect(() => orch0().routing.updateSettings({ table: { ...t, defaultChain: [] } })).toThrow(HubError);
  });
});

function orch0() {
  return new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    adapters: [],
  });
}
