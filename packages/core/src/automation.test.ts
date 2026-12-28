import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AutomationSettings, FixRef, HubEvent, PrCheckRun, PrSummary, TaskStatus } from '@hub/shared';
import { AUTOMATION_DAY_KEY, AutomationService, localDate, type AutomationDeps } from './automation';
import type { RunFixResult } from './orchestrator';
import type { AutomationJob } from './repo';
import { DEFAULT_AUTOMATION, mergeAutomation } from './routing';

const ME = 'octocat';

function check(conclusion: PrCheckRun['conclusion'], runId = '555'): PrCheckRun {
  return { id: `c-${runId}`, name: 'unit-tests', status: 'completed', conclusion, runId } as PrCheckRun;
}

function pr(number: number, over: Partial<PrSummary> = {}): PrSummary {
  return {
    number,
    title: `PR ${number}`,
    url: `https://github.com/acme/nexo/pull/${number}`,
    state: 'OPEN',
    isDraft: false,
    author: ME,
    headRefName: `feat/${number}`,
    baseRefName: 'main',
    headRefOid: `sha${number}`,
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    mergeable: 'MERGEABLE',
    labels: [],
    reviewRequests: [],
    updatedAt: '2026-12-27T10:00:00Z',
    checks: [check('success')],
    ...over,
  };
}

/** A service over in-memory fakes; every dependency is observable and replaceable. */
function harness(over: { automation?: Partial<AutomationSettings>; pollMs?: number; track?: AutomationDeps['track'] } = {}) {
  let automation: AutomationSettings = mergeAutomation(DEFAULT_AUTOMATION, { enabled: true, ...over.automation });
  let clock = new Date(2026, 11, 27, 10, 0, 0);
  const settings = new Map<string, string>();
  const jobs: AutomationJob[] = [];
  const statuses = new Map<string, TaskStatus>();
  const prTasks = new Map<number, string>();
  const events: HubEvent[] = [];
  let prs: PrSummary[] = [];
  let viewerLogin: string | undefined = ME;
  let listError: unknown;
  let duplicate = false;
  let quota = true;
  let nextTask = 0;
  let fixResult: (fix: FixRef) => RunFixResult = (fix) => {
    const taskId = 'taskId' in fix ? fix.taskId : (prTasks.get(fix.pr) ?? `task_pr_${fix.pr}_${++nextTask}`);
    return { ok: true, taskId, runId: `run_${++nextTask}` };
  };
  const runFix = vi.fn(async (fix: FixRef, opts: { auto: boolean }) => {
    const r = fixResult(fix);
    if (r.ok && r.runId && r.taskId) {
      jobs.push({ errorKey: `${fix.kind}:${r.runId}`, taskId: r.taskId, kind: fix.kind, auto: opts.auto, createdAt: '' });
      statuses.set(r.taskId, 'running');
    }
    return r;
  });
  const listPrs = vi.fn(async () => ({ prs, viewerLogin, ...(listError ? { error: listError } : {}) }));
  const deps: AutomationDeps = {
    now: () => clock,
    settings: () => automation,
    store: {
      setting: (k) => settings.get(k),
      setSetting: (k, v) => void settings.set(k, v),
      automationJobsForTask: (taskId) => jobs.filter((j) => j.taskId === taskId),
      taskStatus: (taskId) => statuses.get(taskId),
    },
    isDuplicate: async () => duplicate,
    runFix,
    hasQuota: () => quota,
    listPrs,
    emit: (e) => events.push(e),
    pollMs: () => over.pollMs ?? 0,
    repoPath: '/tmp/repo-a',
    ...(over.track ? { track: over.track } : {}),
  };
  const svc = new AutomationService(deps);
  services.push(svc);
  return {
    svc,
    runFix,
    listPrs,
    events,
    jobs,
    statuses,
    prTasks,
    settings,
    setAutomation: (p: Partial<AutomationSettings>) => (automation = mergeAutomation(automation, p)),
    setPrs: (p: PrSummary[]) => (prs = p),
    setViewer: (v: string | undefined) => (viewerLogin = v),
    setListError: (e: unknown) => (listError = e),
    setDuplicate: (v: boolean) => (duplicate = v),
    setQuota: (v: boolean) => (quota = v),
    setClock: (d: Date) => (clock = d),
    setFixResult: (f: (fix: FixRef) => RunFixResult) => (fixResult = f),
    of: <T extends HubEvent['t']>(t: T) => events.filter((e): e is Extract<HubEvent, { t: T }> => e.t === t),
  };
}

const services: AutomationService[] = [];
afterEach(() => {
  while (services.length) services.pop()?.close();
});

