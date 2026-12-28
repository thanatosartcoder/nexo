import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RUN_CANCELLED } from '@hub/adapters';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { AdapterEvent, FixRef, HubEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { errorKey } from './fix-key';
import { ensureTaskWorktree, taskWorktreePath } from './git';
import { Orchestrator } from './orchestrator';
import type { CoreRepo } from './repo';
import type { GhProbe } from './pr-panel';
import { DEFAULT_AUTOMATION } from './routing';
import { gitRepo } from './test-helpers';

const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];
const FILE = 'src/reportes/csv.ts';
const MARKER = 'pr-branch-marker.txt';
const ident = ['-c', 'user.email=t@t', '-c', 'user.name=t'];

type Step = 'ok' | 'fail' | 'hang';

/** An adapter that records every prompt and plays a script of outcomes ('ok' once the script runs out). */
function scriptedAdapter(script: Step[] = [], onRun?: (req: RunInput) => void) {
  const prompts: string[] = [];
  const cancels = new Map<string, () => void>();
  const cancelled = new Set<string>();
  const adapter: ProviderAdapter = {
    id: 'claude-code',
    provider: 'claude',
    isInstalled: async () => true,
    isAuthenticated: async () => true,
    listModels: async () => MODELS,
    cancel: async (runId) => {
      cancelled.add(runId);
      cancels.get(runId)?.();
    },
    run(req: RunInput): AsyncIterable<AdapterEvent> {
      prompts.push(req.prompt);
      onRun?.(req);
      const step = script.shift() ?? 'ok';
      return (async function* () {
        await new Promise((r) => setTimeout(r, 5));
        if (step === 'hang') {
          // Runs until the hub cancels it.
          if (!cancelled.has(req.runId)) await new Promise<void>((r) => cancels.set(req.runId, r));
          yield { type: 'error', message: RUN_CANCELLED, retryable: false } as AdapterEvent;
          return;
        }
        if (step === 'fail') {
          yield { type: 'text', chunk: 'OUTPUT_BEFORE_THE_CRASH\n' } as AdapterEvent;
          yield { type: 'error', message: 'SEGFAULT_IN_PARSER', retryable: false } as AdapterEvent;
          return;
        }
        yield { type: 'text', chunk: 'done\n' } as AdapterEvent;
        yield { type: 'done', ok: true, summary: 'ok' } as AdapterEvent;
      })();
    },
  };
  return { adapter, prompts };
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
});

async function setup(opts: { adapter: ProviderAdapter; ghProbe?: GhProbe; repoPath?: string }) {
  const repoPath = opts.repoPath ?? gitRepo();
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [opts.adapter],
    ...(opts.ghProbe ? { ghProbe: opts.ghProbe } : {}),
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  cleanups.push(() => {
    orch.close();
    rmSync(repoPath, { recursive: true, force: true });
  });
  return { orch, events, repoPath };
}

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const results = (events: HubEvent[]) => events.filter((e): e is Extract<HubEvent, { t: 'automation.result' }> => e.t === 'automation.result');
/** The orchestrator's repo, private in production code. */
const repoOf = (o: Orchestrator) => (o as unknown as { repo: CoreRepo }).repo;
const statusOf = (orch: Orchestrator, id: string) => orch.snapshot().tasks.find((t) => t.id === id)?.status;

describe('errorKey', () => {
  it('builds stable keys from what is known', () => {
    expect(errorKey({ kind: 'ci', pr: 7 }, { headSha: 'abc' })).toBe('ci:7:abc');
    expect(errorKey({ kind: 'ci', pr: 7, runId: '99' })).toBe('ci:7:99');
    expect(errorKey({ kind: 'ci', pr: 7, runId: '99' }, { headSha: 'abc' })).toBe('ci:7:abc');
    expect(errorKey({ kind: 'taskFailed', taskId: 't1' }, { runId: 'run_1' })).toBe('task:t1:run_1');
    expect(errorKey({ kind: 'testsFailed', taskId: 't1' }, { runId: 'run_2' })).toBe('tests:t1:run_2');
    expect(errorKey({ kind: 'conflict', pr: 7 }, { headSha: 'abc' })).toBe('conflict:pr:7:abc');
    expect(errorKey({ kind: 'conflict', taskId: 't1' }, { runId: 'ignored' })).toBe('conflict:task:t1');
    expect(errorKey({ kind: 'taskFailed', taskId: 't1' })).toBe('task:t1:?');
  });
});

