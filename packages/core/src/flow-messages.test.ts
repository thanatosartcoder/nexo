import { coded } from './test-coded-events';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { MSG_EN, formatMessage, type HubEvent, type Msg, type ProviderAdapter } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import type { CoreRepo } from './repo';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { noteMsgOf, stepParams, whenParams } from './workflow-engine';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const GEMINI = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/a.ts' };
const HANG = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1' };
const FAIL = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_EXIT: '1' };

const TWO_STEPS = `name: Implementar y revisar
steps:
  - role: implementer
    model: gemini-4-neon
    fallback: claude-sonnet-5-5
  - role: reviewer
    name: Revisión final
    model: claude-sonnet-5-5
`;

async function setup(opts: { claude?: ProviderAdapter; gemini?: ProviderAdapter } = {}) {
  const orch = new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    adapters: [opts.claude ?? fakeAdapter('claude', CLAUDE, QUICK), opts.gemini ?? fakeAdapter('gemini', GEMINI, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events };
}

const until = async (cond: () => boolean, ms = 8_000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const repoOf = (orch: Orchestrator) => (orch as unknown as { repo: CoreRepo }).repo;
const wf = (orch: Orchestrator, taskId: string) => orch.snapshot().workflows!.find((w) => w.taskId === taskId)!;

/** A coded message is well formed: known code, and `message` is its English template filled with its params. */
function expectCoded(m: Msg | undefined): void {
  expect(m).toBeDefined();
  expect(Object.keys(MSG_EN)).toContain(m!.code);
  expect(m!.message).toBe(formatMessage(MSG_EN[m!.code], m!.params));
  expect(m!.message).not.toMatch(/[¿¡áéíóúñ«»]/);
}

function flowNotices(events: HubEvent[]): Msg[] {
  return events.flatMap((e) => (e.t === 'notice' && e.msg?.code.startsWith('flow.') ? [e.msg] : []));
}

describe('flow engine messages are coded (Fase 18, tanda 4)', () => {
  it('notices and notes carry flow.* codes with the English message; roles travel as ids', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, FAIL), claude: fakeAdapter('claude', CLAUDE, HANG) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar' });
    // Gemini fails → the step retries on its fallback (Claude, which hangs).
    await until(() => flowNotices(events).some((m) => m.code === 'flow.fallbackAfterFailure'));
    await orch.handle({ c: 'workflow.pause', taskId: t.id });
    const paused = wf(orch, t.id);
    expect(paused.status).toBe('paused');
    expectCoded(paused.noteMsg);
    expect(paused.noteMsg!.code).toBe('flow.pausedByUser');
    expect(paused.note).toBe(paused.noteMsg!.message);

    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    await orch.handle({ c: 'workflow.cancel', taskId: t.id });
    await orch.idle();
    expect(wf(orch, t.id).noteMsg?.code).toBe('flow.cancelledByUser');

    const coded = flowNotices(events);
    expect(coded.map((m) => m.code)).toEqual(expect.arrayContaining(['flow.fallbackAfterFailure', 'flow.resumed']));
    for (const m of coded) expectCoded(m);
    const fallback = coded.find((m) => m.code === 'flow.fallbackAfterFailure')!;
    expect(fallback.params).toMatchObject({ step: 'Implementer', stepRole: 'implementer', model: 'Gemini 4 Neon', fallback: 'Claude Sonnet 5.5' });
    // No flow notice goes out without a code any more.
    expect(events.filter((e) => e.t === 'notice' && !e.msg)).toEqual([]);
    orch.close();
  });

  it('a step with its own name sends that name and no role id', async () => {
    const { orch, events } = await setup({ claude: fakeAdapter('claude', CLAUDE, HANG) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS.replace('    fallback: claude-sonnet-5-5\n', '') });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar', supervised: false });
    await until(() => wf(orch, t.id)?.step === 1);
    const id = wf(orch, t.id).id!;
    await orch.handle({ c: 'workflow.addStep', workflowRunId: id, step: { role: 'docs', model: 'gemini-4-neon' }, at: 2 });
    await orch.handle({ c: 'workflow.removeStep', workflowRunId: id, index: 1 });
    const err = events.findLast((e) => e.t === 'error');
    expect(err?.t === 'error' && err.msg?.code).toBe('flow.onlyPendingSteps');
    const view = wf(orch, t.id);
    expect(view.steps[1]).toMatchObject({ role: 'reviewer', name: 'Revisión final' });
    expect(view.steps[0]!.name).toBeUndefined();
    orch.close();
  });

  it('old rows without a code show their stored note as-is and still resume a budget stop', async () => {
    const { orch } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar' });
    await orch.handle({ c: 'workflow.pause', taskId: t.id });
    const id = wf(orch, t.id).id!;
    // A note written before Fase 18: plain Spanish text, no note_msg.
    repoOf(orch).updateWorkflowRun(id, { note: 'Presupuesto del flujo agotado (20k de 19k tokens).' });
    const legacy = wf(orch, t.id);
    expect(legacy.note).toBe('Presupuesto del flujo agotado (20k de 19k tokens).');
    expect(legacy.noteMsg).toBeUndefined();
    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    expect(repoOf(orch).workflowRun(id)!.boost).toBeGreaterThan(0);
    orch.close();
  });
});

