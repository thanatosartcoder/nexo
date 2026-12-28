import { coded } from './test-coded-events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { flowToYaml, nextCopyName, validateImportYaml } from '@hub/workflows';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];
const GEMINI = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' as const },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const },
];

const FILE = 'src/reportes/csv.ts';
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE };
const HANG = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1' };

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
    prPollMs: 0,
    adapters: [opts.claude ?? fakeAdapter('claude', CLAUDE, QUICK), opts.gemini ?? fakeAdapter('gemini', GEMINI, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, repoPath };
}

const wf = (orch: Orchestrator, taskId: string) => orch.snapshot().workflows!.find((w) => w.taskId === taskId)!;

const until = async (cond: () => boolean, ms = 8_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

function spyPrompts(adapter: ProviderAdapter, prompts: string[]): ProviderAdapter {
  return {
    ...adapter,
    run(req) {
      prompts.push(req.prompt);
      return adapter.run(req);
    },
  };
}

describe('Orchestrator (Fase 6) · live step limits and model validation', () => {
  it('6.0: rejects adding a 13th step to a live flow without changing it', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    const yaml = flowToYaml({
      name: 'Doce pasos',
      steps: Array.from({ length: 12 }, () => ({ role: 'implementer' as const, model: 'gemini-4-neon' })),
    });
    await orch.handle({ c: 'flow.save', yaml });
    const t = orch.createTask('Flujo lleno');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'doce-pasos' });
    const runId = wf(orch, t.id).id!;

    await orch.handle({ c: 'workflow.addStep', workflowRunId: runId, step: { role: 'tester', model: 'gemini-4-hydrogen' } });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: 'A flow allows at most 12 steps.', code: 'flow.maxSteps' } });
    expect(wf(orch, t.id).steps).toHaveLength(12);

    await orch.handle({ c: 'workflow.cancel', taskId: t.id });
    await orch.idle();
    orch.close();
  });

  it('6.1: rejects adding a live step with an unknown model and accepts a chosen known model', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    const yaml = flowToYaml({
      name: 'Un paso',
      steps: [{ role: 'implementer', model: 'gemini-4-neon' }],
    });
    await orch.handle({ c: 'flow.save', yaml });
    const t = orch.createTask('Probar modelo elegido');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'un-paso' });
    const runId = wf(orch, t.id).id!;

    await orch.handle({ c: 'workflow.addStep', workflowRunId: runId, step: { role: 'tester', model: 'modelo-desconocido' } });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: 'Invalid step: unknown model “modelo-desconocido”.', code: 'flow.unknownModel' } });
    expect(wf(orch, t.id).steps).toHaveLength(1);

    await orch.handle({ c: 'workflow.addStep', workflowRunId: runId, step: { role: 'tester', model: 'claude-haiku-5-5' } });
    expect(wf(orch, t.id).steps).toHaveLength(2);
    expect(wf(orch, t.id).steps[1]!.model?.model).toBe('claude-haiku-5-5');

    await orch.handle({ c: 'workflow.cancel', taskId: t.id });
    await orch.idle();
    orch.close();
  });

  it('6.5: importing a flow with an existing slug as a copy creates slug-2', async () => {
    const { orch } = await setup();
    const yaml = flowToYaml({
      name: 'Mi flujo',
      steps: [{ role: 'implementer', model: 'gemini-4-neon' }],
    });
    await orch.handle({ c: 'flow.save', yaml });
    const known = new Set(orch.snapshot().models.map((m) => m.model));
    const check = validateImportYaml(yaml, known);
    expect(check.ok).toBe(true);
    if (!check.ok) return;

    const savedSlugs = new Set(orch.snapshot().flows!.filter((f) => f.source === 'saved').map((f) => f.slug));
    expect(savedSlugs.has(check.slug)).toBe(true);
    const copy = nextCopyName(check.flow.name, savedSlugs);
    expect(copy.slug).toBe('mi-flujo-2');

    await orch.handle({ c: 'flow.save', yaml: flowToYaml({ ...check.flow, name: copy.name }) });
    expect(orch.snapshot().flows!.some((f) => f.slug === 'mi-flujo-2' && f.source === 'saved')).toBe(true);
    orch.close();
  });
});

