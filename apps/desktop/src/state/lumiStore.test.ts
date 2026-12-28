import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPrSaid, resetScreenSaid, useHub } from './store';

const finished = { t: 'workflow.finished', id: 'w1', taskId: 't1', module: 'm', slug: 'add-login' } as never;
const task = { id: 't1', title: 'Add login', status: 'review', model: { provider: 'claude', model: 'm', label: 'm' } };

describe('Lumi store wiring', () => {
  beforeEach(() =>
    useHub.setState({ section: 'map', checklist: { done: ['ai', 'repo', 'task', 'merge', 'flow', 'rule'], dismissed: true }, toasts: [], lumiBubbles: { queue: [] }, lumiHistory: [], lumiLaunched: [], lumiMergeable: {}, lumiUndone: [], lumiFlash: undefined, settings: {} as never, prs: [], routePreview: [], tasks: [task] as never }),
  );

  it('turns an important event into a bubble instead of a toast when the mascot is on', () => {
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts.some((t) => JSON.stringify(t.text).includes('workflowFinished'))).toBe(false);
  });
  it('keeps the old toast when the mascot is off', () => {
    useHub.setState({ settings: { mascot: false } as never });
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().toasts.length).toBeGreaterThan(0);
  });
  it('showing a success or error bubble sets the flash and records history', () => {
    useHub.getState().apply(finished);
    useHub.getState().lumiTick(1000);
    expect(useHub.getState().lumiBubbles.current?.mood).toBe('success');
    expect(useHub.getState().lumiFlash).toEqual({ mood: 'success', until: 1000 + 4000 });
    expect(useHub.getState().lumiHistory[0]?.mood).toBe('success');
  });
  it('keeps the undo toast on switch.confirmed even with a bubble', () => {
    useHub.getState().apply({ t: 'switch.confirmed', taskId: 't1' } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts.some((t) => t.kind === 'undo')).toBe(true);
  });
  it('replaces only the tests.failed toast and keeps other notices', () => {
    useHub.getState().apply({ t: 'notice', tone: 'warn', msg: { code: 'tests.failed', message: 'x' } } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts).toHaveLength(0);
    useHub.getState().apply({ t: 'notice', tone: 'info', msg: { code: 'other', message: 'y' } } as never);
    expect(useHub.getState().toasts).toHaveLength(1);
  });
  it('caps history at 5, newest first', () => {
    for (let i = 0; i < 7; i++) {
      useHub.getState().apply(finished);
      useHub.getState().lumiTick(10_000 * (i + 1));
    }
    const h = useHub.getState().lumiHistory;
    expect(h).toHaveLength(5);
    expect(h[0]!.id).toBeGreaterThan(h[4]!.id);
  });
  it('lumiDismiss drops the current bubble and the next one shows on the next tick', () => {
    useHub.getState().apply(finished);
    useHub.getState().apply(finished);
    useHub.getState().lumiTick(1000);
    useHub.getState().lumiHover(true, 1100);
    const first = useHub.getState().lumiBubbles.current!.id;
    useHub.getState().lumiDismiss();
    expect(useHub.getState().lumiBubbles).toEqual({ queue: [expect.objectContaining({ id: first + 1 })] });
    useHub.getState().lumiTick(1200);
    expect(useHub.getState().lumiBubbles.current?.id).toBe(first + 1);
  });
  it('lumiDismiss with nothing showing keeps the same queue reference', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().lumiDismiss();
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('switch.undone records the task, newest first, capped at 5', () => {
    for (let i = 0; i < 7; i++) useHub.getState().apply({ t: 'switch.undone', taskId: `t${i}` } as never);
    useHub.getState().apply({ t: 'switch.undone', taskId: 't4' } as never);
    expect(useHub.getState().lumiUndone).toEqual(['t4', 't6', 't5', 't3', 't2']);
  });
  it('events that cannot bubble leave the queue untouched', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().apply({ t: 'task.updated', task } as never);
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('lumiOpenTarget opens the task', () => {
    useHub.getState().lumiOpenTarget({ id: 1, mood: 'success', text: 'x' as never, kind: 'workflowFinished', at: 0, target: { type: 'task', taskId: 't1' } });
    expect(useHub.getState().openTaskId).toBe('t1');
  });
  it('idle lumiTick and lumiHover keep the same queue reference', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().lumiTick(1);
    useHub.getState().lumiTick(2);
    useHub.getState().lumiHover(true, 3);
    useHub.getState().lumiHover(false, 4);
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('merge ok gives a bubble and no toast; merge failure still toasts', () => {
    useHub.getState().apply({ t: 'pr.actionResult', action: 'merge', ok: true, number: 7, msg: { code: 'x', message: 'merged' } } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts).toHaveLength(0);
    useHub.getState().apply({ t: 'pr.actionResult', action: 'merge', ok: false, number: 7, msg: { code: 'x', message: 'failed' } } as never);
    expect(useHub.getState().toasts).toHaveLength(1);
  });
  it('lumiOpenTarget goes to prs and selects the PR, or to quotas', () => {
    useHub.setState({ section: 'tasks' });
    useHub.getState().lumiOpenTarget({ id: 2, mood: 'success', text: 'x' as never, kind: 'prOrCi', at: 0, target: { type: 'pr', number: 9 } });
    expect(useHub.getState().section).toBe('prs');
    expect(useHub.getState().prSelectedNumber).toBe(9);
    useHub.getState().lumiOpenTarget({ id: 3, mood: 'sleeping', text: 'x' as never, kind: 'quotaExhausted', at: 0, target: { type: 'quotas' } });
    expect(useHub.getState().section).toBe('quotas');
  });

  describe('send to an agent (Fase 22)', () => {
    const conflicting = (m: string) => ({ number: 4, state: 'OPEN', mergeable: m, checks: [] });
    const listed = (m: string) => ({ t: 'pr.listed', state: 'open', prs: [conflicting(m)], updatedAt: '' }) as never;
    const showConflict = () => {
      useHub.getState().apply(listed('MERGEABLE'));
      useHub.getState().apply(listed('CONFLICTING'));
      useHub.getState().lumiTick(1000);
      return useHub.getState().lumiBubbles.current!;
    };

    it('the button sends automation.fix and holds the bubble until the result replaces it', () => {
      const send = vi.fn();
      useHub.setState({ send });
      const b = showConflict();
      expect(b.action).toEqual({ kind: 'fix', fix: { kind: 'conflict', pr: 4 } });
      useHub.getState().lumiSendFix(b);
      expect(send).toHaveBeenCalledWith({ c: 'automation.fix', fix: { kind: 'conflict', pr: 4 } });
      expect(useHub.getState().lumiBubbles.current?.action?.state).toBe('sending');
      // A second click while sending sends nothing.
      useHub.getState().lumiSendFix(useHub.getState().lumiBubbles.current!);
      expect(send).toHaveBeenCalledTimes(1);
      useHub.getState().apply({ t: 'automation.result', fix: { kind: 'conflict', pr: 4 }, ok: true, taskId: 't1', message: { code: 'automation.started', message: '' } } as never);
      const cur = useHub.getState().lumiBubbles.current!;
      expect(cur).toMatchObject({ mood: 'success', text: { key: 'lumi.fix.onTheWay' }, target: { type: 'task', taskId: 't1' } });
      expect(cur.action).toBeUndefined();
      expect(useHub.getState().lumiHistory[0]).toBe(cur);
    });
    it('a send that throws marks the bubble failed, says so and restarts its clock', () => {
      useHub.setState({ send: () => { throw new Error('closed'); } });
      const b = showConflict();
      useHub.getState().lumiSendFix(b);
      const q = useHub.getState().lumiBubbles;
      expect(q.current?.action?.state).toBe('failed');
      expect(q.current?.text).toEqual({ key: 'lumi.fix.sendFailed' });
      expect(q.shownAt).toBeGreaterThan(1000);
    });
    it('launch first, PR list second: the CI error is not offered again', () => {
      const pr5 = (conclusion: string) => ({ number: 5, state: 'OPEN', checks: [{ id: '1', name: 'ci', status: 'completed', conclusion, runId: '77' }] });
      useHub.setState({ prs: [pr5('success')] as never });
      useHub.getState().apply({ t: 'automation.launched', fix: { kind: 'ci', pr: 5, runId: '77' }, taskId: 't1' } as never);
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
      useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [pr5('failure')], updatedAt: '' } as never);
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
      expect(useHub.getState().lumiBubbles.queue[0]?.text).toEqual({ key: 'lumi.bubble.autoCi', params: { n: 5 } });
      expect(useHub.getState().lumiLaunched).toHaveLength(1);
    });
    it('a launch that replaces the current bubble goes to history', () => {
      showConflict();
      useHub.getState().apply({ t: 'automation.launched', fix: { kind: 'conflict', pr: 4 }, taskId: 't1' } as never);
      const cur = useHub.getState().lumiBubbles.current!;
      expect(cur.text).toEqual({ key: 'lumi.bubble.autoPrConflict', params: { n: 4 } });
      expect(useHub.getState().lumiHistory[0]).toBe(cur);
    });
    it('the result that replaces the current bubble flashes like a shown bubble', () => {
      useHub.setState({ send: () => undefined, lumiFlash: undefined });
      const b = showConflict();
      useHub.setState({ lumiFlash: undefined });
      useHub.getState().lumiSendFix(b);
      useHub.getState().apply({ t: 'automation.result', fix: { kind: 'conflict', pr: 4 }, ok: true, taskId: 't1' } as never);
      expect(useHub.getState().lumiFlash?.mood).toBe('success');
    });
    it('pr.listed and pr.detailed record the known mergeable state; a repo switch clears it and the launches', () => {
      useHub.getState().apply(listed('MERGEABLE'));
      expect(useHub.getState().lumiMergeable).toEqual({ 4: 'MERGEABLE' });
      useHub.getState().apply(listed('UNKNOWN'));
      expect(useHub.getState().lumiMergeable).toEqual({ 4: 'MERGEABLE' });
      useHub.getState().apply({ t: 'pr.detailed', detail: conflicting('CONFLICTING'), updatedAt: '' } as never);
      expect(useHub.getState().lumiMergeable).toEqual({ 4: 'CONFLICTING' });
      // The detail revealed the conflict first, so it got the bubble.
      expect(useHub.getState().lumiBubbles.queue[0]?.action?.fix).toEqual({ kind: 'conflict', pr: 4 });
      useHub.setState({ lumiLaunched: [{ fix: { kind: 'conflict', pr: 4 }, at: 0 }], repoPath: '/a' });
      useHub.getState().apply({ t: 'snapshot', snapshot: { mode: 'live', repoPath: '/b', models: [], runs: [], tasks: [], buildings: [], settings: {}, quotas: [], player: { xp: 0, streakDays: 0 } } } as never);
      expect(useHub.getState().lumiMergeable).toEqual({});
      expect(useHub.getState().lumiLaunched).toEqual([]);
    });
    it('with the mascot off, automation events give no bubbles', () => {
      useHub.setState({ settings: { mascot: false } as never });
      useHub.getState().apply({ t: 'automation.launched', fix: { kind: 'ci', pr: 5 }, taskId: 't1' } as never);
      useHub.getState().apply({ t: 'automation.capReached', cap: 3 } as never);
      useHub.getState().apply({ t: 'automation.result', fix: { kind: 'ci', pr: 5 }, ok: true, taskId: 't1' } as never);
      useHub.getState().apply({ t: 'automation.skipped', fix: { kind: 'ci', pr: 5 }, reason: 'cap' } as never);
      expect(useHub.getState().lumiBubbles).toEqual({ queue: [] });
      expect(useHub.getState().lumiLaunched).toEqual([]);
    });
    it('the same conflict seen twice gives one bubble', () => {
      useHub.getState().apply(listed('MERGEABLE'));
      useHub.getState().apply(listed('CONFLICTING'));
      useHub.setState({ lumiMergeable: { 4: 'MERGEABLE' } });
      useHub.getState().apply(listed('CONFLICTING'));
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    });
    it('an automatic launch takes the error bubble\'s place; its result gives no bubble', () => {
      useHub.getState().apply(listed('MERGEABLE'));
      useHub.getState().apply(listed('CONFLICTING'));
      useHub.getState().apply({ t: 'automation.result', fix: { kind: 'conflict', pr: 4 }, ok: true, taskId: 't1', auto: true } as never);
      expect(useHub.getState().lumiBubbles.queue[0]?.action).toBeDefined();
      useHub.getState().apply({ t: 'automation.launched', fix: { kind: 'conflict', pr: 4 }, taskId: 't1' } as never);
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
      expect(useHub.getState().lumiBubbles.queue[0]).toMatchObject({ text: { key: 'lumi.bubble.autoPrConflict', params: { n: 4 } }, target: { type: 'task', taskId: 't1' } });
    });
    it('tests failing on a task give one bubble, not a second one for the failed run', () => {
      useHub.setState({ tasks: [{ ...task, status: 'running' }] as never, runs: [] });
      useHub.getState().apply({ t: 'notice', tone: 'warn', msg: { code: 'tests.failed', message: '' }, taskId: 't1', runId: 'r1' } as never);
      useHub.getState().apply({ t: 'run.updated', run: { id: 'r1', taskId: 't1', status: 'failed', startedAt: '1' } } as never);
      useHub.getState().apply({ t: 'run.finished', runId: 'r1', ok: false, underBudget: true } as never);
      useHub.getState().apply({ t: 'task.updated', task: { ...task, status: 'todo' } } as never);
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
      expect(useHub.getState().lumiBubbles.queue[0]?.action?.fix).toEqual({ kind: 'testsFailed', taskId: 't1' });
    });
    it('a failed run (not tests) gives a taskFailed bubble once the task falls back to todo', () => {
      useHub.setState({ tasks: [{ ...task, status: 'running' }] as never, runs: [] });
      useHub.getState().apply({ t: 'run.updated', run: { id: 'r1', taskId: 't1', status: 'failed', startedAt: '1' } } as never);
      useHub.getState().apply({ t: 'run.finished', runId: 'r1', ok: false, underBudget: true } as never);
      expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
      useHub.getState().apply({ t: 'task.updated', task: { ...task, status: 'todo' } } as never);
      expect(useHub.getState().lumiBubbles.queue[0]?.action?.fix).toEqual({ kind: 'taskFailed', taskId: 't1' });
    });
  });
});

