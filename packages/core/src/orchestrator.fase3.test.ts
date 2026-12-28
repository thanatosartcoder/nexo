import { coded } from './test-coded-events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { TEMPLATES, flowToYaml } from '@hub/workflows';
import { Orchestrator } from './orchestrator';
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

const FILE = 'src/reportes/csv.ts';
/** Each run appends "// <model>" to FILE in its worktree and reports ~16k tokens. */
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE };
const HANG = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1' };
const FAIL = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_EXIT: '1' };

async function setup(opts: { claude?: ProviderAdapter; gemini?: ProviderAdapter } = {}) {
  const repoPath = gitRepo();
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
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
  return { orch, events, repoPath };
}

const until = async (cond: () => boolean, ms = 8_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const TWO_STEPS = `name: Implementar y revisar
steps:
  - role: implementer
    model: gemini-4-neon
    fallback: claude-sonnet-5-5
  - role: reviewer
    model: claude-sonnet-5-5
    fallback: gemini-4-neon
`;

const wf = (orch: Orchestrator, taskId: string) => orch.snapshot().workflows!.find((w) => w.taskId === taskId)!;
const notices = (events: HubEvent[]) => events.flatMap((e) => (e.t === 'notice' ? [e.msg.message] : []));

describe('Orchestrator (Fase 3) · flow library', () => {
  it('lists the 4 templates and saves, validates and reloads flows in .hub/flujos', async () => {
    const { orch, events, repoPath } = await setup();
    const names = orch.snapshot().flows!.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['Feature completa', 'Bugfix rápido', 'Refactor seguro', 'Revisión cruzada de PR']));

    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const file = join(repoPath, '.hub', 'flujos', 'implementar-y-revisar.yaml');
    expect(readFileSync(file, 'utf8')).toBe(TWO_STEPS);
    expect(orch.snapshot().flows!.find((f) => f.slug === 'implementar-y-revisar')).toMatchObject({ source: 'saved', steps: 2 });

    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS.replace('role: reviewer', 'role: revisor') });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: expect.stringMatching(/line 6 · pasos\[2\]\.rol: unknown role/), code: 'flow.invalid' } });

    // Edited outside the app: the watcher reloads it.
    writeFileSync(file, TWO_STEPS.replace('Implementar y revisar', 'Implementar y revisar v2'));
    await until(() => orch.snapshot().flows!.some((f) => f.name === 'Implementar y revisar v2'));
    writeFileSync(join(repoPath, '.hub', 'flujos', 'roto.yaml'), 'name: Roto\nsteps: []\n');
    await until(() => !!orch.snapshot().flows!.find((f) => f.slug === 'roto')?.error);
    await expect(orch.workflows.apply(orch.createTask('X').id, 'roto')).rejects.toThrow(/^Flow roto.yaml has errors:/);
    orch.close();
  });
});