describe('Orchestrator (Fase 6) · human approval step (6.2)', () => {
  const APPROVAL_FLOW = `name: Plan y aprobar
steps:
  - role: planner
    model: gemini-4-neon
  - role: approval
    message: Revisa el plan antes de implementar
  - role: implementer
    model: claude-sonnet-5-5
`;

  it('pauses at approval without launching a run, reject repeats previous step with note, approve continues with note', async () => {
    const geminiPrompts: string[] = [];
    const claudePrompts: string[] = [];
    const { orch } = await setup({
      gemini: spyPrompts(fakeAdapter('gemini', GEMINI, QUICK), geminiPrompts),
      claude: spyPrompts(fakeAdapter('claude', CLAUDE, QUICK), claudePrompts),
    });
    await orch.handle({ c: 'flow.save', yaml: APPROVAL_FLOW });
    const t = orch.createTask('Diseñar pagos');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'plan-y-aprobar' });
    await until(() => wf(orch, t.id)?.status === 'waiting_approval');
    await orch.idle();

    // Paused at approval: only planner ran, zero runs on approval step.
    expect(wf(orch, t.id)).toMatchObject({
      status: 'waiting_approval',
      step: 1,
      note: 'Revisa el plan antes de implementar',
    });
    expect(wf(orch, t.id).steps[1]).toMatchObject({ role: 'approval', state: 'waiting_approval', runIds: [] });
    expect(orch.snapshot().runs.filter((r) => r.taskId === t.id)).toHaveLength(1);
    const runId = wf(orch, t.id).id!;

    // Reject: goes back to planner with the note in its prompt, then stops at approval again.
    await orch.handle({ c: 'workflow.reject', workflowRunId: runId, note: 'Incluye también migraciones' });
    await until(() => wf(orch, t.id)?.status === 'waiting_approval' && orch.snapshot().runs.filter((r) => r.taskId === t.id).length === 2);
    await orch.idle();
    expect(geminiPrompts).toHaveLength(2);
    expect(geminiPrompts[1]).toMatch(/Incluye también migraciones/);

    // Approve: continues to implementer with the approval note in its prompt.
    await orch.handle({ c: 'workflow.approve', workflowRunId: runId, note: 'Adelante con la fase 1' });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(claudePrompts).toHaveLength(1);
    expect(claudePrompts[0]).toMatch(/Adelante con la fase 1/);
    expect(wf(orch, t.id).steps.map((s) => s.state)).toEqual(['done', 'done', 'done']);
    orch.close();
  });
});

describe('Orchestrator (Fase 6) · conditional retry onFail (6.3)', () => {
  const RETRY_FLOW = `name: Implementar y probar
steps:
  - role: implementer
    model: gemini-4-neon
  - role: tester
    model: claude-sonnet-5-5
    onFail:
      goto: implementer
      max: 2
`;

  it('loops back to implementer when tester reports failure, then completes on the next pass', async () => {
    const geminiPrompts: string[] = [];
    let testerRuns = 0;
    const baseClaude = fakeAdapter('claude', CLAUDE, QUICK);
    let currentOrch: Orchestrator | undefined;
    const claude: ProviderAdapter = {
      ...baseClaude,
      run(req) {
        testerRuns++;
        if (testerRuns === 1 && currentOrch) {
          // Simulate agent calling MCP report_step_result({ ok: false, reason }) during run 1.
          currentOrch.store.reportStepResult(req.runId, false, 'Falló el test de impuestos');
        }
        return baseClaude.run(req);
      },
    };
    const { orch } = await setup({
      gemini: spyPrompts(fakeAdapter('gemini', GEMINI, QUICK), geminiPrompts),
      claude,
    });
    currentOrch = orch;

    await orch.handle({ c: 'flow.save', yaml: RETRY_FLOW });
    const t = orch.createTask('Calcular impuestos');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-probar', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();

    expect(geminiPrompts).toHaveLength(2);
    expect(geminiPrompts[1]).toMatch(/Falló el test de impuestos/);
    expect(testerRuns).toBe(2);
    expect(wf(orch, t.id).steps[1]!.attempt).toBe(2);
    orch.close();
  });

  it('pauses the flow when onFail.max is exceeded', async () => {
    const FAIL = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_EXIT: '1' };
    const { orch } = await setup({
      gemini: fakeAdapter('gemini', GEMINI, QUICK),
      claude: fakeAdapter('claude', CLAUDE, FAIL),
    });
    await orch.handle({ c: 'flow.save', yaml: RETRY_FLOW });
    const t = orch.createTask('Tests rotos siempre');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-probar', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'paused');
    await orch.idle();

    expect(wf(orch, t.id)).toMatchObject({
      status: 'paused',
      step: 1,
      note: 'Tester failed 2 times: review it.',
      noteMsg: { code: 'flow.failedTimes', params: { step: 'Tester', stepRole: 'tester', times: 2 } },
    });
    // 1 initial + 2 retries = 3 implementer runs and 3 tester runs.
    const runs = orch.snapshot().runs.filter((r) => r.taskId === t.id);
    expect(runs.filter((r) => r.role === 'implementer')).toHaveLength(3);
    expect(runs.filter((r) => r.role === 'tester')).toHaveLength(3);
    orch.close();
  });
});