describe('flow templates and generation in the active language', () => {
  it('lists built-in templates in the UI language with coded trigger summaries', async () => {
    const { orch, events } = await setup();
    const es = orch.snapshot().flows!.filter((f) => f.source === 'template');
    expect(es.map((f) => f.name)).toEqual(expect.arrayContaining(['Feature completa', 'Bugfix rápido']));
    expect(es[0]!.triggerMsg).toEqual({ code: 'flow.trigger.manual', message: 'Manual' });
    expect(es[0]!.trigger).toBe('Manual');

    await orch.handle({ c: 'settings.update', patch: { locale: 'en' } });
    const updated = events.findLast((e) => e.t === 'flows.updated');
    const en = updated?.t === 'flows.updated' ? updated.flows.filter((f) => f.source === 'template') : [];
    expect(en.map((f) => f.slug)).toEqual(es.map((f) => f.slug));
    expect(en.map((f) => f.name)).toEqual(expect.arrayContaining(['Full feature', 'Quick bugfix', 'Safe refactor', 'Cross-provider PR review']));
    for (const f of en) expect(`${f.name} ${f.description} ${f.yaml}`).not.toMatch(/[¿¡áéíóúñ]/);

    // Saving a template keeps the text it was created with, whatever the language later.
    await orch.handle({ c: 'flow.save', yaml: en.find((f) => f.slug === 'bugfix-rapido')!.yaml });
    const afterSave = orch.snapshot().flows!;
    expect(afterSave.find((f) => f.slug === 'quick-bugfix')).toMatchObject({ source: 'saved', name: 'Quick bugfix' });
    // The saved copy replaces its template in the list (no duplicate), in either language.
    expect(afterSave.filter((f) => f.name === 'Quick bugfix')).toHaveLength(1);
    expect(afterSave.some((f) => f.slug === 'bugfix-rapido')).toBe(false);
    await orch.handle({ c: 'settings.update', patch: { locale: 'es' } });
    const inSpanish = orch.snapshot().flows!;
    expect(inSpanish.find((f) => f.slug === 'quick-bugfix')).toMatchObject({ source: 'saved', name: 'Quick bugfix' });
    expect(inSpanish.some((f) => f.slug === 'bugfix-rapido' || f.name === 'Bugfix rápido')).toBe(false);
    // Applying the template's key runs the person's saved file.
    const t = orch.createTask('Arreglar el login');
    await orch.workflows.apply(t.id, 'bugfix-rapido');
    expect(wf(orch, t.id)).toMatchObject({ slug: 'quick-bugfix', name: 'Quick bugfix' });
    await orch.workflows.cancel(t.id);
    orch.close();
  });

  it('asks the generator for names in the UI language and fails with a coded error', async () => {
    const { orch, events } = await setup();
    const prompts: string[] = [];
    orch.routing.structured = (async (prompt: string) => {
      prompts.push(prompt);
      return undefined;
    }) as typeof orch.routing.structured;
    await orch.handle({ c: 'settings.update', patch: { locale: 'en' } });
    await orch.handle({ c: 'flow.generate', description: 'Fix the login' });
    expect(prompts[0]).toMatch(/Short name in English\./);
    expect(prompts[0]).toMatch(/^Design a workflow of coding agents for Nexo/);
    const err = events.findLast((e) => e.t === 'error');
    expect(err?.t === 'error' && err.msg?.code).toBe('flow.generateFailed');
    orch.close();
  });
});

describe('whenParams', () => {
  it('counts days from today and gives a 24 h time valid in both languages', () => {
    const now = new Date(2026, 11, 18, 10, 0);
    expect(whenParams(new Date(2026, 11, 18, 14, 5).toISOString(), now)).toEqual({ days: 0, time: '14:05' });
    expect(whenParams(new Date(2026, 11, 19, 9, 0).toISOString(), now)).toEqual({ days: 1, time: '09:00' });
    expect(whenParams(new Date(2026, 11, 21, 9, 0).toISOString(), now).days).toBe(3);
    const m = MSG_EN['flow.waitingQuota'];
    expect(formatMessage(m, { model: 'Claude', reason: 'is out', days: 1, time: '09:00' })).toBe('Waiting for quota: Claude is out; resumes on its own tomorrow at 09:00.');
    expect(formatMessage(m, { model: 'Claude', reason: 'is out', days: 3, time: '09:00' })).toMatch(/in 3 days at 09:00\.$/);
  });
});

describe('engine helpers', () => {
  it('noteMsgOf ignores malformed or foreign note_msg values', () => {
    expect(noteMsgOf({ note_msg: null })).toBeUndefined();
    expect(noteMsgOf({ note_msg: '' })).toBeUndefined();
    expect(noteMsgOf({ note_msg: '{not json' })).toBeUndefined();
    expect(noteMsgOf({ note_msg: '"just text"' })).toBeUndefined();
    expect(noteMsgOf({ note_msg: 'null' })).toBeUndefined();
    expect(noteMsgOf({ note_msg: JSON.stringify({ code: 'flow.pausedByUser' }) })).toBeUndefined();
    const ok = { code: 'flow.pausedByUser', message: 'Paused by the user.' };
    expect(noteMsgOf({ note_msg: JSON.stringify(ok) })).toEqual(ok);
  });

  it('stepParams names roles by id: one for a step, comma-joined for an unnamed parallel group', () => {
    expect(stepParams({ role: 'tester', model: 'a' } as never)).toEqual({ step: 'Tester', stepRole: 'tester' });
    expect(stepParams({ role: 'tester', name: 'Pruebas', model: 'a' } as never, 'target')).toEqual({ target: 'Pruebas' });
    const group = { parallel: [{ role: 'tester', model: 'a' }, { role: 'docs', model: 'b' }] } as never;
    expect(stepParams(group)).toEqual({ step: 'Tester + Docs', stepRoles: 'tester,docs' });
    expect(stepParams({ name: 'Cierre', parallel: [{ role: 'tester', model: 'a' }, { role: 'docs', model: 'b' }] } as never)).toEqual({ step: 'Cierre' });
  });
});
