import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { AdapterEvent, HubEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { ensureTaskWorktree } from './git';
import { Orchestrator } from './orchestrator';
import type { CoreRepo } from './repo';
import type { GhProbe } from './pr-panel';
import { gitRepo } from './test-helpers';

// The automatic mode end to end (Fase 22 §5): real orchestrator, in-memory DB, temporary git repos, fake gh.

const MODELS = [{ id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const }];
const FILE = 'src/reportes/csv.ts';
const MARKER = 'pr-branch-marker.txt';
const ident = ['-c', 'user.email=t@t', '-c', 'user.name=t'];

/** Records prompts and plays a script of outcomes ('ok' once it runs out). */
function scriptedAdapter(script: ('ok' | 'fail')[] = [], onRun?: (req: RunInput) => void) {
  const prompts: string[] = [];
  const adapter: ProviderAdapter = {
    id: 'claude-code',
    provider: 'claude',
    isInstalled: async () => true,
    isAuthenticated: async () => true,
    listModels: async () => MODELS,
    cancel: async () => undefined,
    run(req: RunInput): AsyncIterable<AdapterEvent> {
      prompts.push(req.prompt);
      onRun?.(req);
      const step = script.shift() ?? 'ok';
      return (async function* () {
        await new Promise((r) => setTimeout(r, 5));
        if (step === 'fail') {
          yield { type: 'error', message: 'SEGFAULT_IN_PARSER', retryable: false } as AdapterEvent;
          return;
        }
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

async function setup(opts: { adapter: ProviderAdapter; ghProbe?: GhProbe; repoPath?: string; prPollMs?: number; automation?: boolean }) {
  const repoPath = opts.repoPath ?? gitRepo();
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    prPollMs: opts.prPollMs ?? 0,
    commitPollMs: 0,
    adapters: [opts.adapter],
    ...(opts.ghProbe ? { ghProbe: opts.ghProbe } : {}),
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false, ...(opts.automation !== false ? { automation: { enabled: true, dailyCap: 20 } } : {}) });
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

const of = <T extends HubEvent['t']>(events: HubEvent[], t: T) => events.filter((e): e is Extract<HubEvent, { t: T }> => e.t === t);
const repoOf = (o: Orchestrator) => (o as unknown as { repo: CoreRepo }).repo;
const statusOf = (orch: Orchestrator, id: string) => orch.snapshot().tasks.find((t) => t.id === id)?.status;

describe('automatic mode · task triggers', () => {
  it('a failed run is sent to an agent; when that agent fails too, the loop guard stops it', async () => {
    const { adapter, prompts } = scriptedAdapter(['fail', 'fail']);
    const { orch, events } = await setup({ adapter });
    const t = orch.createTask('Exportar CSV');
    await orch.startRun(t.id, { model: 'claude-haiku-5-5' });
    await orch.idle();

    expect(of(events, 'automation.launched')).toEqual([expect.objectContaining({ fix: { kind: 'taskFailed', taskId: t.id }, taskId: t.id })]);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain('SEGFAULT_IN_PARSER');
    expect(repoOf(orch).automationJobsForTask(t.id)).toEqual([expect.objectContaining({ kind: 'taskFailed', auto: true })]);
    // The fix failed as well: no third agent.
    expect(of(events, 'automation.skipped')).toEqual([expect.objectContaining({ fix: { kind: 'taskFailed', taskId: t.id }, reason: 'loop' })]);
    expect(statusOf(orch, t.id)).toBe('todo');
    expect(orch.automation.day().count).toBe(1);
  });

  it('with the automatic mode off, a failed run sends nothing and emits no automation event', async () => {
    const { adapter, prompts } = scriptedAdapter(['fail']);
    const { orch, events } = await setup({ adapter, automation: false });
    const t = orch.createTask('Exportar CSV');
    await orch.startRun(t.id, { model: 'claude-haiku-5-5' });
    await orch.idle();
    expect(prompts).toHaveLength(1);
    expect(events.some((e) => e.t.startsWith('automation.'))).toBe(false);
  });

  it('tests.failed sends the failing tests to an agent (testsFailed, not taskFailed)', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const { orch, events } = await setup({ adapter });
    orch.routing.updateSettings({ testCommand: `node -e "console.error('RED_TEST_MARKER'); process.exit(1)"` });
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
    await until(() => of(events, 'automation.launched').length > 0);
    await orch.idle();

    expect(events.some((e) => e.t === 'notice' && e.msg.code === 'tests.failed')).toBe(true);
    expect(of(events, 'automation.launched')).toEqual([expect.objectContaining({ fix: { kind: 'testsFailed', taskId: t.id } })]);
    expect(prompts.at(-1)).toContain('RED_TEST_MARKER');
    expect(statusOf(orch, t.id)).toBe('review');
  });

  it('a task merge that conflicts is sent to an agent that stops in review, without merging', async () => {
    const { adapter } = scriptedAdapter([], (req) => {
      const f = join(req.cwd, FILE);
      if (existsSync(f) && readFileSync(f, 'utf8').includes('<<<<<<<')) writeFileSync(f, 'export const csv = "combinado";\n');
    });
    const { orch, events, repoPath } = await setup({ adapter });
    const t = orch.createTask('Cambiar cabecera CSV');
    const wt = await ensureTaskWorktree(repoPath, t.id);
    writeFileSync(join(wt, FILE), 'export const csv = "desde tarea";\n');
    execFileSync('git', ['add', FILE], { cwd: wt });
    execFileSync('git', [...ident, 'commit', '-qm', 'cambio tarea'], { cwd: wt });
    writeFileSync(join(repoPath, FILE), 'export const csv = "desde main";\n');
    execFileSync('git', ['add', FILE], { cwd: repoPath });
    execFileSync('git', [...ident, 'commit', '-qm', 'cambio main'], { cwd: repoPath });

    await orch.handle({ c: 'task.merge', taskId: t.id });
    await until(() => of(events, 'automation.launched').length > 0);
    // The run leaves the active set before its conflict wrap-up ends, so wait for the status, as automation-fix does.
    await until(() => statusOf(orch, t.id) === 'review');
    await orch.idle();

    expect(of(events, 'automation.launched')).toEqual([expect.objectContaining({ fix: { kind: 'conflict', taskId: t.id } })]);
    expect(statusOf(orch, t.id)).toBe('review');
    expect(readFileSync(join(repoPath, FILE), 'utf8')).toContain('desde main');
    expect(events.some((e) => e.t === 'notice' && e.msg.code === 'task.merged')).toBe(false);
  });
});

describe('automatic mode · pull requests', () => {
  function rawPr(over: Record<string, unknown> = {}) {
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
      mergeable: 'MERGEABLE',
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
      ...over,
    };
  }

  const passing = { statusCheckRollup: [{ __typename: 'CheckRun', name: 'unit-tests', status: 'COMPLETED', conclusion: 'SUCCESS' }] };

  /** A fake gh whose PR list can change between polls; records every call. */
  function fakeGh() {
    const calls: string[][] = [];
    let list = [rawPr(passing)];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args[0] === 'pr' && args[1] === 'list') return { ok: true, stdout: JSON.stringify(list), stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return { ok: true, stdout: 'octocat\n', stderr: '' };
      if (args[0] === 'pr' && args[1] === 'view') return { ok: true, stdout: JSON.stringify(rawPr()), stderr: '' };
      if (args[0] === 'api' && args[1]?.includes('/pulls/42/comments')) return { ok: true, stdout: '[]', stderr: '' };
      if (args[0] === 'run' && args[1] === 'view') return { ok: true, stdout: 'FAIL index.test.ts\nCI_LOG_MARKER', stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const wrote = () => calls.some((a) => ['merge', 'comment', 'review', 'create', 'edit'].includes(a[1] ?? '') || a.includes('push'));
    const lists = () => calls.filter((a) => a[0] === 'pr' && a[1] === 'list').length;
    return { probe, calls, wrote, lists, setList: (l: unknown[]) => (list = l as typeof list) };
  }

  function prRepo(): string {
    const repo = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
    g('checkout', '-q', '-b', 'feat/pr-panel');
    writeFileSync(join(repo, MARKER), 'branch:pr\n');
    g('add', MARKER);
    g(...ident, 'commit', '-qm', 'pr commit');
    g('checkout', '-q', 'main');
    return repo;
  }

  it('a check that fails after the baseline poll sends the CI log to an agent; nothing is written on GitHub', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const gh = fakeGh();
    const { orch, events } = await setup({ adapter, ghProbe: gh.probe, repoPath: prRepo() });
    await orch.automation.pollOnce(); // baseline: all green
    expect(of(events, 'automation.launched')).toEqual([]);

    gh.setList([rawPr()]);
    await orch.automation.pollOnce();
    await orch.idle();
    const launched = of(events, 'automation.launched');
    expect(launched).toEqual([expect.objectContaining({ fix: { kind: 'ci', pr: 42, runId: '555111' } })]);
    expect(prompts.at(-1)).toContain('CI_LOG_MARKER');
    expect(statusOf(orch, launched[0]!.taskId)).toBe('review');
    expect(repoOf(orch).automationJobsForTask(launched[0]!.taskId)).toEqual([expect.objectContaining({ kind: 'ci', auto: true })]);
    // The poll does not send pr.listed, which would switch the desktop's PR filter.
    expect(events.some((e) => e.t === 'pr.listed')).toBe(false);
    expect(gh.wrote()).toBe(false);

    // A person pushes a new head that fails too, while the automatic fix waits in review. PR kinds are not
    // loop-guarded, and the key follows the poll's (newer) head, not the cached PR detail's old one.
    gh.setList([rawPr({ headRefOid: 'def5678' })]);
    await orch.automation.pollOnce();
    await orch.idle();
    expect(of(events, 'automation.launched')).toHaveLength(2);
    expect(repoOf(orch).automationJobsForTask(launched[0]!.taskId).map((j) => j.errorKey).sort()).toEqual(['ci:42:abc1234', 'ci:42:def5678']);
    expect(of(events, 'automation.skipped')).toEqual([]);
    // The same head on a later poll is no new failure (and would be a duplicate while the fix waits in review).
    await orch.automation.pollOnce();
    await orch.idle();
    expect(of(events, 'automation.launched')).toHaveLength(2);
    expect(await orch.runFix({ kind: 'ci', pr: 42 }, { auto: true })).toMatchObject({ ok: false, reason: 'duplicate' });
  });

  it('scope mine skips a PR by someone else', async () => {
    const { adapter, prompts } = scriptedAdapter();
    const gh = fakeGh();
    const { orch, events } = await setup({ adapter, ghProbe: gh.probe, repoPath: prRepo() });
    gh.setList([rawPr({ ...passing, author: { login: 'someone-else' } })]);
    await orch.automation.pollOnce();
    gh.setList([rawPr({ author: { login: 'someone-else' } })]);
    await orch.automation.pollOnce();
    await orch.idle();
    expect(of(events, 'automation.skipped')).toEqual([expect.objectContaining({ fix: expect.objectContaining({ kind: 'ci', pr: 42 }), reason: 'scope' })]);
    expect(prompts).toHaveLength(0);
  });

  it('with prPollMs 0 there is never a poll timer, even when enabled', async () => {
    const gh = fakeGh();
    const { orch } = await setup({ adapter: scriptedAdapter().adapter, ghProbe: gh.probe });
    await orch.handle({ c: 'settings.update', patch: { automation: { enabled: true } } });
    expect(orch.automation.pollActive).toBe(false);
    expect(gh.lists()).toBe(0);
  });

  it('settings.update starts the poll (baseline right away) and stops it', async () => {
    const gh = fakeGh();
    const { orch } = await setup({ adapter: scriptedAdapter().adapter, ghProbe: gh.probe, prPollMs: 60_000, automation: false });
    expect(orch.automation.pollActive).toBe(false);
    expect(gh.lists()).toBe(0);
    await orch.handle({ c: 'settings.update', patch: { automation: { enabled: true } } });
    expect(orch.automation.pollActive).toBe(true);
    await until(() => gh.lists() === 1);
    // ci and conflicts both off: nothing to poll for.
    await orch.handle({ c: 'settings.update', patch: { automation: { kinds: { ci: false, conflicts: false } } } });
    expect(orch.automation.pollActive).toBe(false);
    await orch.handle({ c: 'settings.update', patch: { automation: { kinds: { ci: true }, enabled: false } } });
    expect(orch.automation.pollActive).toBe(false);
  });
});
