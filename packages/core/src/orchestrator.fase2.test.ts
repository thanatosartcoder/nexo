import { coded } from './test-coded-events';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { parseRouteSteps } from './repo';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'claude' as const },
];
const GEMINI = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' as const },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'gemini' as const },
];

/** Runs stay alive (FAKE_CLI_HANG) so a switch can happen mid-run. */
const HANG = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1' };
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

async function setup(opts: { claude?: ProviderAdapter; gemini?: ProviderAdapter; countdownMs?: number } = {}) {
  const orch = new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: opts.countdownMs ?? 60_000,
    quotaPollMs: 0,
    adapters: [opts.claude ?? fakeAdapter('claude', CLAUDE, QUICK), opts.gemini ?? fakeAdapter('gemini', GEMINI, HANG)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events };
}

const until = async (cond: () => boolean, ms = 5_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('Orchestrator (Fase 2) · router', () => {
  it('classifies new tasks and routes them by level and quota', async () => {
    const { orch } = await setup();
    const normal = orch.createTask('Exportar reportes a CSV');
    expect(normal).toMatchObject({ level: 3, manual: false, model: { model: 'gemini-4-neon' } });
    const docs = orch.createTask('Actualizar el README');
    expect(docs.level).toBe(1);
    expect(docs.model.provider).toBe('gemini');
    const hard = orch.createTask('Migrar la autenticación de pagos a JWT');
    expect(hard.level).toBe(5);
    expect(hard.reasons).toContain('touches critical modules (pagos)');
    expect(hard.reasonMsgs).toContainEqual(expect.objectContaining({ code: 'router.reason.critical', params: { modules: 'pagos' } }));
    expect(hard.model.model).toBe('gemini-4-carbon');

    // Strict order: level 1 takes the first step, and moves to the next one when it is spent.
    expect(orch.routing.route(1).chosen?.model).toBe('gemini-4-hydrogen');
    // With Gemini's session nearly spent, new work goes to Claude.
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 97 });
    expect(orch.createTask('Exportar usuarios a CSV').model.model).toBe('claude-sonnet-5-5');
    const spent = orch.routing.route(1);
    expect(spent.chosen?.model).toBe('claude-haiku-5-5');
    expect(spent.steps[0]).toMatchObject({ model: 'gemini-4-hydrogen', skipped: { code: 'router.skip.session', params: { pct: 97 } } });
    // A manual choice always wins.
    expect(orch.createTask('Otra', undefined, 'gemini-4-neon')).toMatchObject({ manual: true, model: { model: 'gemini-4-neon' } });
    orch.close();
  });

  it('refines the level with the cheap LLM classifier and records its usage', async () => {
    const claude = fakeAdapter('claude', CLAUDE, QUICK);
    claude.structured = async () => ({
      output: { level: 5, reasons: ['reescritura del núcleo'], estimatedTokens: 300_000 },
      usage: { type: 'usage', input: 4_000, output: 300, costUsd: 0.001 },
    });
    const { orch, events } = await setup({ claude });
    orch.routing.updateSettings({ llmClassifier: true });
    const t = orch.createTask('Exportar reportes a CSV');
    expect(t.level).toBe(3);
    await orch.idle();
    const after = orch.snapshot().tasks.find((x) => x.id === t.id)!;
    expect(after).toMatchObject({ level: 5, reasons: ['reescritura del núcleo'], estimatedTokens: 300_000, tokens: 4_300 });
    expect(after.model.model).toBe('gemini-4-carbon');
    expect(events).toContainEqual({ t: 'task.classified', taskId: t.id, level: 5, reasons: ['reescritura del núcleo'] });
    orch.close();
  });

  it('lets the user move tasks and give them back to the router', async () => {
    const { orch } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'task.update', taskId: t.id, status: 'review', model: 'claude-opus-5-5' });
    expect(orch.snapshot().tasks[0]).toMatchObject({ status: 'review', manual: true, model: { model: 'claude-opus-5-5' } });
    await orch.handle({ c: 'task.update', taskId: t.id, model: null });
    expect(orch.snapshot().tasks[0]).toMatchObject({ manual: false, model: { model: 'gemini-4-neon' } });
    orch.close();
  });

  it('rejects an invalid table with its code and saves nothing', async () => {
    const { orch, events } = await setup();
    const before = orch.routing.settings();
    const bad = { ...before.table, rows: [{ levels: [3], label: 'x', chain: [] }] };
    await orch.handle({ c: 'settings.update', patch: { table: bad, switchAtPct: 80 } });
    expect(events.find((e) => e.t === 'error')).toMatchObject({ msg: { code: 'routing.table.emptyChain' } });
    expect(events.some((e) => e.t === 'settings.updated')).toBe(false);
    expect(orch.routing.settings()).toEqual(before);
    orch.close();
  });

  it('exposes settings, prices and forecasts', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'settings.update', patch: { switchAtPct: 90, effort: 'high' } });
    await orch.handle({ c: 'price.update', price: { model: 'claude-opus-5-5', inputPerMtok: 5, outputPerMtok: 25 } });
    const snap = orch.snapshot();
    expect(snap.settings).toMatchObject({ switchAtPct: 90, effort: 'high', warnBeforeSwitch: true });
    expect(snap.prices).toContainEqual({ model: 'gemini-4-neon', inputPerMtok: 3, outputPerMtok: 15 });
    expect(snap.prices).toContainEqual({ model: 'claude-opus-5-5', inputPerMtok: 5, outputPerMtok: 25 });
    expect(events.some((e) => e.t === 'settings.updated')).toBe(true);
    orch.close();
  });
});