describe('automation_jobs', () => {
  it('keeps auto sticky: a manual re-send of the same key never erases an automatic launch', async () => {
    const { orch } = await setup({ adapter: scriptedAdapter().adapter });
    const repo = repoOf(orch);
    const t = orch.createTask('Uno');
    const u = orch.createTask('Dos');
    repo.insertAutomationJob({ errorKey: 'k1', taskId: t.id, kind: 'taskFailed', auto: true });
    repo.insertAutomationJob({ errorKey: 'k1', taskId: u.id, kind: 'testsFailed', auto: false });
    // Task and kind come from the new launch; auto stays.
    expect(repo.automationJob('k1')).toMatchObject({ taskId: u.id, kind: 'testsFailed', auto: true });
    // A manual job turns automatic when the automation re-sends it.
    repo.insertAutomationJob({ errorKey: 'k2', taskId: t.id, kind: 'taskFailed', auto: false });
    expect(repo.automationJob('k2')).toMatchObject({ auto: false });
    repo.insertAutomationJob({ errorKey: 'k2', taskId: t.id, kind: 'taskFailed', auto: true });
    expect(repo.automationJob('k2')).toMatchObject({ auto: true });
  });
});

describe('settings · automation and lumiChatter', () => {
  it('fills the spec defaults and deep-merges automation and automation.kinds', async () => {
    const { orch } = await setup({ adapter: scriptedAdapter().adapter });
    expect(orch.routing.settings().automation).toEqual(DEFAULT_AUTOMATION);
    expect(DEFAULT_AUTOMATION).toEqual({
      enabled: false,
      kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true },
      dailyCap: 3,
      scope: 'mine',
    });
    expect(orch.routing.settings().lumiChatter).toBe('normal');

    orch.routing.updateSettings({ automation: { enabled: true } });
    orch.routing.updateSettings({ automation: { kinds: { ci: false } } });
    orch.routing.updateSettings({ automation: { dailyCap: 5, kinds: { conflicts: false } } });
    orch.routing.updateSettings({ lumiChatter: 'quiet', warnBeforeSwitch: false });
    expect(orch.routing.settings().automation).toEqual({
      enabled: true,
      kinds: { ci: false, taskFailed: true, testsFailed: true, conflicts: false },
      dailyCap: 5,
      scope: 'mine',
    });
    expect(orch.routing.settings().lumiChatter).toBe('quiet');
    // The whole object, as the desktop sends it, replaces every field.
    orch.routing.updateSettings({ automation: { ...DEFAULT_AUTOMATION, scope: 'all', dailyCap: 99 } });
    expect(orch.routing.settings().automation).toEqual({ ...DEFAULT_AUTOMATION, scope: 'all', dailyCap: 20 });
  });
});