describe('AutomationService · triggers', () => {
  it('CI: the first poll is the baseline; a check that fails later launches a ci fix with its run id', async () => {
    const h = harness();
    h.setPrs([pr(1, { checks: [check('failure', '111')] }), pr(2)]);
    await h.svc.pollOnce();
    expect(h.runFix).not.toHaveBeenCalled();

    // PR 2 fails now; PR 1 still fails on the same head: only PR 2 is new.
    h.setPrs([pr(1, { checks: [check('failure', '111')] }), pr(2, { checks: [check('timed_out', '222')] })]);
    await h.svc.pollOnce();
    expect(h.runFix).toHaveBeenCalledTimes(1);
    expect(h.runFix).toHaveBeenCalledWith({ kind: 'ci', pr: 2, runId: '222' }, { auto: true });
    expect(h.of('automation.launched')).toEqual([{ t: 'automation.launched', fix: { kind: 'ci', pr: 2, runId: '222' }, taskId: expect.any(String), repoPath: '/tmp/repo-a' }]);

    // Same failure on the next poll: nothing new. A new head that fails again is new.
    await h.svc.pollOnce();
    expect(h.runFix).toHaveBeenCalledTimes(1);
    h.setPrs([pr(1, { headRefOid: 'sha1-b', checks: [check('failure', '333')] }), pr(2, { checks: [check('timed_out', '222')] })]);
    await h.svc.pollOnce();
    expect(h.runFix).toHaveBeenLastCalledWith({ kind: 'ci', pr: 1, runId: '333' }, { auto: true });
  });

  it('conflicts: a PR already CONFLICTING at the baseline is left alone; one that becomes CONFLICTING launches', async () => {
    const h = harness();
    h.setPrs([pr(1, { mergeable: 'CONFLICTING' }), pr(2)]);
    await h.svc.pollOnce();
    await h.svc.pollOnce();
    expect(h.runFix).not.toHaveBeenCalled();

    h.setPrs([pr(1, { mergeable: 'CONFLICTING' }), pr(2, { mergeable: 'CONFLICTING' })]);
    await h.svc.pollOnce();
    expect(h.runFix).toHaveBeenCalledTimes(1);
    expect(h.runFix).toHaveBeenCalledWith({ kind: 'conflict', pr: 2 }, { auto: true });

    // UNKNOWN (GitHub recomputing) keeps the previous state: no new trigger when it comes back CONFLICTING.
    h.setPrs([pr(1, { mergeable: 'UNKNOWN' }), pr(2, { mergeable: 'UNKNOWN' })]);
    await h.svc.pollOnce();
    h.setPrs([pr(1, { mergeable: 'CONFLICTING' }), pr(2, { mergeable: 'CONFLICTING' })]);
    await h.svc.pollOnce();
    expect(h.runFix).toHaveBeenCalledTimes(1);
  });

  it('a failed gh list is no baseline and triggers nothing', async () => {
    const h = harness();
    h.setListError({ kind: 'error' });
    h.setPrs([]);
    await h.svc.pollOnce();
    h.setListError(undefined);
    h.setPrs([pr(1, { checks: [check('failure')] })]);
    await h.svc.pollOnce(); // the real baseline
    expect(h.runFix).not.toHaveBeenCalled();
  });

  it('run failures, test failures and task merge conflicts launch their kind', async () => {
    const h = harness();
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: true, taskId: 't1' });
    expect(await h.svc.onTestsFailed('t2')).toEqual({ launched: true, taskId: 't2' });
    // Cap 3 by default: this third launch fits.
    expect(await h.svc.onTaskConflict('t3')).toEqual({ launched: true, taskId: 't3' });
    expect(h.runFix.mock.calls.map((c) => c[0])).toEqual([
      { kind: 'taskFailed', taskId: 't1' },
      { kind: 'testsFailed', taskId: 't2' },
      { kind: 'conflict', taskId: 't3' },
    ]);
    expect(h.runFix.mock.calls.every((c) => c[1].auto)).toBe(true);
  });

  it('with the automatic mode off, an error does nothing and says nothing', async () => {
    const h = harness({ automation: { enabled: false } });
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false });
    expect(h.runFix).not.toHaveBeenCalled();
    expect(h.events).toEqual([]);
  });
});