describe('Orchestrator (Fase 19) · route steps and chain switching', () => {
  const chain = ['gemini-4-hydrogen', 'claude-haiku-5-5', 'gemini-4-neon'];
  const withChain = (orch: Orchestrator) => {
    const t = orch.routing.settings().table;
    orch.routing.updateSettings({ table: { ...t, rows: t.rows.map((r) => (r.levels.includes(1) ? { ...r, chain } : r)) } });
  };

  it('persists routeSteps on the task and reloads them from the repo', async () => {
    const { orch } = await setup();
    const t = orch.createTask('Actualizar el README');
    expect(t.level).toBe(1);
    expect(t.routeSteps).toEqual([{ model: 'gemini-4-hydrogen' }]);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.routeSteps).toEqual([{ model: 'gemini-4-hydrogen' }]);
    // A manual choice records just that model.
    await orch.handle({ c: 'task.update', taskId: t.id, model: 'claude-opus-5-5' });
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.routeSteps).toEqual([{ model: 'claude-opus-5-5' }]);
    orch.close();
  });

  it('records why a step was skipped when the task is created', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 97 });
    const t = orch.createTask('Actualizar el README');
    expect(t.routeSteps![0]).toMatchObject({ model: 'gemini-4-hydrogen', skipped: { code: 'router.skip.session' } });
    orch.close();
  });

  it('proposes the next chain step mid-task, and reports noProvider when the chain is spent', async () => {
    const { orch, events } = await setup();
    withChain(orch);
    const t = orch.createTask('Actualizar el README');
    await orch.startRun(t.id);
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 96 });
    expect(events.find((e) => e.t === 'switch.proposed')).toMatchObject({ taskId: t.id, to: { model: 'claude-haiku-5-5' } });
    await orch.handle({ c: 'switch.cancel', taskId: t.id });
    orch.close();

    const b = await setup();
    withChain(b.orch);
    await b.orch.handle({ c: 'dev.simulateQuota', provider: 'claude', pct: 99 });
    const t2 = b.orch.createTask('Actualizar el README');
    await b.orch.startRun(t2.id);
    await b.orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 96 });
    expect(b.events.find((e) => e.t === 'error' && e.msg?.code === 'quota.noProvider')).toMatchObject({ msg: { params: { reasonCode: 'quota.switch.sessionAt' } } });
    expect(b.events.some((e) => e.t === 'switch.proposed')).toBe(false);
    await b.orch.handle({ c: 'run.cancel', runId: b.orch.snapshot().runs[0]!.id });
    b.orch.close();
  });

  it('parseRouteSteps is defensive', () => {
    expect(parseRouteSteps(null)).toBeUndefined();
    expect(parseRouteSteps('{bad')).toBeUndefined();
    expect(parseRouteSteps('{"model":"x"}')).toBeUndefined();
    expect(parseRouteSteps('[{"model":"a"},{"nope":1},3,{"model":"b","skipped":{"code":"router.skip.weekly","message":"m"}}]')?.map((x) => x.model)).toEqual(['a', 'b']);
  });

  it('switches to the step after the current one, not the first available step', async () => {
    const { orch, events } = await setup({ claude: fakeAdapter('claude', CLAUDE, HANG) });
    withChain(orch);
    const t = orch.createTask('Actualizar el README', undefined, 'claude-haiku-5-5');
    await orch.startRun(t.id);
    await orch.handle({ c: 'dev.simulateQuota', provider: 'claude', pct: 96 });
    // Without `after`, the router would pick gemini-4-hydrogen (step 1).
    expect(events.find((e) => e.t === 'switch.proposed')).toMatchObject({ taskId: t.id, from: { model: 'claude-haiku-5-5' }, to: { model: 'gemini-4-neon' } });
    await orch.handle({ c: 'switch.cancel', taskId: t.id });
    await orch.handle({ c: 'run.cancel', runId: orch.snapshot().runs[0]!.id });
    orch.close();
  });

  it('route({ after }) returns the steps after that model, or the whole chain if it is not in it', async () => {
    const { orch } = await setup();
    withChain(orch);
    expect(orch.routing.route(1, { after: 'gemini-4-hydrogen' }).steps.map((s) => s.model)).toEqual(['claude-haiku-5-5']);
    expect(orch.routing.route(1, { after: 'nope' }).steps[0]!.model).toBe('gemini-4-hydrogen');
    orch.close();
  });

  it('routePreview() has a default entry plus one per row keyed by rowKey', async () => {
    const { orch } = await setup();
    const prev = orch.routing.routePreview();
    expect(prev.map((p) => p.key)).toEqual(['default', '1,2', '3', '4,5']);
    for (const p of prev) expect(p.chosen).toBe(p.steps.find((s) => !s.skipped)?.model);
    expect(prev[0]!.chosen).toBeTruthy();
    orch.close();
  });
});