describe('automation.fix · task failures', () => {
  it('taskFailed retries the same task with the error and the output tail, and de-duplicates', async () => {
    const { adapter, prompts } = scriptedAdapter(['fail', 'ok']);
    const { orch, events } = await setup({ adapter });
    const t = orch.createTask('Exportar CSV');
    await orch.startRun(t.id, { model: 'claude-haiku-5-5' });
    await orch.idle();
    expect(statusOf(orch, t.id)).toBe('todo');
    const failed = repoOf(orch).lastRun(t.id)!;
    expect(failed.status).toBe('failed');

    const fix: FixRef = { kind: 'taskFailed', taskId: t.id };
    const [first, second] = await Promise.all([orch.runFix(fix, { auto: false }), orch.runFix(fix, { auto: true })]);
    expect(first).toMatchObject({ ok: true, taskId: t.id, message: { code: 'automation.started' } });
    // The concurrent call answers while the first is still launching.
    expect(second).toMatchObject({ ok: false, reason: 'duplicate', taskId: t.id, message: { code: 'automation.fixPending' } });
    await orch.idle();

    const prompt = prompts.at(-1)!;
    expect(prompt).toContain('The previous run of the task "Exportar CSV" failed');
    expect(prompt).toContain('SEGFAULT_IN_PARSER');
    expect(prompt).toContain('OUTPUT_BEFORE_THE_CRASH');
    expect(statusOf(orch, t.id)).toBe('review');

    const jobs = repoOf(orch).automationJobsForTask(t.id);
    expect(jobs).toEqual([expect.objectContaining({ errorKey: `task:${t.id}:${failed.id}`, kind: 'taskFailed', auto: false })]);
    // The fix waits in review for approval: another click on the same error is a duplicate.
    const again = await orch.runFix(fix, { auto: false });
    expect(again).toMatchObject({ ok: false, reason: 'duplicate', taskId: t.id, message: { code: 'automation.duplicate' } });
    expect(prompts).toHaveLength(2);

    const res = results(events);
    // One result per call; the duplicate can answer before the launch does.
    expect(res).toHaveLength(3);
    expect(res.filter((r) => r.ok)).toEqual([expect.objectContaining({ fix, taskId: t.id })]);
    expect(res.filter((r) => r.reason === 'duplicate')).toHaveLength(2);
    expect(res.find((r) => r.auto)).toMatchObject({ ok: false, reason: 'duplicate' });
  });

  it('a running fix is a duplicate; once cancelled, a new click launches again and replaces the job', async () => {
    const { adapter, prompts } = scriptedAdapter(['fail', 'hang', 'ok']);
    const { orch, events } = await setup({ adapter });
    const t = orch.createTask('Exportar CSV');
    await orch.startRun(t.id, { model: 'claude-haiku-5-5' });
    await orch.idle();
    const failed = repoOf(orch).lastRun(t.id)!;
    const fix: FixRef = { kind: 'taskFailed', taskId: t.id };

    const first = await orch.runFix(fix, { auto: false });
    expect(first).toMatchObject({ ok: true });
    await until(() => statusOf(orch, t.id) === 'running');
    // Running: duplicate with the task.
    expect(await orch.runFix(fix, { auto: false })).toMatchObject({ ok: false, reason: 'duplicate', taskId: t.id, message: { code: 'automation.duplicate' } });

    await orch.handle({ c: 'run.cancel', runId: first.runId! });
    await orch.idle();
    expect(statusOf(orch, t.id)).toBe('todo');
    expect(repoOf(orch).lastRun(t.id)!.status).toBe('cancelled');

    // Cancelled: the same failure can be sent again; the job row is replaced (`auto` only ever turns on).
    const retry = await orch.runFix(fix, { auto: true });
    expect(retry).toMatchObject({ ok: true, taskId: t.id, message: { code: 'automation.started' } });
    await orch.idle();
    expect(prompts).toHaveLength(3);
    expect(prompts.at(-1)).toContain('SEGFAULT_IN_PARSER');
    expect(repoOf(orch).automationJobsForTask(t.id)).toEqual([
      expect.objectContaining({ errorKey: `task:${t.id}:${failed.id}`, kind: 'taskFailed', auto: true }),
    ]);
    expect(statusOf(orch, t.id)).toBe('review');
    expect(results(events).filter((r) => r.ok)).toHaveLength(2);
  });

  it('a task whose flow paused after its retries answers task.flowPaused cleanly', async () => {
    // Step 2 fails twice; its onFail goes back to step 1 once, then the flow pauses.
    const { adapter } = scriptedAdapter(['ok', 'fail', 'ok', 'fail']);
    const { orch, events } = await setup({ adapter });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Reintento corto
steps:
  - role: implementer
    model: claude-haiku-5-5
  - role: reviewer
    model: claude-haiku-5-5
    onFail:
      goto: implementer
      max: 1
`,
    });
    const t = orch.createTask('Tarea con flujo');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'reintento-corto', supervised: false });
    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === t.id)?.status === 'paused');
    await orch.idle();
    expect(repoOf(orch).lastRun(t.id)!.status).toBe('failed');

    const r = await orch.runFix({ kind: 'taskFailed', taskId: t.id }, { auto: false });
    expect(r).toMatchObject({ ok: false, reason: 'error', message: { code: 'task.flowPaused' } });
    expect(results(events).at(-1)).toMatchObject({ ok: false, reason: 'error', message: { code: 'task.flowPaused' } });
    expect(repoOf(orch).automationJobsForTask(t.id)).toEqual([]);
  });

  it('a task whose last run did not fail has nothing to fix', async () => {
    const { orch, events } = await setup({ adapter: scriptedAdapter().adapter });
    const t = orch.createTask('Tarea sana');
    const r = await orch.runFix({ kind: 'taskFailed', taskId: t.id }, { auto: false });
    expect(r).toMatchObject({ ok: false, reason: 'error', message: { code: 'automation.noFailure' } });
    expect(results(events)).toHaveLength(1);
  });

  it('tests.failed carries taskId and runId, and testsFailed sends the test command and tail to the agent', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const { orch, events } = await setup({ adapter });
    const testCommand = `node -e "console.error('RED_TEST_MARKER'); process.exit(1)"`;
    orch.routing.updateSettings({ testCommand });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Solo tester
steps:
  - role: tester
    model: claude-haiku-5-5
`,
    });
    const t = orch.createTask('Probar exportador');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'solo-tester' });
    await until(() => !!orch.snapshot().workflows?.find((w) => w.taskId === t.id && w.status !== 'running'));
    await orch.idle();

    const notice = events.find((e) => e.t === 'notice' && e.msg.code === 'tests.failed') as Extract<HubEvent, { t: 'notice' }>;
    const testedRun = repoOf(orch).lastRun(t.id)!;
    expect(notice).toMatchObject({ taskId: t.id, runId: testedRun.id });

    const r = await orch.runFix({ kind: 'testsFailed', taskId: notice.taskId! }, { auto: false });
    expect(r).toMatchObject({ ok: true, taskId: t.id });
    await orch.idle();
    const prompt = prompts.at(-1)!;
    expect(prompt).toContain('The project tests are failing');
    expect(prompt).toContain(testCommand);
    expect(prompt).toContain('RED_TEST_MARKER');
    expect(repoOf(orch).automationJobsForTask(t.id)).toEqual([expect.objectContaining({ errorKey: `tests:${t.id}:${testedRun.id}`, kind: 'testsFailed' })]);
  });
});