describe('AutomationService · checks', () => {
  it('kind: a kind that is off is skipped with reason kind', async () => {
    const h = harness({ automation: { kinds: { ci: true, taskFailed: false, testsFailed: true, conflicts: false } } });
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'kind' });
    expect(await h.svc.onTaskConflict('t1')).toEqual({ launched: false, reason: 'kind' });
    expect(h.runFix).not.toHaveBeenCalled();
    expect(h.of('automation.skipped')).toEqual([
      { t: 'automation.skipped', fix: { kind: 'taskFailed', taskId: 't1' }, reason: 'kind', repoPath: '/tmp/repo-a' },
      { t: 'automation.skipped', fix: { kind: 'conflict', taskId: 't1' }, reason: 'kind', repoPath: '/tmp/repo-a' },
    ]);
  });

  it('scope mine: PRs by someone else (or with no known gh user) are skipped; scope all takes them; tasks always count', async () => {
    const h = harness();
    h.setPrs([pr(1), pr(2, { author: 'someone-else' })]);
    await h.svc.pollOnce();
    h.setPrs([pr(1, { checks: [check('failure', '1')] }), pr(2, { author: 'someone-else', checks: [check('failure', '2')] })]);
    await h.svc.pollOnce();
    expect(h.runFix.mock.calls.map((c) => c[0])).toEqual([{ kind: 'ci', pr: 1, runId: '1' }]);
    expect(h.of('automation.skipped')).toEqual([expect.objectContaining({ fix: { kind: 'ci', pr: 2, runId: '2' }, reason: 'scope' })]);

    expect(await h.svc.trigger({ kind: 'conflict', pr: 3 }, { author: ME })).toEqual({ launched: false, reason: 'scope' });

    h.setAutomation({ scope: 'all' });
    expect(await h.svc.trigger({ kind: 'conflict', pr: 4 }, { author: 'someone-else' })).toMatchObject({ launched: true });
    h.setAutomation({ scope: 'mine' });
    expect(await h.svc.onRunFailed('t9')).toMatchObject({ launched: true });
  });

  it('duplicate: skipped before the loop, cap and quota checks, and never counts toward the cap', async () => {
    const h = harness({ automation: { dailyCap: 1 } });
    h.setDuplicate(true);
    h.setQuota(false);
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'duplicate' });
    expect(h.runFix).not.toHaveBeenCalled();
    // runFix itself can still find a duplicate (a race): no count either.
    h.setDuplicate(false);
    h.setQuota(true);
    h.setFixResult(() => ({ ok: false, reason: 'duplicate', taskId: 't1' }));
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'duplicate' });
    expect(h.svc.day().count).toBe(0);
  });

  it('loop: a task with an automatic job is not relaunched, whatever the kind; manual jobs and done tasks are', async () => {
    const h = harness({ automation: { dailyCap: 20 } });
    expect(await h.svc.onRunFailed('t1')).toMatchObject({ launched: true });
    // The agent the automation sent failed in turn: the task is back in todo with an auto job.
    h.statuses.set('t1', 'todo');
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'loop' });
    // Another task kind on the same task is a loop too.
    expect(await h.svc.onTestsFailed('t1')).toEqual({ launched: false, reason: 'loop' });
    expect(await h.svc.onTaskConflict('t1')).toEqual({ launched: false, reason: 'loop' });
    expect(h.runFix).toHaveBeenCalledTimes(1);

    // A manual job never loop-guards.
    h.jobs.push({ errorKey: 'task:t2:r', taskId: 't2', kind: 'taskFailed', auto: false, createdAt: '' });
    h.statuses.set('t2', 'todo');
    expect(await h.svc.onRunFailed('t2')).toMatchObject({ launched: true });

    // A merged (done) task starts over.
    h.jobs.push({ errorKey: 'task:t3:r', taskId: 't3', kind: 'taskFailed', auto: true, createdAt: '' });
    h.statuses.set('t3', 'done');
    expect(await h.svc.onRunFailed('t3')).toMatchObject({ launched: true });
  });

  it('loop: an automatic CI fix whose run fails does not auto-launch taskFailed', async () => {
    const h = harness({ automation: { dailyCap: 20 } });
    h.prTasks.set(7, 'task_pr7');
    expect(await h.svc.trigger({ kind: 'ci', pr: 7 }, { author: ME, viewerLogin: ME })).toMatchObject({ launched: true, taskId: 'task_pr7' });
    // The CI fix agent fails: onRunFailed fires taskFailed on the PR's task, which only has the auto ci job.
    h.statuses.set('task_pr7', 'todo');
    expect(await h.svc.onRunFailed('task_pr7')).toEqual({ launched: false, reason: 'loop' });
    expect(h.runFix).toHaveBeenCalledTimes(1);
    expect(h.of('automation.skipped')).toEqual([expect.objectContaining({ fix: { kind: 'taskFailed', taskId: 'task_pr7' }, reason: 'loop' })]);
  });

  it('loop: an automatic testsFailed fix whose run fails does not auto-launch taskFailed', async () => {
    const h = harness({ automation: { dailyCap: 20 } });
    expect(await h.svc.onTestsFailed('t1')).toMatchObject({ launched: true });
    h.statuses.set('t1', 'todo');
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'loop' });
    expect(h.runFix).toHaveBeenCalledTimes(1);
  });

  it('loop: PR kinds are never loop-guarded; a new head after an automatic fix launches again', async () => {
    const h = harness({ automation: { dailyCap: 20 } });
    h.prTasks.set(7, 'task_pr7');
    h.statuses.set('task_pr7', 'review');
    expect(await h.svc.trigger({ kind: 'ci', pr: 7 }, { author: ME, viewerLogin: ME })).toMatchObject({ launched: true });
    // The automatic fix's task has an auto ci job and is not done; the PR fails again on a new head (a person pushed).
    h.statuses.set('task_pr7', 'todo');
    expect(h.jobs).toEqual([expect.objectContaining({ taskId: 'task_pr7', kind: 'ci', auto: true })]);
    expect(await h.svc.trigger({ kind: 'ci', pr: 7, runId: '9' }, { author: ME, viewerLogin: ME })).toMatchObject({ launched: true });
    expect(await h.svc.trigger({ kind: 'conflict', pr: 7 }, { author: ME, viewerLogin: ME })).toMatchObject({ launched: true });
    // The same head is still caught, as a duplicate.
    h.setDuplicate(true);
    expect(await h.svc.trigger({ kind: 'ci', pr: 7 }, { author: ME, viewerLogin: ME })).toEqual({ launched: false, reason: 'duplicate' });
    expect(h.of('automation.skipped').some((e) => e.reason === 'loop')).toBe(false);
  });

  it('cap: launches stop at dailyCap, capReached is sent once a day, and errors or clean merges never count', async () => {
    const h = harness({ automation: { dailyCap: 2 } });
    h.setFixResult(() => ({ ok: false, reason: 'error' }));
    expect(await h.svc.onRunFailed('e1')).toEqual({ launched: false, reason: 'error' });
    h.setFixResult(() => ({ ok: true, taskId: 'clean' }));
    expect(await h.svc.onTaskConflict('clean')).toEqual({ launched: false });
    expect(h.svc.day().count).toBe(0);

    h.setFixResult((fix) => ({ ok: true, taskId: (fix as { taskId: string }).taskId, runId: 'r' }));
    expect(await h.svc.onRunFailed('a')).toMatchObject({ launched: true });
    expect(await h.svc.onRunFailed('b')).toMatchObject({ launched: true });
    expect(JSON.parse(h.settings.get(AUTOMATION_DAY_KEY)!)).toEqual({ date: '2026-12-27', count: 2 });
    expect(await h.svc.onRunFailed('c')).toEqual({ launched: false, reason: 'cap' });
    expect(await h.svc.onRunFailed('d')).toEqual({ launched: false, reason: 'cap' });
    expect(h.runFix).toHaveBeenCalledTimes(4);
    expect(h.of('automation.capReached')).toEqual([{ t: 'automation.capReached', cap: 2, repoPath: '/tmp/repo-a' }]);
    expect(h.of('automation.skipped').filter((e) => e.reason === 'cap')).toHaveLength(2);
  });

  it('day rollover: a new local day resets the count and capReached can be sent again', async () => {
    const h = harness({ automation: { dailyCap: 1 } });
    h.setClock(new Date(2026, 11, 27, 23, 59, 0));
    expect(await h.svc.onRunFailed('a')).toMatchObject({ launched: true });
    expect(await h.svc.onRunFailed('b')).toEqual({ launched: false, reason: 'cap' });
    expect(h.of('automation.capReached')).toHaveLength(1);

    h.setClock(new Date(2026, 11, 28, 0, 1, 0));
    expect(h.svc.day()).toEqual({ date: '2026-12-28', count: 0 });
    expect(await h.svc.onRunFailed('b')).toMatchObject({ launched: true });
    expect(JSON.parse(h.settings.get(AUTOMATION_DAY_KEY)!)).toEqual({ date: '2026-12-28', count: 1 });
    expect(await h.svc.onRunFailed('c')).toEqual({ launched: false, reason: 'cap' });
    expect(h.of('automation.capReached')).toHaveLength(2);
  });

  it('quota: without quota for automatic work the error is skipped and nothing counts', async () => {
    const h = harness();
    h.setQuota(false);
    expect(await h.svc.onRunFailed('t1')).toEqual({ launched: false, reason: 'quota' });
    expect(h.runFix).not.toHaveBeenCalled();
    expect(h.svc.day().count).toBe(0);
  });

  it('errors are handled one at a time, so two at once cannot pass a cap of one', async () => {
    const h = harness({ automation: { dailyCap: 1 } });
    const [a, b] = await Promise.all([h.svc.onRunFailed('a'), h.svc.onRunFailed('b')]);
    expect(a).toMatchObject({ launched: true });
    expect(b).toEqual({ launched: false, reason: 'cap' });
  });

  it('localDate is the local calendar date', () => {
    expect(localDate(new Date(2026, 0, 5, 0, 0, 1))).toBe('2026-01-05');
  });
});

