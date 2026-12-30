import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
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
    adapters: [opts.claude ?? fakeAdapter('claude', CLAUDE, QUICK), opts.gemini ?? fakeAdapter('gemini', GEMINI, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, repoPath, db };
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

const xp = (orch: Orchestrator) => orch.snapshot().game!.player.xp;
const rewards = (events: HubEvent[]) => events.flatMap((e) => (e.t === 'game.reward' ? [e] : []));

describe('Orchestrator (Fase 4) · city', () => {
  it('builds the city from the repo: LOC, files and import streets, with stable positions', async () => {
    const { orch, repoPath } = await setup();
    writeFileSync(join(repoPath, 'src', 'reportes', 'index.ts'), "import { cobrar } from '../pagos';\nexport const r = cobrar;\n");
    writeFileSync(join(repoPath, 'src', 'pagos', 'index.ts'), 'export const cobrar = 1;\nexport const b = 2;\n');
    await orch.refreshCity();
    const snap = orch.snapshot();
    expect(snap.buildings.map((b) => [b.module, b.loc, b.files])).toEqual(expect.arrayContaining([['reportes', 2, 1], ['pagos', 2, 1]]));
    expect(snap.roads).toEqual([expect.objectContaining({ from: 'pagos', to: 'reportes', weight: 1 })]);
    const before = Object.fromEntries(snap.buildings.map((b) => [b.module, b.position]));

    // A new module appears next to what it imports; existing buildings don't move.
    mkdirSync(join(repoPath, 'src', 'usuarios'));
    writeFileSync(join(repoPath, 'src', 'usuarios', 'index.ts'), "import { r } from '../reportes';\nexport const u = r;\n");
    await orch.refreshCity();
    const after = orch.snapshot().buildings;
    for (const b of after.filter((x) => x.module !== 'usuarios')) expect(b.position).toEqual(before[b.module]);
    expect(after.find((b) => b.module === 'usuarios')).toBeTruthy();
    orch.close();
  });
});

describe('Orchestrator (Fase 4) · game', () => {
  it('a finished flow: +1 floor, "+120 XP" and Primer piso unlocked with its statue equipped', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'flow.save', yaml: TWO_STEPS });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'implementar-y-revisar', supervised: false });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();

    const finished = events.find((e) => e.t === 'workflow.finished') as Extract<HubEvent, { t: 'workflow.finished' }>;
    expect(orch.snapshot().buildings.find((b) => b.module === 'reportes')!.floorsEarned).toBe(1);
    expect(rewards(events)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ amount: 120, label: 'Flujo terminado', module: 'reportes' }),
        expect.objectContaining({ amount: 0, achievement: { id: 'first_floor', name: 'Primer piso', cosmetic: 'statue' } }),
      ]),
    );
    const game = orch.snapshot().game!;
    expect(game.achievements.find((a) => a.id === 'first_floor')!.unlockedAt).toBeTruthy();
    expect(game.cosmetics.find((c) => c.id === 'statue')).toMatchObject({ unlocked: true, equipped: true });
    // Gemini implemented, Claude reviewed with the handoff: +60 handoff, +30 cross review, +120 flow.
    expect(game.player.xp).toBe(210);
    expect(game.recent.map((r) => r.kind)).toEqual(expect.arrayContaining(['flow_done', 'cross_review', 'handoff_ok']));

    // The same flow finishing again (e.g. a late event) never pays twice.
    await (orch as any).onFlowDone(finished.id, t.id, 'reportes');
    expect(xp(orch)).toBe(210);
    expect(orch.snapshot().buildings.find((b) => b.module === 'reportes')!.floorsEarned).toBe(1);

    // Cosmetics: unequip the statue; a locked one can't be equipped.
    await orch.handle({ c: 'cosmetic.equip', id: 'statue', equipped: false });
    expect(orch.snapshot().game!.cosmetics.find((c) => c.id === 'statue')!.equipped).toBe(false);
    await orch.handle({ c: 'cosmetic.equip', id: 'crown', equipped: true });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { code: 'game.cosmeticLocked', params: { achievementId: 'skyscraper' } } });
    orch.close();
  });

  it('spending tokens never gives XP: a plain run earns nothing, however much it uses', async () => {
    const { orch } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'run.start', taskId: t.id });
    await orch.idle();
    expect(orch.snapshot().runs.find((r) => r.taskId === t.id)!.tokens).toBeGreaterThan(10_000);
    expect(xp(orch)).toBe(0);
    orch.close();
  });

  it('a task done under its estimate pays +40 once; over the estimate pays nothing', async () => {
    const { orch, events } = await setup();
    const under = orch.createTask('Exportar reportes a CSV');
    (orch as any).repo.updateTask(under.id, { estimatedTokens: 500_000 });
    await orch.handle({ c: 'run.start', taskId: under.id });
    await orch.idle();
    await orch.handle({ c: 'task.update', taskId: under.id, status: 'done' });
    await orch.handle({ c: 'task.update', taskId: under.id, status: 'done' });
    expect(rewards(events).filter((r) => r.label === 'Tarea bajo presupuesto')).toHaveLength(1);
    expect(xp(orch)).toBe(40);

    const over = orch.createTask('Exportar pagos a CSV');
    (orch as any).repo.updateTask(over.id, { estimatedTokens: 1_000 });
    await orch.handle({ c: 'run.start', taskId: over.id });
    await orch.idle();
    await orch.handle({ c: 'task.update', taskId: over.id, status: 'done' });
    expect(xp(orch)).toBe(40);
    orch.close();
  });

  it('weekly goals: claim only when met, once, for the XP the goal defines', async () => {
    const { orch, events } = await setup();
    const goal = () => orch.snapshot().game!.goals.find((g) => g.id === 'three_relays')!;
    await orch.handle({ c: 'game.claim', goalId: 'three_relays', week: goal().week });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { code: 'game.goalNotDone' } });
    for (const ref of ['h1', 'h2', 'h3']) orch.game.record('relay', ref);
    expect(goal()).toMatchObject({ progress: 3, done: true });
    expect(xp(orch)).toBe(0); // relays themselves pay nothing
    await orch.handle({ c: 'game.claim', goalId: 'three_relays', week: goal().week });
    expect(xp(orch)).toBe(200);
    expect(goal().claimedAt).toBeTruthy();
    await orch.handle({ c: 'game.claim', goalId: 'three_relays', week: goal().week });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { code: 'game.goalAlreadyClaimed' } });
    expect(xp(orch)).toBe(200);
    orch.close();
  });
});