describe('Lumi screen summaries', () => {
  const flow = { id: 'w1', slug: 's', name: 'Ship', module: 'm', taskId: 't1', status: 'running', step: 0, steps: [{}, {}] };
  const quota = (usedPct: number) => ({ provider: 'claude', model: 'm', window: '7d', usedPct, resetsAt: '', source: 'cli' });
  const todo = { ...task, id: 'a', title: 'a', status: 'todo' };
  const failedRun = (taskId: string) => ({ id: `r${taskId}`, taskId, status: 'failed', startedAt: taskId, role: 'coder' });
  const failing = { tasks: [todo] as never, runs: [failedRun('a')] as never };
  const screens = () => [useHub.getState().lumiBubbles.current, ...useHub.getState().lumiBubbles.queue].filter((b) => b?.kind === 'screen');

  beforeEach(() => {
    resetScreenSaid();
    useHub.setState({ section: 'map', welcomeOpen: false, lumiBubbles: { queue: [] }, lumiLaunched: [], lumiMergeable: {}, settings: {} as never, prs: [], tasks: [], runs: [], quotas: [], workflows: [], cityImpact: undefined });
  });

  it('entering a section says its sentence as a screen bubble', () => {
    useHub.setState(failing);
    useHub.getState().setSection('tasks');
    expect(screens()).toEqual([
      expect.objectContaining({ kind: 'screen', mood: 'error', text: { key: 'lumi.screen.taskFailed', params: { title: 'a' } }, action: { kind: 'fix', fix: { kind: 'taskFailed', taskId: 'a' } } }),
    ]);
  });
  it('never repeats a key in the session; a changed key speaks again', () => {
    useHub.setState({ quotas: [quota(85)] as never });
    useHub.getState().setSection('quotas');
    useHub.getState().setSection('tasks');
    useHub.getState().setSection('quotas');
    expect(screens()).toHaveLength(1);
    useHub.getState().apply({ t: 'quota.updated', window: quota(92) } as never);
    expect(screens().map((b) => b?.text)).toEqual([
      { key: 'lumi.screen.quota', params: { provider: 'Claude', pct: 85 } },
      { key: 'lumi.screen.quota', params: { provider: 'Claude', pct: 92 } },
    ]);
  });
  it('events only recompute for the section on screen', () => {
    useHub.setState({ section: 'quotas' });
    useHub.getState().apply({ t: 'pr.listed', prs: [], updatedAt: 'x' } as never);
    expect(screens()).toHaveLength(0);
    useHub.getState().apply({ t: 'quota.updated', window: quota(85) } as never);
    expect(screens().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.quota', params: { provider: 'Claude', pct: 85 } }]);
  });
  it('lumiChatter filters the level: detail only when chatty, info not when quiet', () => {
    useHub.setState({ workflows: [flow] as never, quotas: [quota(85)] as never });
    useHub.getState().setSection('workflows');
    expect(screens()).toHaveLength(0);
    useHub.setState({ settings: { lumiChatter: 'quiet' } as never });
    useHub.getState().setSection('quotas');
    expect(screens()).toHaveLength(0);
    useHub.setState({ settings: { lumiChatter: 'chatty' } as never });
    useHub.getState().setSection('workflows');
    useHub.getState().setSection('quotas');
    expect(screens()).toHaveLength(2);
  });
  it('quiet still says errors', () => {
    useHub.setState({ settings: { lumiChatter: 'quiet' } as never, ...failing });
    useHub.getState().setSection('tasks');
    expect(screens()).toHaveLength(1);
  });
  it('says nothing with the mascot off', () => {
    useHub.setState({ settings: { mascot: false } as never, ...failing });
    useHub.getState().setSection('tasks');
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
  });
  it('waits while the first-visit narration is showing or queued, then speaks', () => {
    const explore = { id: 1, at: 0, kind: 'explore', mood: 'working', text: 'x' } as const;
    useHub.setState({ ...failing, lumiBubbles: { current: explore, shownAt: 0, queue: [] } });
    useHub.getState().setSection('tasks');
    expect(screens()).toHaveLength(0);
    useHub.setState({ lumiBubbles: { queue: [explore] } });
    useHub.getState().setSection('tasks');
    expect(screens()).toHaveLength(0);
    useHub.setState({ lumiBubbles: { queue: [] } });
    useHub.getState().setSection('tasks');
    expect(screens()).toHaveLength(1);
  });
  it('skips an error whose fix already has a bubble or was just launched', () => {
    const fix = { kind: 'taskFailed', taskId: 'a' } as const;
    const queued = { id: 1, at: 0, kind: 'workflowFinished', mood: 'error', text: 'x', action: { kind: 'fix', fix } } as const;
    useHub.setState({ ...failing, lumiBubbles: { queue: [queued] } });
    useHub.getState().setSection('tasks');
    expect(useHub.getState().lumiBubbles.queue).toEqual([queued]);
    resetScreenSaid();
    useHub.setState({ lumiBubbles: { queue: [] }, lumiLaunched: [{ fix, at: Date.now() }] });
    useHub.getState().setSection('tasks');
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
  });
  it('two tasks failing give their two event bubbles and no screen bubble', () => {
    const tk = (id: string, status: string) => ({ ...task, id, title: id, status });
    useHub.setState({ section: 'tasks', tasks: [tk('a', 'running'), tk('b', 'running')] as never, runs: [failedRun('b'), failedRun('a')] as never });
    useHub.getState().apply({ t: 'task.updated', task: tk('a', 'todo') } as never);
    useHub.getState().apply({ t: 'task.updated', task: tk('b', 'todo') } as never);
    const q = useHub.getState().lumiBubbles.queue;
    expect(q.map((b) => b.action?.fix)).toEqual([{ kind: 'taskFailed', taskId: 'a' }, { kind: 'taskFailed', taskId: 'b' }]);
    expect(screens()).toHaveLength(0);
  });
  it('a repo switch forgets what was said', () => {
    useHub.setState({ quotas: [quota(85)] as never });
    useHub.getState().setSection('quotas');
    useHub.setState({ lumiBubbles: { queue: [] } });
    const snap = (repoPath: string) => ({ t: 'snapshot', snapshot: { mode: 'live', repoPath, models: [], runs: [], tasks: [], buildings: [], settings: {}, quotas: [], player: { xp: 0, streakDays: 0 } } }) as never;
    useHub.setState({ repoPath: 'a' } as never);
    useHub.getState().apply(snap('b'));
    useHub.setState({ quotas: [quota(85)] as never, lumiBubbles: { queue: [] } });
    useHub.getState().setSection('quotas');
    expect(screens()).toHaveLength(1);
  });
});

describe('Lumi on the open PR (PRs screen)', () => {
  const check = (conclusion: string, runId?: string) => ({ id: conclusion, name: 'ci', status: 'completed', conclusion, ...(runId ? { runId } : {}) });
  const pr = (number: number, over: Record<string, unknown> = {}) => ({ number, title: 'p', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', headRefOid: 'h1', updatedAt: 'u', checks: [check('success')], ...over });
  const red = (n: number, over: Record<string, unknown> = {}) => pr(n, { checks: [check('failure', '9')], ...over });
  const ready = (n: number) => pr(n, { reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' });
  const all = () => [useHub.getState().lumiBubbles.current, ...useHub.getState().lumiBubbles.queue].filter(Boolean);
  const memory = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  let storage = memory();

  beforeEach(() => {
    resetScreenSaid();
    storage = memory();
    resetPrSaid(storage);
    useHub.setState({ section: 'prs', repoPath: '/r', welcomeOpen: false, send: () => undefined, prSelectedNumber: undefined, prDetails: {}, prDetailErrors: {}, lumiBubbles: { queue: [] }, lumiLaunched: [], lumiMergeable: {}, settings: {} as never, prs: [] } as never);
  });

  it('entering the PRs section says nothing, even with a red PR in the list', () => {
    useHub.setState({ section: 'map', prs: [red(1327)] as never });
    useHub.getState().setSection('prs');
    expect(all()).toHaveLength(0);
  });
  it('selecting a PR speaks once; re-selecting does not; a new head speaks again', () => {
    useHub.setState({ prs: [red(5), pr(6)] as never });
    useHub.getState().selectPr(5);
    expect(all()).toEqual([
      expect.objectContaining({ kind: 'screen', mood: 'error', text: { key: 'lumi.screen.ciFailed', params: { n: 5 } }, action: { kind: 'fix', fix: { kind: 'ci', pr: 5, runId: '9' } } }),
    ]);
    useHub.getState().selectPr(5);
    expect(all()).toHaveLength(1);
    // The first bubble was seen and left (while it is still queued, the same fix is not offered twice).
    useHub.setState({ lumiBubbles: { queue: [] } });
    useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [red(5, { headRefOid: 'h2' }), pr(6)], updatedAt: 'x' } as never);
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.ciFailed', params: { n: 5 } }]);
  });
  it('speaks about every PR you open once: A red, B green awaiting review, back to A is silent', () => {
    useHub.setState({ prs: [red(5), pr(6)] as never });
    useHub.getState().selectPr(5);
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.ciFailed', params: { n: 5 } }]);
    useHub.getState().selectPr(6);
    expect(all().map((b) => b?.text)).toEqual([
      { key: 'lumi.screen.ciFailed', params: { n: 5 } },
      { key: 'lumi.screen.awaitingGreen', params: { n: 6 } },
    ]);
    useHub.getState().selectPr(5);
    expect(all()).toHaveLength(2);
  });
  it('remembers what it said across a restart (same storage)', () => {
    useHub.setState({ prs: [red(5)] as never });
    useHub.getState().selectPr(5);
    resetPrSaid(storage);
    useHub.setState({ lumiBubbles: { queue: [] }, prSelectedNumber: undefined });
    useHub.getState().selectPr(5);
    expect(all()).toHaveLength(0);
  });
  it('a CI state change on the open PR (pr.detailed) speaks again; another PR changing does not', () => {
    useHub.setState({ prs: [pr(5, { mergeable: 'CONFLICTING' }), pr(6)] as never });
    useHub.getState().selectPr(5);
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.conflict', params: { n: 5 } }]);
    useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [pr(5, { mergeable: 'CONFLICTING' }), red(6)], updatedAt: 'x' } as never);
    expect(all()).toHaveLength(1);
    useHub.getState().apply({ t: 'pr.detailed', detail: red(5, { mergeable: 'CONFLICTING' }), updatedAt: 'y' } as never);
    expect(all().map((b) => b?.text)).toEqual([
      { key: 'lumi.screen.conflict', params: { n: 5 } },
      { key: 'lumi.screen.ciFailed', params: { n: 5 } },
    ]);
  });
  it('PR event bubbles are suppressed on the PRs screen and shown elsewhere; the tracking still updates', () => {
    useHub.setState({ prs: [pr(8), pr(9)] as never, prSelectedNumber: 9, lumiMergeable: { 8: 'MERGEABLE' } });
    useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [red(8, { mergeable: 'CONFLICTING' }), pr(9)], updatedAt: 'x' } as never);
    // Only the open PR (9, green and awaiting review) speaks; the event about 8 is suppressed.
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.awaitingGreen', params: { n: 9 } }]);
    useHub.setState({ lumiBubbles: { queue: [] } });
    expect(useHub.getState().lumiMergeable).toEqual({ 8: 'CONFLICTING', 9: 'MERGEABLE' });
    // Leaving the screen: the transition seen on prs does not fire later.
    useHub.getState().setSection('tasks');
    useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [red(8, { mergeable: 'CONFLICTING' }), pr(9)], updatedAt: 'y' } as never);
    expect(all()).toHaveLength(0);
    // A new failure outside the PRs screen keeps its bubble.
    useHub.getState().apply({ t: 'pr.listed', state: 'open', prs: [red(8, { mergeable: 'CONFLICTING' }), red(9)], updatedAt: 'z' } as never);
    expect(all()).toEqual([expect.objectContaining({ kind: 'prOrCi', text: { key: 'lumi.bubble.ciFailed', params: { n: 9 } } })]);
  });
  it('the conflict revealed by pr.detailed has no event bubble on the PRs screen', () => {
    useHub.setState({ prs: [pr(4)] as never, lumiMergeable: { 4: 'MERGEABLE' } });
    useHub.getState().apply({ t: 'pr.detailed', detail: pr(4, { mergeable: 'CONFLICTING' }), updatedAt: '' } as never);
    expect(all()).toHaveLength(0);
  });
  it('mascot off or chatter quiet: an info "ready" is skipped and not marked', () => {
    useHub.setState({ prs: [ready(3)] as never, settings: { mascot: false } as never });
    useHub.getState().selectPr(3);
    expect(all()).toHaveLength(0);
    useHub.setState({ settings: { lumiChatter: 'quiet' } as never });
    useHub.getState().selectPr(3);
    expect(all()).toHaveLength(0);
    useHub.setState({ settings: {} as never });
    useHub.getState().selectPr(3);
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.ready', params: { n: 3 } }]);
  });
  it('running checks speak at info level, without needing chatty', () => {
    const running = pr(2, { checks: [{ id: 'x', name: 'ci', status: 'in_progress', conclusion: 'pending' }] });
    useHub.setState({ prs: [running] as never });
    useHub.getState().selectPr(2);
    expect(all().map((b) => b?.text)).toEqual([{ key: 'lumi.screen.running', params: { n: 2 } }]);
  });
  it('an error bubble for the same fix already there: not repeated, and marked as said', () => {
    const fix = { kind: 'ci', pr: 5, runId: '9' } as const;
    const queued = { id: 1, at: 0, kind: 'prOrCi', mood: 'error', text: 'x', target: { type: 'pr', number: 5 }, action: { kind: 'fix', fix } } as const;
    useHub.setState({ prs: [red(5)] as never, lumiBubbles: { current: queued, shownAt: 0, queue: [] } });
    // Clicking the bubble opens the PR: Lumi does not say it again.
    useHub.getState().lumiOpenTarget(queued);
    useHub.getState().lumiDismiss();
    expect(all()).toHaveLength(0);
    useHub.getState().selectPr(5);
    expect(all()).toHaveLength(0);
  });
  it('selecting a PR off the PRs screen says nothing', () => {
    useHub.setState({ section: 'tasks', prs: [red(5)] as never });
    useHub.getState().selectPr(5);
    expect(all()).toHaveLength(0);
  });
});