describe('automation.fix · task conflicts (autoMerge: false)', () => {
  it('resolves the conflict and stops in review without merging', async () => {
    const { adapter } = scriptedAdapter(['ok', 'hang'], (req) => {
      const f = join(req.cwd, FILE);
      if (existsSync(f) && readFileSync(f, 'utf8').includes('<<<<<<<')) writeFileSync(f, 'export const csv = "combinado";\n');
    });
    const { orch, events, repoPath } = await setup({ adapter });
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repoPath, stdio: 'ignore' });
    const t = orch.createTask('Cambiar cabecera CSV');
    const wt = await ensureTaskWorktree(repoPath, t.id);
    writeFileSync(join(wt, FILE), 'export const csv = "desde tarea";\n');
    execFileSync('git', ['add', FILE], { cwd: wt });
    execFileSync('git', [...ident, 'commit', '-qm', 'cambio tarea'], { cwd: wt });
    writeFileSync(join(repoPath, FILE), 'export const csv = "desde main";\n');
    g('add', FILE);
    g(...ident, 'commit', '-qm', 'cambio main');

    const r = await orch.runFix({ kind: 'conflict', taskId: t.id }, { auto: false });
    expect(r).toMatchObject({ ok: true, taskId: t.id });
    await until(() => statusOf(orch, t.id) === 'review');
    await orch.idle();

    expect(statusOf(orch, t.id)).toBe('review');
    expect(readFileSync(join(repoPath, FILE), 'utf8')).toContain('desde main');
    expect(existsSync(wt)).toBe(true);
    expect(readFileSync(join(wt, FILE), 'utf8')).toContain('combinado');
    // The resolved reverse merge is committed in the worktree, ready for the person to merge.
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim()).toBe('');
    expect(events.some((e) => e.t === 'notice' && e.msg.code === 'merge.resolvedReview')).toBe(true);
    expect(events.some((e) => e.t === 'notice' && e.msg.code === 'task.merged')).toBe(false);
    expect(repoOf(orch).automationJobsForTask(t.id)).toEqual([expect.objectContaining({ errorKey: `conflict:task:${t.id}` })]);

    // The target branch moves again: the task sits in review (as every task being merged does), yet the new
    // conflict is sent. A task conflict blocks only while its agent works.
    writeFileSync(join(repoPath, FILE), 'export const csv = "desde main otra vez";\n');
    g('add', FILE);
    g(...ident, 'commit', '-qm', 'cambio main 2');
    const second = await orch.runFix({ kind: 'conflict', taskId: t.id }, { auto: true });
    expect(second).toMatchObject({ ok: true, taskId: t.id, message: { code: 'automation.started' } });
    expect(second.runId).toBeDefined();
    await until(() => statusOf(orch, t.id) === 'running');
    // Its agent is still working: duplicate.
    expect(await orch.runFix({ kind: 'conflict', taskId: t.id }, { auto: false })).toMatchObject({ ok: false, reason: 'duplicate', taskId: t.id });
    await orch.handle({ c: 'run.cancel', runId: second.runId! });
    await orch.idle();
  });

  it('task.resolveConflicts with autoMerge:false and nothing conflicting stays in review', async () => {
    const { orch, events, repoPath } = await setup({ adapter: scriptedAdapter().adapter });
    const t = orch.createTask('Sin conflicto');
    const wt = await ensureTaskWorktree(repoPath, t.id);
    writeFileSync(join(wt, 'otro.ts'), 'export {};\n');
    execFileSync('git', ['add', 'otro.ts'], { cwd: wt });
    execFileSync('git', [...ident, 'commit', '-qm', 'otro'], { cwd: wt });
    await orch.handle({ c: 'task.resolveConflicts', taskId: t.id, autoMerge: false });
    expect(statusOf(orch, t.id)).toBe('review');
    expect(existsSync(join(repoPath, 'otro.ts'))).toBe(false);
    expect(events.some((e) => e.t === 'run.started')).toBe(false);
  });
});