describe('Orchestrator (Fase 6) · parallel step groups (6.4)', () => {
  const PARALLEL_FLOW = `name: Implementar y paralelo
steps:
  - role: implementer
    model: gemini-4-neon
  - parallel:
      - role: docs
        model: gemini-4-hydrogen
      - role: tester
        model: claude-haiku-5-5
`;

  it('merges parallel branches touching different files into the flow worktree', async () => {
    const { orch, repoPath } = await setup({
      gemini: fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/guia.md' }),
      claude: fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/guia.test.ts' }),
    });
    await orch.handle({ c: 'flow.save', yaml: PARALLEL_FLOW });
    const t = orch.createTask('Documentar y probar en paralelo');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-paralelo', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();

    const wt = join(repoPath, '.hub', 'worktrees', t.id);
    expect(readFileSync(join(wt, 'src', 'guia.md'), 'utf8')).toMatch(/gemini-4-hydrogen/);
    expect(readFileSync(join(wt, 'src', 'guia.test.ts'), 'utf8')).toMatch(/claude-haiku-5-5/);
    const view = wf(orch, t.id);
    expect(view.steps[1]).toMatchObject({ role: 'parallel', state: 'done' });
    expect(view.steps[1]!.branches).toHaveLength(2);
    expect(view.steps[1]!.branches!.map((b) => b.state)).toEqual(['done', 'done']);
    orch.close();
  });

  it('pauses the flow with the conflict note when parallel branches clash on the same file', async () => {
    const { orch } = await setup({
      gemini: fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/compartido.ts' }),
      claude: fakeAdapter('claude', CLAUDE, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/compartido.ts' }),
    });
    await orch.handle({ c: 'flow.save', yaml: PARALLEL_FLOW });
    const t = orch.createTask('Choque paralelo');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-paralelo', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'paused');
    await orch.idle();

    expect(wf(orch, t.id)).toMatchObject({
      status: 'paused',
      step: 1,
      note: expect.stringMatching(/The parallel steps clash in src\/compartido\.ts/),
      noteMsg: { code: 'flow.parallelConflict', params: { files: expect.stringMatching(/src\/compartido\.ts/) } },
    });
    orch.close();
  });

  it('city.organize asks a cheap model on the folder tree and persists .hub/city.json', async () => {
    const gemini = fakeAdapter('gemini', GEMINI, QUICK);
    gemini.structured = async () => ({
      output: JSON.stringify({
        modules: [{ name: 'Reportes CSV', paths: ['src/reportes'] }],
      }),
      usage: { type: 'usage', input: 1200, output: 180 },
    });
    const { orch, events, repoPath } = await setup({ gemini });
    await orch.handle({ c: 'city.organize' });
    expect(orch.snapshot().buildings.map((b) => b.module)).toEqual(['Reportes CSV']);
    expect(JSON.parse(readFileSync(join(repoPath, '.hub', 'city.json'), 'utf8'))).toMatchObject({
      version: 1,
      generatedBy: 'Gemini 4 Hydrogen',
      modules: [{ name: 'Reportes CSV', paths: ['src/reportes'] }],
    });
    expect(events.some((e) => e.t === 'notice' && /City organized with Gemini 4 Hydrogen/.test(e.msg.message))).toBe(true);
    orch.close();
  });
});