describe('AutomationService · poll timer', () => {
  it('a poll still waiting for gh when the mode is turned off is discarded; turning it on again starts with a baseline', async () => {
    const h = harness({ pollMs: 0 });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    h.setPrs([pr(1)]);
    const original = h.listPrs.getMockImplementation()!;
    h.listPrs.mockImplementationOnce(async () => {
      await gate;
      return original();
    });
    // Poll 1 (would be the baseline) is pending at gh.
    const pending = h.svc.pollOnce();
    // Turned off and on again while it waits (with a timer, sync() would do this; close() resets the same state).
    h.svc.close();
    release();
    await pending;
    // The stale poll recorded nothing, so this first poll after re-enabling is a baseline: no launch for PR 2.
    h.setPrs([pr(1), pr(2, { checks: [check('failure', '2')] })]);
    await h.svc.pollOnce();
    expect(h.runFix).not.toHaveBeenCalled();
    // And a later failure is a trigger, so the baseline did happen.
    h.setPrs([pr(1, { checks: [check('failure', '1')] }), pr(2, { checks: [check('failure', '2')] })]);
    await h.svc.pollOnce();
    expect(h.runFix.mock.calls.map((c) => c[0])).toEqual([{ kind: 'ci', pr: 1, runId: '1' }]);
  });

  it('timer polls are handed to track(), so the owner can wait for them', async () => {
    const tracked: Promise<unknown>[] = [];
    const h = harness({
      pollMs: 60_000,
      track: (p) => {
        tracked.push(p);
        return p;
      },
    });
    h.svc.sync();
    expect(tracked).toHaveLength(1);
    await Promise.all(tracked);
    expect(h.listPrs).toHaveBeenCalledTimes(1);
  });

  it('no timer and no gh call while the automatic mode is off, or with pollMs 0', async () => {
    const off = harness({ automation: { enabled: false }, pollMs: 60_000 });
    off.svc.sync();
    expect(off.svc.pollActive).toBe(false);
    await off.svc.pollOnce();
    expect(off.listPrs).not.toHaveBeenCalled();

    const noKinds = harness({ automation: { kinds: { ci: false, taskFailed: true, testsFailed: true, conflicts: false } }, pollMs: 60_000 });
    noKinds.svc.sync();
    expect(noKinds.svc.pollActive).toBe(false);

    const zero = harness({ pollMs: 0 });
    zero.svc.sync();
    expect(zero.svc.pollActive).toBe(false);
    expect(zero.listPrs).not.toHaveBeenCalled();
  });

  it('starts with a baseline poll when enabled and stops when disabled; re-enabling takes a new baseline', async () => {
    vi.useFakeTimers();
    try {
      const h = harness({ automation: { enabled: false }, pollMs: 60_000 });
      h.setPrs([pr(1, { checks: [check('failure', '1')] })]);
      h.svc.sync();
      expect(h.svc.pollActive).toBe(false);

      h.setAutomation({ enabled: true });
      h.svc.sync();
      expect(h.svc.pollActive).toBe(true);
      await vi.advanceTimersByTimeAsync(0);
      expect(h.listPrs).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(h.listPrs).toHaveBeenCalledTimes(2);
      expect(h.runFix).not.toHaveBeenCalled();

      h.setAutomation({ enabled: false });
      h.svc.sync();
      expect(h.svc.pollActive).toBe(false);
      await vi.advanceTimersByTimeAsync(180_000);
      expect(h.listPrs).toHaveBeenCalledTimes(2);

      // Back on: the failure that happened while off is part of the new baseline.
      h.setPrs([pr(1, { checks: [check('failure', '1')] }), pr(2, { checks: [check('failure', '2')] })]);
      h.setAutomation({ enabled: true });
      h.svc.sync();
      await vi.advanceTimersByTimeAsync(0);
      expect(h.listPrs).toHaveBeenCalledTimes(3);
      expect(h.runFix).not.toHaveBeenCalled();
      h.svc.close();
      expect(h.svc.pollActive).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});