describe('automation.fix · pull requests', () => {
  function rawPr(overrides: Record<string, unknown> = {}) {
    return {
      number: 42,
      title: 'Mejorar panel de PRs',
      url: 'https://github.com/acme/nexo/pull/42',
      state: 'OPEN',
      isDraft: false,
      author: { login: 'octocat' },
      headRefName: 'feat/pr-panel',
      baseRefName: 'main',
      headRefOid: 'abc1234',
      additions: 1,
      deletions: 0,
      changedFiles: 1,
      reviewDecision: '',
      mergeable: 'CONFLICTING',
      labels: [],
      reviewRequests: [],
      updatedAt: '2026-12-01T12:00:00Z',
      statusCheckRollup: [
        {
          __typename: 'CheckRun',
          name: 'unit-tests',
          workflowName: 'CI',
          status: 'COMPLETED',
          conclusion: 'FAILURE',
          detailsUrl: 'https://github.com/acme/nexo/actions/runs/555111/job/1',
        },
      ],
      body: '',
      reviews: [],
      comments: [],
      commits: [],
      files: [],
      ...overrides,
    };
  }

  /** A fake gh: answers reads, records every call so tests can check nothing was written on GitHub. */
  function fakeGh() {
    const calls: string[][] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr()), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'run' && args[1] === 'view') return { ok: true, stdout: 'FAIL index.test.ts\nCI_LOG_MARKER', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const wrote = () => calls.some((a) => ['merge', 'comment', 'review', 'create', 'edit'].includes(a[1] ?? '') || a.includes('push'));
    return { probe, calls, wrote };
  }

  /** A repo with a PR branch; with `conflict`, main changes the same file differently. */
  function prRepo(conflict: boolean): string {
    const repo = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    g('checkout', '-q', '-b', 'feat/pr-panel');
    writeFileSync(join(repo, MARKER), 'branch:pr\n');
    g('add', MARKER);
    g(...ident, 'commit', '-qm', 'pr commit');
    g('checkout', '-q', 'main');
    writeFileSync(join(repo, conflict ? MARKER : 'main-only.txt'), 'branch:main\n');
    g('add', '.');
    g(...ident, 'commit', '-qm', 'main commit');
    return repo;
  }

  it('ci reuses the fix-CI path: PR task, CI log in the prompt, review stop, no GitHub writes', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const gh = fakeGh();
    const { orch, events } = await setup({ adapter, ghProbe: gh.probe, repoPath: prRepo(false) });
    const r = await orch.runFix({ kind: 'ci', pr: 42, runId: '555111' }, { auto: true });
    expect(r).toMatchObject({ ok: true, message: { code: 'automation.started' } });
    await orch.idle();
    expect(prompts.at(-1)).toContain('Fix the CI failures of Pull Request #42');
    expect(prompts.at(-1)).toContain('CI_LOG_MARKER');
    expect(statusOf(orch, r.taskId!)).toBe('review');
    expect(repoOf(orch).automationJobsForTask(r.taskId!)).toEqual([expect.objectContaining({ errorKey: 'ci:42:abc1234', kind: 'ci', auto: true })]);
    expect(results(events).at(-1)).toMatchObject({ ok: true, taskId: r.taskId, auto: true });
    // Same head commit while the task is not done: duplicate.
    expect(await orch.runFix({ kind: 'ci', pr: 42 }, { auto: false })).toMatchObject({ ok: false, reason: 'duplicate', taskId: r.taskId });
    expect(gh.wrote()).toBe(false);
  });

  it('PR conflict: merges the base into the PR worktree, an agent resolves the markers, review stop, never pushes', async () => {
    const { adapter, prompts } = scriptedAdapter([], (req) => {
      const f = join(req.cwd, MARKER);
      if (existsSync(f) && readFileSync(f, 'utf8').includes('<<<<<<<')) writeFileSync(f, 'branch:pr+main\n');
    });
    const gh = fakeGh();
    const repo = prRepo(true);
    const { orch, events } = await setup({ adapter, ghProbe: gh.probe, repoPath: repo });
    const r = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    expect(r).toMatchObject({ ok: true, message: { code: 'automation.started' } });
    const taskId = r.taskId!;
    await until(() => statusOf(orch, taskId) === 'review');
    await orch.idle();

    const prompt = prompts.at(-1)!;
    expect(prompt).toContain('Resolve the merge conflicts of Pull Request #42');
    expect(prompt).toContain(`- ${MARKER}`);
    const wt = taskWorktreePath(repo, taskId);
    expect(readFileSync(join(wt, MARKER), 'utf8')).toBe('branch:pr+main\n');
    expect(execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim()).toBe('');
    // The merge commit has main as its second parent; main itself is untouched.
    const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', 'HEAD'], { cwd: wt, encoding: 'utf8' }).trim().split(' ');
    expect(parents).toHaveLength(3);
    expect(readFileSync(join(repo, MARKER), 'utf8')).toBe('branch:main\n');
    expect(repoOf(orch).automationJobsForTask(taskId)).toEqual([expect.objectContaining({ errorKey: 'conflict:pr:42:abc1234' })]);
    expect(events.some((e) => e.t === 'notice' && e.msg.code === 'merge.resolvedReview')).toBe(true);
    expect(gh.wrote()).toBe(false);
  });

  it('PR conflict that merges cleanly: nothing to fix, no run, worktree untouched', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const gh = fakeGh();
    const repo = prRepo(false);
    const { orch, events } = await setup({ adapter, ghProbe: gh.probe, repoPath: repo });
    const r = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    expect(r).toMatchObject({ ok: true, message: { code: 'automation.prMergesClean', params: { number: 42, base: 'main' } } });
    expect(r.runId).toBeUndefined();
    expect(prompts).toHaveLength(0);
    expect(events.some((e) => e.t === 'run.started')).toBe(false);
    const wt = taskWorktreePath(repo, r.taskId!);
    expect(existsSync(join(wt, 'main-only.txt'))).toBe(false);
    expect(existsSync(join(wt, '.git')) && execFileSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8' }).trim()).toBe('');
    expect(repoOf(orch).automationJobsForTask(r.taskId!)).toEqual([]);
    expect(gh.wrote()).toBe(false);
  });
  it('PR conflict: a clean, outdated PR worktree is fast-forwarded to the PR head before the merge', async () => {
    const { adapter, prompts } = scriptedAdapter([], (req) => {
      const f = join(req.cwd, 'main-only.txt');
      if (existsSync(f) && readFileSync(f, 'utf8').includes('<<<<<<<')) writeFileSync(f, 'resolved\n');
    });
    const gh = fakeGh();
    const repo = prRepo(false);
    const { orch } = await setup({ adapter, ghProbe: gh.probe, repoPath: repo });
    // First call creates the PR task: it merges cleanly, so there is nothing to fix.
    const first = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    expect(first).toMatchObject({ ok: true, message: { code: 'automation.prMergesClean' } });
    const wt = taskWorktreePath(repo, first.taskId!);

    // The PR gets a new commit on GitHub that clashes with main; the worktree is still on the old head.
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    g('checkout', '-q', 'feat/pr-panel');
    writeFileSync(join(repo, 'main-only.txt'), 'branch:pr\n');
    g('add', 'main-only.txt');
    g(...ident, 'commit', '-qm', 'pr second commit');
    const newHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
    g('checkout', '-q', 'main');
    expect(existsSync(join(wt, 'main-only.txt'))).toBe(false);

    const r = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    expect(r).toMatchObject({ ok: true, taskId: first.taskId, message: { code: 'automation.started' } });
    await until(() => statusOf(orch, r.taskId!) === 'review');
    await orch.idle();
    expect(prompts.at(-1)).toContain('- main-only.txt');
    // The merge sits on top of the new PR head (rev-list prints the commit, then its parents).
    const parents = execFileSync('git', ['rev-list', '--parents', '-n', '1', 'HEAD'], { cwd: wt, encoding: 'utf8' }).trim().split(' ');
    expect(parents).toHaveLength(3);
    expect(parents[1]).toBe(newHead);
    expect(gh.wrote()).toBe(false);
  });

  it('PR conflict: a PR worktree with local commits is not moved, and the result says so', async () => {
    const { adapter } = scriptedAdapter();
    const gh = fakeGh();
    const repo = prRepo(false);
    const { orch } = await setup({ adapter, ghProbe: gh.probe, repoPath: repo });
    const first = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    const wt = taskWorktreePath(repo, first.taskId!);
    writeFileSync(join(wt, 'local.txt'), 'local\n');
    execFileSync('git', ['add', 'local.txt'], { cwd: wt });
    execFileSync('git', [...ident, 'commit', '-qm', 'local work'], { cwd: wt });
    const localHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wt, encoding: 'utf8' }).trim();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    g('checkout', '-q', 'feat/pr-panel');
    writeFileSync(join(repo, 'remote.txt'), 'remote\n');
    g('add', 'remote.txt');
    g(...ident, 'commit', '-qm', 'pr second commit');
    g('checkout', '-q', 'main');

    const r = await orch.runFix({ kind: 'conflict', pr: 42 }, { auto: false });
    expect(r).toMatchObject({ ok: true, message: { code: 'automation.prMergesCleanLocalHead', params: { number: 42, base: 'main' } } });
    expect(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: wt, encoding: 'utf8' }).trim()).toBe(localHead);
    expect(existsSync(join(wt, 'remote.txt'))).toBe(false);
  });
});