describe('Orchestrator (Fase 3) · running flows', () => {
  it('runs each step as a run in the same worktree, handing context to the next', async () => {
    const { orch, events, repoPath } = await setup();
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();

    const view = wf(orch, t.id);
    expect(view.steps.map((s) => [s.role, s.model?.model, s.state])).toEqual([
      ['implementer', 'gemini-4-neon', 'done'],
      ['reviewer', 'claude-sonnet-5-5', 'done'],
    ]);
    expect(view.steps.every((s) => (s.tokens ?? 0) > 10_000)).toBe(true);
    expect(view.tokens).toBe(view.steps[0]!.tokens! + view.steps[1]!.tokens!);
    const runs = orch.snapshot().runs.filter((r) => r.taskId === t.id).reverse();
    expect(runs.map((r) => r.role)).toEqual(['implementer', 'reviewer']);
    expect(runs[1]!.handoffFrom).toBeTruthy();
    expect(events.filter((e) => e.t === 'workflow.step').map((e) => (e as { step: number }).step)).toEqual([1, 2]);
    expect(events.some((e) => e.t === 'workflow.finished' && e.taskId === t.id)).toBe(true);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)).toMatchObject({ status: 'review', workflowSlug: 'implementar-y-revisar' });
    // Both agents worked on the same worktree file.
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', t.id, FILE), 'utf8')).toBe('// gemini-4-neon\n// claude-sonnet-5-5\n');
    orch.close();
  });

  it('diff, then merge into the checked-out branch', async () => {
    const { orch, events, repoPath } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'bugfix-rapido', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();

    await orch.handle({ c: 'task.diff', taskId: t.id });
    const diff = (events.findLast((e) => e.t === 'task.diff') as Extract<HubEvent, { t: 'task.diff' }>).diff;
    expect(diff).toMatchObject({ available: true, target: 'main', branch: `hub/${t.id}` });
    expect(diff.files).toEqual([expect.objectContaining({ path: FILE, status: 'added', additions: 3, deletions: 0 })]);
    expect(diff.files[0]!.patch).toMatch(/\+\/\/ gemini-4-hydrogen/);

    await orch.handle({ c: 'task.merge', taskId: t.id });
    expect(readFileSync(join(repoPath, FILE), 'utf8')).toMatch(/gemini-4-neon/);
    expect(existsSync(join(repoPath, '.hub', 'worktrees', t.id))).toBe(false);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('done');
    expect(notices(events).at(-1)).toMatch(/merged into main \(1 file\)/);
    orch.close();
  });

  it('refuses to merge over uncommitted work, and discard throws the worktree away', async () => {
    const { orch, events, repoPath } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.startRun(t.id, { model: 'gemini-4-neon' });
    await orch.idle();
    writeFileSync(join(repoPath, 'CONTEXT.md'), 'cambio local sin commit\n');
    await orch.handle({ c: 'task.merge', taskId: t.id });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: expect.stringMatching(/unsaved changes in main/), code: 'git.dirtyTarget', params: { target: 'main' } } });
    expect(readFileSync(join(repoPath, 'CONTEXT.md'), 'utf8')).toBe('cambio local sin commit\n');

    await orch.handle({ c: 'task.discard', taskId: t.id });
    expect(existsSync(join(repoPath, '.hub', 'worktrees', t.id))).toBe(false);
    expect(existsSync(join(repoPath, FILE))).toBe(false);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('todo');
    orch.close();
  });

  it('a failing step retries once on its fallback', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, FAIL) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar', supervised: false });
    await until(() => ['done', 'failed'].includes(wf(orch, t.id)?.status ?? ''));
    await orch.idle();
    const view = wf(orch, t.id);
    expect(view.status).toBe('done');
    expect(view.steps[0]!.model?.model).toBe('claude-sonnet-5-5');
    expect(view.steps[0]!.runIds).toHaveLength(2);
    expect(notices(events).some((m) => /failed with Gemini 4 Neon; continuing with its fallback Claude Sonnet 5.5/.test(m))).toBe(true);
    expect(events.some((e) => e.t === 'notice' && e.msg?.code === 'flow.fallbackAfterFailure' && e.msg.params?.stepRole === 'implementer')).toBe(true);
    orch.close();
  });

  it('a step whose model and fallback both fail ends the flow as failed', async () => {
    const { orch } = await setup({ gemini: fakeAdapter('gemini', GEMINI, FAIL), claude: fakeAdapter('claude', CLAUDE, FAIL) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar' });
    await until(() => wf(orch, t.id)?.status === 'failed');
    await orch.idle();
    expect(wf(orch, t.id).note).toMatch(/^Implementer failed: /);
    expect(wf(orch, t.id).noteMsg).toMatchObject({ code: 'flow.stepFailed', params: { step: 'Implementer', stepRole: 'implementer' } });
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('todo');
    orch.close();
  });

  it('budgets: alert at 80 %, pause at 100 %, resume with more room', async () => {
    const { orch, events } = await setup();
    const yaml = flowToYaml({
      name: 'Tres pasos',
      budget: { tokens: 19_000 },
      steps: [
        { role: 'implementer', model: 'gemini-4-neon' },
        { role: 'reviewer', model: 'gemini-4-hydrogen' },
        { role: 'tester', model: 'gemini-4-hydrogen' },
      ],
    });
    await orch.handle({ c: 'flow.save', yaml });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'paused');
    await orch.idle();
    expect(notices(events).some((m) => /flow at 84% of its budget/.test(m))).toBe(true);
    // The step that crossed the line finished; resume goes to the next one.
    expect(wf(orch, t.id)).toMatchObject({ step: 2, note: expect.stringMatching(/^Flow budget exhausted/), noteMsg: { code: 'flow.budgetExhausted', params: { step: 0 } } });

    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, t.id).budget).toBeGreaterThan(19_000 * 1.5);
    expect(orch.snapshot().runs.filter((r) => r.taskId === t.id)).toHaveLength(3);
    orch.close();
  });

  it('pause, resume and cancel from the user', async () => {
    const { orch } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar' });
    const firstRun = orch.snapshot().runs[0]!.id;
    // "Detener" on the run pauses the flow.
    await orch.handle({ c: 'run.cancel', runId: firstRun });
    expect(wf(orch, t.id)).toMatchObject({ status: 'paused', step: 0, note: 'Stopped by the user.', noteMsg: { code: 'flow.stoppedByUser' } });
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('todo');
    await expect(orch.startRun(t.id)).rejects.toThrow(/paused flow/);

    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    expect(wf(orch, t.id).status).toBe('running');
    expect(wf(orch, t.id).steps[0]!.runIds).toHaveLength(2);
    await orch.handle({ c: 'workflow.cancel', taskId: t.id });
    await orch.idle();
    expect(wf(orch, t.id).status).toBe('cancelled');
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('todo');
    orch.close();
  });

  it('a provider switch inside a flow goes to the step fallback and stays in the step', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS.replace('fallback: claude-sonnet-5-5', 'fallback: claude-haiku-5-5') });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar', supervised: false });
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 96 });
    const proposed = events.find((e) => e.t === 'switch.proposed') as Extract<HubEvent, { t: 'switch.proposed' }>;
    expect(proposed.to.model).toBe('claude-haiku-5-5');
    await orch.handle({ c: 'switch.confirm', taskId: t.id });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    const view = wf(orch, t.id);
    expect(view.steps[0]!.runIds).toHaveLength(2);
    expect(view.steps[0]!.model?.model).toBe('claude-haiku-5-5');
    expect(view.steps[1]!.model?.model).toBe('claude-sonnet-5-5');
    orch.close();
  });
});