describe('Orchestrator (Fase 2) · switch with notice (SPEC §7.4)', () => {
  it('proposes at 95 %, switches on its own after the countdown, and can be undone', async () => {
    const { orch, events } = await setup({ countdownMs: 150 });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.startRun(t.id);
    expect(orch.snapshot().runs[0]!.model.provider).toBe('gemini');

    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 95 });
    const proposed = events.find((e) => e.t === 'switch.proposed');
    expect(proposed).toMatchObject({ taskId: t.id, from: { model: 'gemini-4-neon' }, to: { model: 'claude-sonnet-5-5' }, reason: 'Gemini 4 Neon is at 95% of its session.', reasonMsg: { code: 'quota.switch.sessionAt' } });

    // Nobody answers: it switches by itself and relaunches with the handoff.
    await until(() => events.some((e) => e.t === 'switch.confirmed'));
    await orch.idle();
    const [latest, first] = orch.snapshot().runs;
    expect(first).toMatchObject({ status: 'cancelled', model: { provider: 'gemini' } });
    expect(latest).toMatchObject({ status: 'done', model: { model: 'claude-sonnet-5-5' } });
    expect(latest!.handoffFrom).toBeTruthy();
    expect(events).toContainEqual(expect.objectContaining({ t: 'handoff.written', taskId: t.id }));

    // Deshacer: back to Gemini with the context.
    await orch.handle({ c: 'switch.undo', taskId: t.id });
    expect(events).toContainEqual({ t: 'switch.undone', taskId: t.id });
    expect(orch.snapshot().runs[0]).toMatchObject({ model: { model: 'gemini-4-neon' }, status: 'running' });
    const back = orch.snapshot().runs[0]!;
    await orch.handle({ c: 'run.cancel', runId: back.id });
    orch.close();
  });

  it('stays put when the user declines, and does not ask again for that run', async () => {
    const { orch, events } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    const run = await orch.startRun(t.id);
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 96 });
    await orch.handle({ c: 'switch.cancel', taskId: t.id });
    expect(events).toContainEqual({ t: 'switch.cancelled', taskId: t.id });
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 98 });
    expect(events.filter((e) => e.t === 'switch.proposed')).toHaveLength(1);
    expect(orch.snapshot().runs[0]).toMatchObject({ id: run.id, status: 'running' });
    await orch.handle({ c: 'run.cancel', runId: run.id });
    orch.close();
  });

  it('switches right away when the notice is off, and after a quota error', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'settings.update', patch: { warnBeforeSwitch: false } });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.startRun(t.id);
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 99 });
    await orch.idle();
    expect(events.some((e) => e.t === 'switch.proposed')).toBe(false);
    expect(orch.snapshot().runs[0]).toMatchObject({ status: 'done', model: { provider: 'claude' } });
    orch.close();

    // A run that dies on its quota also triggers the switch.
    const limited = await setup({ claude: fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-limit.jsonl') }) });
    // Switching moves forward in the chain: Claude must come before Gemini for level 3.
    const tbl = limited.orch.routing.settings().table;
    limited.orch.routing.updateSettings({ table: { ...tbl, rows: tbl.rows.map((r) => (r.levels.includes(3) ? { ...r, chain: ['claude-sonnet-5-5', 'gemini-4-neon'] } : r)) } });
    const t2 = limited.orch.createTask('Exportar reportes a CSV', undefined, 'claude-sonnet-5-5');
    await limited.orch.startRun(t2.id);
    await limited.orch.idle();
    expect(limited.events.find((e) => e.t === 'switch.proposed')).toMatchObject({ to: { provider: 'gemini' } });
    await limited.orch.handle({ c: 'switch.cancel', taskId: t2.id });
    limited.orch.close();
  });

  it('warns once when a provider runs on paid overage and stops routing to it', async () => {
    const { orch, events } = await setup({ claude: fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-overage.jsonl') }) });
    const t = orch.createTask('Exportar reportes a CSV', undefined, 'claude-sonnet-5-5');
    await orch.startRun(t.id);
    await orch.idle();
    const warnings = events.filter((e) => e.t === 'error' && e.msg?.code.startsWith('quota.overage'));
    expect(warnings).toHaveLength(1);
    expect(orch.snapshot().runs[0]!.status).toBe('done');
    expect(orch.routing.route(3).chosen?.provider).toBe('gemini');
    orch.close();
  });
});
