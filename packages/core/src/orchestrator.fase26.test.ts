import { coded } from './test-coded-events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { taskWorktreePath } from './git';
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
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };
const WRITES = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE };

async function setup(opts: { claude?: ProviderAdapter; gemini?: ProviderAdapter } = {}) {
  const repoPath = gitRepo();
  const db = openDb(':memory:');
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db,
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
  const bases = (wfId: string): Record<string, string> => {
    const row = db.prepare('SELECT step_bases FROM workflow_runs WHERE id = ?').get(wfId) as { step_bases: string | null };
    return row.step_bases ? (JSON.parse(row.step_bases) as Record<string, string>) : {};
  };
  const def = (wfId: string) =>
    JSON.parse((db.prepare('SELECT def FROM workflow_runs WHERE id = ?').get(wfId) as { def: string }).def) as { steps: { instructions?: string }[] };
  return { orch, events, bases, def, repoPath };
}

const wf = (orch: Orchestrator, taskId: string) => orch.snapshot().workflows!.find((w) => w.taskId === taskId)!;
const task = (orch: Orchestrator, taskId: string) => orch.snapshot().tasks.find((t) => t.id === taskId)!;

const until = async (cond: () => boolean, ms = 8_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

function spyPrompts(adapter: ProviderAdapter, prompts: string[], systems: string[] = []): ProviderAdapter {
  return {
    ...adapter,
    run(req) {
      prompts.push(req.prompt);
      systems.push(req.systemAppend ?? '');
      return adapter.run(req);
    },
  };
}

const THREE = `name: Tres pasos
steps:
  - role: implementer
    model: gemini-4-neon
  - role: reviewer
    model: claude-sonnet-5-5
    instructions: Review everything
  - role: tester
    model: claude-haiku-5-5
`;

const PAUSE_FIRST = `name: Pausa propia
steps:
  - role: implementer
    model: gemini-4-neon
    pause: true
  - role: reviewer
    model: claude-sonnet-5-5
`;

const NO_PAUSE = `name: Sin pausa
steps:
  - role: implementer
    model: gemini-4-neon
  - role: reviewer
    model: claude-sonnet-5-5
`;

const THEN_APPROVAL = `name: Luego aprobar
steps:
  - role: implementer
    model: gemini-4-neon
  - role: approval
  - role: reviewer
    model: claude-sonnet-5-5
`;

const ONE = `name: Uno solo
steps:
  - role: implementer
    model: gemini-4-neon
`;

/** Waits until the flow sits at a checkpoint with its card filled in. */
const atCheckpoint = async (orch: Orchestrator, taskId: string) => {
  await until(() => wf(orch, taskId)?.status === 'waiting_approval' && !!wf(orch, taskId).checkpoint);
  await orch.idle();
};

describe('Orchestrator (Fase 26) · supervised flows', () => {
  it('a manual flow is supervised by default and stops after the first step with its card', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Supervisado');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);

    const view = wf(orch, t.id);
    expect(view).toMatchObject({ status: 'waiting_approval', step: 0, supervised: true, noteMsg: { code: 'flow.checkpointWaiting' } });
    expect(view.checkpoint).toMatchObject({ step: 0, role: 'implementer', next: { step: 1, role: 'reviewer', instructions: 'Review everything', editable: true } });
    expect(view.checkpoint!.model?.model).toBe('gemini-4-neon');
    expect(view.steps.map((s) => s.state)).toEqual(['done', 'pending', 'pending']);
    expect(view.steps[1]!.runIds).toEqual([]);
    expect(task(orch, t.id).status).toBe('review');
    expect(events.some((e) => e.t === 'notice' && e.msg?.code === 'flow.checkpointPending')).toBe(true);
    orch.close();
  });

  it('an automatic flow never stops at checkpoints', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Automático');
    await orch.workflows.apply(t.id, 'tres-pasos', { auto: true });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, t.id)).toMatchObject({ supervised: false });
    expect(wf(orch, t.id).checkpoint).toBeUndefined();
    expect(wf(orch, t.id).steps.every((s) => s.runIds?.length === 1)).toBe(true);
    orch.close();
  });

  it('unsupervised: a step with pause: true stops; without it the flow runs on', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'flow.save', yaml: PAUSE_FIRST });
    await orch.handle({ c: 'flow.save', yaml: NO_PAUSE });
    const a = orch.createTask('Con pausa');
    await orch.handle({ c: 'flow.apply', taskId: a.id, slug: 'pausa-propia', supervised: false });
    await atCheckpoint(orch, a.id);
    expect(wf(orch, a.id)).toMatchObject({ status: 'waiting_approval', step: 0, supervised: false });
    expect(wf(orch, a.id).steps[1]!.runIds).toEqual([]);

    const b = orch.createTask('Sin pausa');
    await orch.handle({ c: 'flow.apply', taskId: b.id, slug: 'sin-pausa', supervised: false });
    await until(() => wf(orch, b.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, b.id).checkpoint).toBeUndefined();
    orch.close();
  });

  it('no checkpoint before an approval step, nor after the last step', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'flow.save', yaml: THEN_APPROVAL });
    await orch.handle({ c: 'flow.save', yaml: ONE });
    const a = orch.createTask('Antes de aprobar');
    await orch.handle({ c: 'flow.apply', taskId: a.id, slug: 'luego-aprobar' });
    await until(() => wf(orch, a.id)?.status === 'waiting_approval');
    await orch.idle();
    expect(wf(orch, a.id)).toMatchObject({ step: 1, noteMsg: { code: 'flow.approvalWaiting' } });
    expect(wf(orch, a.id).checkpoint).toBeUndefined();
    expect(wf(orch, a.id).steps[1]!.state).toBe('waiting_approval');

    const b = orch.createTask('Uno');
    await orch.handle({ c: 'flow.apply', taskId: b.id, slug: 'uno-solo' });
    await until(() => wf(orch, b.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, b.id).checkpoint).toBeUndefined();
    orch.close();
  });

  it('the card lists the files the step wrote, and checkpointDiff scopes the diff to the step', async () => {
    const { orch, events } = await setup({ gemini: fakeAdapter('gemini', GEMINI, WRITES) });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Con archivos');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);

    const cp = wf(orch, t.id).checkpoint!;
    expect(cp.files).toEqual([{ path: FILE, status: 'added', additions: 1, deletions: 0 }]);
    expect(cp.filesTotal).toBe(1);

    await orch.handle({ c: 'workflow.checkpointDiff', workflowRunId: wf(orch, t.id).id! });
    const diff = events.filter((e) => e.t === 'task.diff').at(-1);
    expect(diff).toMatchObject({
      t: 'task.diff',
      diff: { taskId: t.id, available: true, scope: { kind: 'step', step: 0, workflowRunId: wf(orch, t.id).id } },
    });
    expect(diff?.t === 'task.diff' && diff.diff.files.map((f) => f.path)).toEqual([FILE]);
    orch.close();
  });

  it('approve with skipNext jumps to the step after next', async () => {
    const claudePrompts: string[] = [];
    const { orch, events } = await setup({ claude: spyPrompts(fakeAdapter('claude', CLAUDE, QUICK), claudePrompts) });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Saltar');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    const id = wf(orch, t.id).id!;

    await orch.handle({ c: 'workflow.approve', workflowRunId: id, skipNext: true });
    // Step 3 is the last one: no checkpoint after it, the flow ends.
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(wf(orch, t.id).steps[1]!.runIds).toEqual([]);
    expect(wf(orch, t.id).steps[2]!.runIds).toHaveLength(1);
    expect(claudePrompts).toHaveLength(1);
    expect(events.some((e) => e.t === 'notice' && e.msg?.code === 'flow.stepSkipped')).toBe(true);
    orch.close();
  });

  it('approve with nextInstructions rewrites the next step and starts it', async () => {
    const claudeSystems: string[] = [];
    const { orch, events, def } = await setup({ claude: spyPrompts(fakeAdapter('claude', CLAUDE, QUICK), [], claudeSystems) });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Editar siguiente');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    const id = wf(orch, t.id).id!;

    await orch.handle({ c: 'workflow.approve', workflowRunId: id, nextInstructions: 'Only docs' });
    // Supervised: it stops again after the edited step.
    await until(() => wf(orch, t.id)?.status === 'waiting_approval' && wf(orch, t.id).checkpoint?.step === 1);
    await orch.idle();
    expect(def(id).steps[1]!.instructions).toBe('Only docs');
    expect(wf(orch, t.id).steps[1]!.runIds).toHaveLength(1);
    expect(claudeSystems[0]).toMatch(/Only docs/);
    expect(claudeSystems[0]).not.toMatch(/Review everything/);
    expect(events.some((e) => e.t === 'notice' && e.msg?.code === 'flow.stepSkipped')).toBe(false);
    orch.close();
  });

  it('approve with an empty nextInstructions clears the next step instructions', async () => {
    const { orch, def } = await setup();
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Limpiar siguiente');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    const id = wf(orch, t.id).id!;
    expect(def(id).steps[1]!.instructions).toBeTruthy();
    await orch.handle({ c: 'workflow.approve', workflowRunId: id, nextInstructions: '  ' });
    await until(() => wf(orch, t.id)?.status === 'waiting_approval' && wf(orch, t.id).checkpoint?.step === 1);
    await orch.idle();
    expect(def(id).steps[1]).not.toHaveProperty('instructions');
    orch.close();
  });

  it('a flow that cannot reach a checkpoint stores no step bases', async () => {
    const { orch, bases } = await setup({ gemini: fakeAdapter('gemini', GEMINI, WRITES) });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Sin bases');
    await orch.workflows.apply(t.id, 'tres-pasos', { auto: true });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(bases(wf(orch, t.id).id!)).toEqual({});
    orch.close();
  });

  it('reject at a checkpoint redoes the same step with the note, keeping its base', async () => {
    const geminiPrompts: string[] = [];
    const { orch, bases } = await setup({ gemini: spyPrompts(fakeAdapter('gemini', GEMINI, WRITES), geminiPrompts) });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Rehacer');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    const id = wf(orch, t.id).id!;
    const base0 = bases(id)['0'];
    expect(base0).toBeTruthy();

    await orch.handle({ c: 'workflow.reject', workflowRunId: id, note: 'fix names' });
    await until(() => wf(orch, t.id)?.steps[0]!.runIds?.length === 2 && !!wf(orch, t.id).checkpoint);
    await orch.idle();
    expect(wf(orch, t.id)).toMatchObject({ status: 'waiting_approval', step: 0 });
    expect(wf(orch, t.id).steps[1]!.runIds).toEqual([]);
    expect(geminiPrompts).toHaveLength(2);
    expect(geminiPrompts[1]).toMatch(/asked you to redo it: fix names/);
    expect(bases(id)['0']).toBe(base0);
    // Both passes appended to the file: the card measures from the original base.
    expect(wf(orch, t.id).checkpoint!.files).toEqual([{ path: FILE, status: 'added', additions: 2, deletions: 0 }]);
    orch.close();
  });

  it('a step paused mid-run and resumed keeps its base: the card still lists what it wrote before the pause', async () => {
    // First run writes the file and hangs; the resumed run finishes without writing.
    const hangs = fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1', FAKE_CLI_APPEND: FILE });
    const quick = fakeAdapter('gemini', GEMINI, QUICK);
    let calls = 0;
    const gemini: ProviderAdapter = { ...quick, run: (req) => (calls++ === 0 ? hangs : quick).run(req), cancel: (id) => (hangs.cancel(id), quick.cancel(id)) };
    const { orch, bases, repoPath } = await setup({ gemini });
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Pausar a mitad');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    const id = wf(orch, t.id).id!;
    await until(() => !!bases(id)['0'] && existsSync(join(taskWorktreePath(repoPath, t.id), FILE)));
    const base0 = bases(id)['0'];

    await orch.handle({ c: 'workflow.pause', taskId: t.id });
    await orch.idle();
    expect(wf(orch, t.id).status).toBe('paused');
    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    await atCheckpoint(orch, t.id);

    expect(calls).toBe(2);
    expect(bases(id)['0']).toBe(base0);
    expect(wf(orch, t.id).checkpoint).toMatchObject({ step: 0, files: [{ path: FILE, status: 'added', additions: 1, deletions: 0 }] });
    orch.close();
  });

  it('resume at a checkpoint asks to approve first', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Reanudar');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    await orch.handle({ c: 'workflow.resume', taskId: t.id });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { code: 'flow.approveFirst' } });
    expect(wf(orch, t.id).steps[1]!.runIds).toEqual([]);
    orch.close();
  });

  it('the UI hears the step is running before its agent launches (apply and approve)', async () => {
    // Each launch records the flow views already emitted, to prove the view comes before the slow work.
    const seen: { step: number; status?: string; checkpoint: boolean }[][] = [];
    let events: HubEvent[] = [];
    const watch = (adapter: ProviderAdapter): ProviderAdapter => ({
      ...adapter,
      run(req) {
        seen.push(
          events.flatMap((e) => (e.t === 'workflow.updated' ? [{ step: e.workflow.step ?? -1, status: e.workflow.status, checkpoint: !!e.workflow.checkpoint }] : [])),
        );
        return adapter.run(req);
      },
    });
    const ctx = await setup({ claude: watch(fakeAdapter('claude', CLAUDE, QUICK)), gemini: watch(fakeAdapter('gemini', GEMINI, QUICK)) });
    events = ctx.events;
    const { orch } = ctx;
    await orch.handle({ c: 'flow.save', yaml: THREE });
    const t = orch.createTask('Rápido');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'tres-pasos' });
    await atCheckpoint(orch, t.id);
    expect(seen[0]!.at(-1)).toEqual({ step: 0, status: 'running', checkpoint: false });

    await orch.handle({ c: 'workflow.approve', workflowRunId: wf(orch, t.id).id! });
    await atCheckpoint(orch, t.id);
    expect(seen[1]!.at(-1)).toEqual({ step: 1, status: 'running', checkpoint: false });
    orch.close();
  });
});