describe('Orchestrator (Fase 4) · Arquitecto', () => {
  it('5 saved flows unlock Arquitecto and list the exclusive template while it is equipped', async () => {
    const { orch } = await setup();
    const has = () => orch.snapshot().flows!.some((f) => f.slug === 'obra-maestra');
    expect(has()).toBe(false);
    for (let i = 1; i <= 5; i++) await orch.handle({ c: 'flow.save', yaml: TWO_STEPS.replace('Implementar y revisar', `Flujo ${i}`) });
    expect(orch.snapshot().game!.achievements.find((a) => a.id === 'architect')!.unlockedAt).toBeTruthy();
    expect(has()).toBe(true);
    await orch.handle({ c: 'cosmetic.equip', id: 'exclusive_template', equipped: false });
    expect(has()).toBe(false);
    orch.close();
  });
});

describe('Orchestrator (Fase 4) · Arena', () => {
  const arenaOf = (orch: Orchestrator, taskId: string) => orch.snapshot().arenas!.find((a) => a.taskId === taskId)!;

  it('runs 2 models side by side in their own worktrees; the winner becomes the task worktree', async () => {
    const { orch, events, repoPath } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'arena.start', taskId: t.id, models: ['gemini-4-neon', 'claude-sonnet-5-5'] });
    await until(() => arenaOf(orch, t.id)?.status === 'choosing');
    await orch.idle();

    const arena = arenaOf(orch, t.id);
    expect(arena.entries.map((e) => [e.model.model, e.status, e.files, e.additions])).toEqual([
      ['gemini-4-neon', 'done', 1, 1],
      ['claude-sonnet-5-5', 'done', 1, 1],
    ]);
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', `${t.id}--1`, FILE), 'utf8')).toMatch(/gemini-4-neon/);
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', `${t.id}--2`, FILE), 'utf8')).toMatch(/claude-sonnet-5-5/);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('review');

    // A normal run or merge waits for the pick.
    await orch.handle({ c: 'run.start', taskId: t.id });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: expect.stringMatching(/open Arena/), code: expect.stringMatching(/arenaOpen/) } });

    await orch.handle({ c: 'arena.diff', arenaId: arena.id, runId: arena.entries[1]!.runId });
    const d = events.findLast((e) => e.t === 'arena.diff') as Extract<HubEvent, { t: 'arena.diff' }>;
    expect(d.diff.files[0]!.patch).toMatch(/claude-sonnet-5-5/);

    await orch.handle({ c: 'arena.pick', arenaId: arena.id, runId: arena.entries[1]!.runId });
    expect(arenaOf(orch, t.id)).toMatchObject({ status: 'done', winnerRunId: arena.entries[1]!.runId });
    expect(existsSync(join(repoPath, '.hub', 'worktrees', `${t.id}--1`))).toBe(false);
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', t.id, FILE), 'utf8').replaceAll('\r\n', '\n')).toMatch(/claude-sonnet-5-5/);
    await orch.handle({ c: 'task.merge', taskId: t.id });
    expect(readFileSync(join(repoPath, FILE), 'utf8')).toMatch(/claude-sonnet-5-5/);
    orch.close();
  });

  it('an Arena step inside a flow starts from the previous step and the flow continues after the pick', async () => {
    const { orch, repoPath } = await setup();
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Con arena
steps:
  - role: implementer
    model: gemini-4-hydrogen
  - role: arena
    model: gemini-4-neon
    models: [gemini-4-neon, claude-haiku-5-5]
  - role: tester
    model: gemini-4-hydrogen
`,
    });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'con-arena', supervised: false });
    await until(() => arenaOf(orch, t.id)?.status === 'choosing');
    await orch.idle();
    const arena = arenaOf(orch, t.id);
    expect(arena.workflow).toMatchObject({ name: 'Con arena', step: 2, total: 3 });
    // Both contenders built on top of step 1, and their diffs only show their own work.
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', `${t.id}--2`, FILE), 'utf8').replaceAll('\r\n', '\n')).toBe('// gemini-4-hydrogen\n// claude-haiku-5-5\n');
    expect(arena.entries.map((e) => [e.files, e.additions])).toEqual([[1, 1], [1, 1]]);
    expect(wf(orch, t.id).status).toBe('running');

    await orch.handle({ c: 'arena.pick', arenaId: arena.id, runId: arena.entries[0]!.runId });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', t.id, FILE), 'utf8').replaceAll('\r\n', '\n')).toBe('// gemini-4-hydrogen\n// gemini-4-neon\n// gemini-4-hydrogen\n');
    orch.close();
  });

  it('cancel stops the contenders and throws their worktrees away', async () => {
    const { orch, repoPath } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG), claude: fakeAdapter('claude', CLAUDE, HANG) });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'arena.start', taskId: t.id, models: ['gemini-4-neon', 'claude-sonnet-5-5'] });
    await until(() => orch.snapshot().runs.filter((r) => r.taskId === t.id && r.status === 'running').length === 2);
    await orch.handle({ c: 'arena.cancel', arenaId: arenaOf(orch, t.id).id });
    await orch.idle();
    expect(arenaOf(orch, t.id).status).toBe('cancelled');
    expect(existsSync(join(repoPath, '.hub', 'worktrees', `${t.id}--1`))).toBe(false);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).toBe('todo');
    orch.close();
  });
});

describe('Quota windows', () => {
  it('a window past its reset time reads as zero instead of keeping the old value', async () => {
    const { orch, db } = await setup();
    const past = new Date(Date.now() - 60_000).toISOString();
    const future = new Date(Date.now() + 3_600_000).toISOString();
    db.prepare("INSERT OR REPLACE INTO quota_windows (provider, model, window, used_pct, resets_at, source, updated_at) VALUES ('claude', '*', '5h', 100, ?, 'cli', ?)").run(past, past);
    db.prepare("INSERT OR REPLACE INTO quota_windows (provider, model, window, used_pct, resets_at, source, updated_at) VALUES ('claude', '*', '7d', 94, ?, 'cli', ?)").run(future, past);
    const q = orch.snapshot().quotas.filter((x) => x.provider === 'claude');
    expect(q.find((x) => x.window === '5h')).toMatchObject({ usedPct: 0, source: 'estimated' });
    expect(q.find((x) => x.window === '7d')).toMatchObject({ usedPct: 94, source: 'cli' });
    orch.close();
  });
});

describe('OpenCode models (ADR-0014)', () => {
  it('are offered only once chosen in Ajustes', async () => {
    const opencode: ProviderAdapter = {
      id: 'opencode',
      provider: 'opencode',
      isInstalled: async () => true,
      isAuthenticated: async () => true,
      listModels: async () => [
        { id: 'minimax-coding-plan/MiniMax-M3', label: 'MiniMax M3 · MiniMax', provider: 'opencode' },
        { id: 'opencode/deepseek-v4.1-flash-free', label: 'Deepseek V4.1 Flash (free) · OpenCode Zen', provider: 'opencode' },
      ],
      run: async function* () {},
      cancel: async () => {},
    };
    const db = openDb(':memory:');
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: gitRepo(),
      db,
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      adapters: [fakeAdapter('claude', CLAUDE, QUICK), opencode],
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();
    const ids = () => orch.snapshot().models.map((m) => m.model);
    expect(ids().some((m) => m.includes('/'))).toBe(false);
    expect(orch.snapshot().opencodeCatalog).toHaveLength(2);

    await orch.handle({ c: 'settings.update', patch: { opencodeModels: ['minimax-coding-plan/MiniMax-M3'] } });
    expect(ids()).toContain('minimax-coding-plan/MiniMax-M3');
    expect(ids()).not.toContain('opencode/deepseek-v4.1-flash-free');
    const last = events.findLast((e) => e.t === 'settings.updated') as Extract<HubEvent, { t: 'settings.updated' }>;
    expect(last.models?.map((m) => m.model)).toContain('minimax-coding-plan/MiniMax-M3');
    orch.close();
  });
});

describe('Worktrees overview (ADR-0016)', () => {
  it('lists each worktree with its task, changes and orphans', async () => {
    const { orch, events, repoPath } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'run.start', taskId: t.id });
    await until(() => orch.snapshot().tasks.find((x) => x.id === t.id)!.status === 'review');
    await orch.idle();
    // A worktree whose task is gone.
    execFileSync('git', ['worktree', 'add', join(repoPath, '.hub', 'worktrees', 'task_gone'), '-b', 'hub/task_gone'], { cwd: repoPath, stdio: 'ignore' });

    await orch.handle({ c: 'worktrees.list' });
    const list = (events.findLast((e) => e.t === 'worktrees.listed') as Extract<HubEvent, { t: 'worktrees.listed' }>).worktrees;
    const mine = list.find((w) => w.key === t.id)!;
    expect(mine).toMatchObject({ kind: 'task', taskTitle: 'Exportar reportes a CSV', taskStatus: 'review', branch: `hub/${t.id}`, dirty: true, untracked: 1 });
    expect(mine.model?.model).toBe('gemini-4-neon');
    expect(mine.sizeKb).toBeGreaterThan(0);
    expect(list.find((w) => w.key === 'task_gone')).toMatchObject({ kind: 'orphan', files: 0, dirty: false });
    orch.close();
  });
});

describe('Adding a step from the canvas (live)', () => {
  it('a finished flow runs the new step on the same work; a running one queues it', async () => {
    const { orch, events, repoPath } = await setup();
    await orch.handle({ c: 'flow.save', yaml: 'name: Uno\nsteps:\n  - role: implementer\n    model: gemini-4-hydrogen\n' });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'uno' });
    await until(() => wf(orch, t.id)?.status === 'done');
    await orch.idle();
    const id = wf(orch, t.id).id!;

    await orch.handle({ c: 'workflow.addStep', workflowRunId: id, step: { role: 'tester', model: 'gemini-4-neon' } });
    await until(() => wf(orch, t.id)?.status === 'done' && wf(orch, t.id).steps.length === 2 && wf(orch, t.id).steps[1]!.state === 'done');
    await orch.idle();
    expect(wf(orch, t.id).steps.map((s) => s.role)).toEqual(['implementer', 'tester']);
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', t.id, FILE), 'utf8').replaceAll('\r\n', '\n')).toBe('// gemini-4-hydrogen\n// gemini-4-neon\n');
    // The saved flow is unchanged: the step belongs to this run only.
    expect(readFileSync(join(repoPath, '.hub', 'flujos', 'uno.yaml'), 'utf8')).not.toMatch(/tester/);

    await orch.handle({ c: 'workflow.addStep', workflowRunId: id, step: { role: 'nope', model: 'x' } });
    expect(events.at(-1)).toMatchObject({
      t: 'error',
      msg: { message: expect.stringMatching(/^Invalid step: unknown role; use one of: planner/), code: 'flow.invalidStep', params: { issueCode: 'flow.issue.unknownRole', roles: expect.stringMatching(/^planner, /) } },
    });
    orch.close();
  });
});

describe('Waiting for quota and the automatic budget (ADR-0017)', () => {
  const soon = () => new Date(Date.now() + 3_600_000).toISOString();
  const quota = (orch: Orchestrator, provider: 'claude' | 'gemini', window: '5h' | '7d', usedPct: number) =>
    (orch as any).repo.upsertQuota({ provider, model: '*', window, usedPct, resetsAt: soon(), source: 'cli' });

  it('an automatic flow over its budget waits for quota and resumes by itself; a manual one runs', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'flow.save', yaml: 'name: Uno\nsteps:\n  - role: implementer\n    model: gemini-4-hydrogen\n' });
    orch.routing.updateSettings({ autoBudgetPct: { gemini: 50 } });
    quota(orch, 'gemini', '7d', 60);

    const auto = orch.createTask('Exportar reportes a CSV');
    await orch.workflows.apply(auto.id, 'uno', { auto: true });
    expect(wf(orch, auto.id)).toMatchObject({
      status: 'paused',
      note: expect.stringMatching(/^Waiting for quota: Gemini 4 Hydrogen .+; resumes on its own (at|tomorrow at|in \d+ days at) \d\d:\d\d\.$/),
      noteMsg: { code: 'flow.waitingQuota', params: { model: 'Gemini 4 Hydrogen', time: expect.stringMatching(/^\d\d:\d\d$/) } },
    });

    const manual = orch.createTask('Crear el módulo de facturas');
    await orch.workflows.apply(manual.id, 'uno');
    await until(() => wf(orch, manual.id)?.status === 'done');

    // Keep the 7d budget above the 50 % cap (replayed fixture carries a historical resetsAt).
    quota(orch, 'gemini', '7d', 60);
    // Nothing changes while the budget is still spent.
    await orch.startWaiting();
    expect(wf(orch, auto.id).status).toBe('paused');
    quota(orch, 'gemini', '7d', 40);
    await orch.startWaiting();
    await until(() => wf(orch, auto.id)?.status === 'done');
    await orch.idle();
    orch.close();
  });

  it('a queued task starts on its own model once that provider has quota', async () => {
    const { orch, events } = await setup();
    const t = orch.createTask('Exportar reportes a CSV', undefined, 'claude-sonnet-5-5');
    quota(orch, 'claude', '5h', 100);
    await orch.handle({ c: 'run.queue', taskId: t.id, queued: true });
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)).toMatchObject({ status: 'todo', queuedAt: expect.any(String) });

    quota(orch, 'claude', '5h', 20);
    await orch.startWaiting();
    await until(() => orch.snapshot().tasks.find((x) => x.id === t.id)!.status === 'review');
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.queuedAt).toBeUndefined();
    expect(events.some((e) => e.t === 'notice' && e.msg?.code === 'task.quotaBack')).toBe(true);
    await orch.idle();
    orch.close();
  });
});

describe('Removing a pending step from the canvas (live)', () => {
  it('drops steps that have not started, never one that has', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'flow.save', yaml: 'name: Uno\nsteps:\n  - role: implementer\n    model: gemini-4-hydrogen\n' });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.workflows.apply(t.id, 'uno');
    await orch.workflows.pause(t.id);
    const id = wf(orch, t.id).id!;
    await orch.handle({ c: 'workflow.addStep', workflowRunId: id, step: { role: 'tester', model: 'gemini-4-neon' } });
    await orch.handle({ c: 'workflow.addStep', workflowRunId: id, step: { role: 'docs', model: 'gemini-4-neon' } });
    await orch.handle({ c: 'workflow.removeStep', workflowRunId: id, index: 1 });
    expect(wf(orch, t.id).steps.map((s) => s.role)).toEqual(['implementer', 'docs']);
    await orch.handle({ c: 'workflow.removeStep', workflowRunId: id, index: 0 });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { code: 'flow.onlyPendingSteps' } });
    await orch.idle();
    orch.close();
  });
});

describe('Similar previous work (Plan 2, Fase 5.3)', () => {
  it('finds a finished look-alike task and starts from its handoff', async () => {
    const base = fakeAdapter('gemini', GEMINI, QUICK);
    const prompts: string[] = [];
    const { orch, events } = await setup({ gemini: { ...base, run: (i) => (prompts.push(i.prompt), base.run(i)) } });
    const a = orch.createTask('Exportar reportes de ventas a CSV');
    await orch.handle({ c: 'run.start', taskId: a.id });
    await until(() => orch.snapshot().tasks.find((x) => x.id === a.id)!.status === 'review');
    await orch.idle();
    await orch.store.writeHandoff({ taskId: a.id, goal: 'Exportar a CSV', done: ['src/reportes/csv.ts con aCsv()'], pending: [], files: ['src/reportes/csv.ts'], decisions: ['Separador ;'] });
    orch.createTask('Cambiar la paleta de colores');

    const b = orch.createTask('Exportar reportes de compras a CSV');
    await orch.handle({ c: 'task.similar', taskId: b.id });
    const found = (events.findLast((e) => e.t === 'task.similar') as Extract<HubEvent, { t: 'task.similar' }>).matches;
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ taskId: a.id, status: 'review', why: 'palabras', summary: 'src/reportes/csv.ts con aCsv()', handoffId: expect.any(String) });

    await orch.handle({ c: 'run.start', taskId: b.id, reuseFrom: a.id });
    await until(() => prompts.length === 2);
    expect(prompts[1]).toMatch(/^Exportar reportes de compras a CSV\n\n## Similar previous work\nThe task "Exportar reportes de ventas a CSV"/);
    expect(prompts[1]).toMatch(/Separador ;/);
    await orch.idle();
    orch.close();
  });
});