describe('Orchestrator (Fase 3) · triggers and generation', () => {
  it('task_level_gte applies the flow to new tasks of that level', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS.replace('steps:', 'trigger: { type: task_level_gte, level: 4 }\nsteps:') });
    const easy = orch.createTask('Actualizar el README');
    const hard = orch.createTask('Migrar la autenticación de pagos a JWT');
    await until(() => wf(orch, hard.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, easy.id)).toBeUndefined();
    expect(notices(events)).toContain('Level 5 task: applying flow “Implementar y revisar” automatically.');
    orch.close();
  });

  it('schedule creates a task and runs the flow on it', async () => {
    const { orch } = await setup();
    const yaml = flowToYaml({ ...TEMPLATES['revision-cruzada-pr']!, trigger: { type: 'schedule', cron: '0 7 * * 1-5', task: 'Revisión diaria' } });
    await orch.handle({ c: 'flow.save', yaml });
    expect(orch.snapshot().flows!.find((f) => f.slug === 'revision-cruzada-de-pr')!.nextRun).toBeTruthy();
    orch.workflows.onSchedule(orch.library.get('revision-cruzada-de-pr')!);
    const task = orch.snapshot().tasks.find((x) => x.title === 'Revisión diaria')!;
    await until(() => wf(orch, task.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, task.id).steps).toHaveLength(3);
    orch.close();
  });

  it('generates a flow from a description with a cheap model', async () => {
    const claude = fakeAdapter('claude', CLAUDE, QUICK);
    claude.structured = async () => ({
      output: `Aquí va: ${JSON.stringify({ ...TEMPLATES['bugfix-rapido'], name: 'Arreglo con docs', steps: [...TEMPLATES['bugfix-rapido']!.steps, { role: 'docs', model: 'gemini-4-hydrogen' }] })}`,
      usage: { type: 'usage', input: 3000, output: 400 },
    });
    const { orch, events } = await setup({ claude });
    await orch.handle({ c: 'flow.generate', description: 'arregla bugs y documenta' });
    const gen = events.find((e) => e.t === 'flow.generated') as Extract<HubEvent, { t: 'flow.generated' }>;
    expect(gen.model).toBe('Claude Haiku 5.5');
    expect(gen.yaml).toMatch(/name: Arreglo con docs/);
    expect(gen.yaml).toMatch(/role: docs/);
    orch.close();
  });
});
