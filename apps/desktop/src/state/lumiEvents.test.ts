import { describe, expect, it } from 'vitest';
import { LUMI_EVENT_TYPES, applyFixResult, bubbleFor, fixResultBubble, knownMergeable } from './lumiEvents';
import type { BubbleQueue, LumiBubble } from './lumiBubbles';

const task = { id: 't1', title: 'Login' } as never;
const ctx = { tasks: [task], prevPrs: [], prevExhausted: false };
const ev = (e: unknown) => e as never;
const exhausted = [{ key: 'default', steps: [{ model: 'a', skipped: { code: 'router.skip.session', params: {}, message: '' } }] }];
const pr = (number: number, conclusion: string, state = 'OPEN') => ({ number, state, checks: [{ id: '1', name: 'ci', status: 'completed', conclusion }] }) as never;
const listed = (prs: unknown[]) => ev({ t: 'pr.listed', state: 'open', prs, updatedAt: '' });

describe('bubbleFor', () => {
  it('workflow.finished -> success pointing at the task', () => {
    expect(bubbleFor(ev({ t: 'workflow.finished', id: 'w', taskId: 't1', module: 'm', slug: 's' }), ctx)).toEqual({
      mood: 'success',
      text: { key: 'lumi.bubble.readyForReview', params: { title: 'Login' } },
      target: { type: 'task', taskId: 't1' },
      kind: 'workflowFinished',
    });
  });
  it('falls back to the slug when the task is unknown', () => {
    const b = bubbleFor(ev({ t: 'workflow.finished', id: 'w', taskId: 'zz', module: 'm', slug: 'slug' }), ctx);
    expect(b?.text).toEqual({ key: 'lumi.bubble.readyForReview', params: { title: 'slug' } });
  });
  it('notice tests.failed -> error', () => {
    const b = bubbleFor(ev({ t: 'notice', tone: 'warn', msg: { code: 'tests.failed', params: {}, message: '' } }), ctx);
    expect(b).toMatchObject({ mood: 'error', kind: 'testsFailed' });
  });
  it('a tests.failed notice forwarded from another repo keeps its toast', () => {
    expect(bubbleFor(ev({ t: 'notice', tone: 'warn', repo: 'api', msg: { code: 'tests.failed', params: {}, message: '' } }), ctx)).toBeUndefined();
  });
  it('other notices are ignored', () => {
    expect(bubbleFor(ev({ t: 'notice', tone: 'info', msg: { code: 'task.merged', message: '' } }), ctx)).toBeUndefined();
  });
  it('switch.confirmed -> working, naming the new model', () => {
    const proposal = { to: { label: 'Gemini Pro' } } as never;
    const b = bubbleFor(ev({ t: 'switch.confirmed', taskId: 't1' }), { ...ctx, proposal });
    expect(b).toMatchObject({ mood: 'working', text: { key: 'lumi.bubble.switched', params: { model: 'Gemini Pro' } }, target: { type: 'task', taskId: 't1' }, kind: 'quotaExhausted' });
  });
  it('switch.confirmed without a proposal -> plain text, no empty model name', () => {
    const b = bubbleFor(ev({ t: 'switch.confirmed', taskId: 't1' }), ctx);
    expect(b?.text).toEqual({ key: 'lumi.bubble.switchedPlain' });
  });
  it('LUMI_EVENT_TYPES lists exactly the event types that can bubble', () => {
    expect([...LUMI_EVENT_TYPES].sort()).toEqual(['automation.capReached', 'automation.launched', 'notice', 'pr.actionResult', 'pr.detailed', 'pr.listed', 'routing.preview', 'switch.confirmed', 'task.diff', 'task.updated', 'workflow.finished']);
  });
  it('routing.preview turning exhausted -> sleeping, pointing at quotas', () => {
    expect(bubbleFor(ev({ t: 'routing.preview', preview: exhausted }), ctx)).toMatchObject({ mood: 'sleeping', target: { type: 'quotas' }, kind: 'quotaExhausted' });
  });
  it('routing.preview already exhausted -> nothing', () => {
    expect(bubbleFor(ev({ t: 'routing.preview', preview: exhausted }), { ...ctx, prevExhausted: true })).toBeUndefined();
  });
  it('pr.actionResult merge ok -> success pointing at the PR', () => {
    const b = bubbleFor(ev({ t: 'pr.actionResult', action: 'merge', number: 7, ok: true, msg: {} }), ctx);
    expect(b).toMatchObject({ mood: 'success', text: { key: 'lumi.bubble.prMerged', params: { n: 7 } }, target: { type: 'pr', number: 7 }, kind: 'prOrCi' });
    expect(bubbleFor(ev({ t: 'pr.actionResult', action: 'merge', number: 7, ok: false, msg: {} }), ctx)).toBeUndefined();
  });
  it('pr.listed with a newly failing check -> error', () => {
    const b = bubbleFor(listed([pr(3, 'failure')]), { ...ctx, prevPrs: [pr(3, 'success')] });
    expect(b).toMatchObject({ mood: 'error', text: { key: 'lumi.bubble.ciFailed', params: { n: 3 } }, target: { type: 'pr', number: 3 }, kind: 'prOrCi' });
  });
  it('on the PRs screen, pr.listed (CI, conflict) and pr.detailed (conflict) give no bubble', () => {
    expect(bubbleFor(listed([pr(3, 'failure')]), { ...ctx, prevPrs: [pr(3, 'success')], onPrs: true })).toBeUndefined();
    expect(bubbleFor(listed([pr(3, 'failure'), pr(5, 'timed_out')]), { ...ctx, prevPrs: [pr(3, 'success'), pr(5, 'success')], onPrs: true })).toBeUndefined();
    const conflicting = { number: 4, state: 'OPEN', mergeable: 'CONFLICTING', checks: [] } as never;
    expect(bubbleFor(listed([conflicting]), { ...ctx, mergeable: { 4: 'MERGEABLE' }, onPrs: true })).toBeUndefined();
    expect(bubbleFor(ev({ t: 'pr.detailed', detail: conflicting, updatedAt: '' }), { ...ctx, mergeable: { 4: 'MERGEABLE' }, onPrs: true })).toBeUndefined();
    expect(bubbleFor(ev({ t: 'pr.detailed', detail: conflicting, updatedAt: '' }), { ...ctx, mergeable: { 4: 'MERGEABLE' } })).toBeDefined();
  });
  it('pr.listed ignores PRs new to prevPrs (app start, filter switch)', () => {
    expect(bubbleFor(listed([pr(3, 'failure')]), ctx)).toBeUndefined();
    expect(bubbleFor(listed([pr(3, 'failure')]), { ...ctx, prevPrs: [pr(9, 'success')] })).toBeUndefined();
  });
  it('pr.listed with several newly failing PRs -> one summary bubble', () => {
    const b = bubbleFor(listed([pr(3, 'failure'), pr(5, 'timed_out')]), { ...ctx, prevPrs: [pr(3, 'success'), pr(5, 'success')] });
    expect(b).toEqual({ mood: 'error', text: { key: 'lumi.bubble.ciFailedMany', params: { count: 2 } }, target: { type: 'pr', number: 3 }, kind: 'prOrCi' });
  });
  it('pr.listed ignores already-failing and closed PRs', () => {
    expect(bubbleFor(listed([pr(3, 'failure')]), { ...ctx, prevPrs: [pr(3, 'failure')] })).toBeUndefined();
    expect(bubbleFor(listed([pr(4, 'failure', 'CLOSED')]), { ...ctx, prevPrs: [pr(4, 'success', 'CLOSED')] })).toBeUndefined();
  });
  it('respects a disabled preference', () => {
    expect(bubbleFor(ev({ t: 'workflow.finished', id: 'w', taskId: 't1', module: 'm', slug: 's' }), { ...ctx, prefs: { workflowFinished: false } })).toBeUndefined();
    expect(bubbleFor(listed([pr(3, 'failure')]), { ...ctx, prefs: { prOrCi: false } })).toBeUndefined();
  });
  it('ignores unrelated events', () => {
    expect(bubbleFor(ev({ t: 'task.updated', task }), ctx)).toBeUndefined();
  });
});

describe('error bubbles with "send to an agent" (Fase 22)', () => {
  const notice = (extra: object = {}) => ev({ t: 'notice', tone: 'warn', msg: { code: 'tests.failed', params: {}, message: '' }, ...extra });
  const mergeable = (number: number, m: string, state = 'OPEN') => ({ number, state, mergeable: m, checks: [] }) as never;
  const running = { id: 't1', title: 'Login', status: 'running' } as never;
  const run = (status: string, extra: object = {}) => ({ id: 'r1', taskId: 't1', status, startedAt: '2026-12-27', ...extra }) as never;
  const toTodo = ev({ t: 'task.updated', task: { id: 't1', title: 'Login', status: 'todo' } });

  it('a newly failed CI carries a ci fix with the failing check run id', () => {
    const red = { number: 3, state: 'OPEN', checks: [{ id: '1', name: 'lint', conclusion: 'success', runId: '7' }, { id: '2', name: 'ci', conclusion: 'failure', runId: '99' }] } as never;
    const b = bubbleFor(listed([red]), { ...ctx, prevPrs: [pr(3, 'success')] });
    expect(b?.action).toEqual({ kind: 'fix', fix: { kind: 'ci', pr: 3, runId: '99' } });
  });
  it('the several-PRs CI summary has no action', () => {
    expect(bubbleFor(listed([pr(3, 'failure'), pr(5, 'failure')]), { ...ctx, prevPrs: [pr(3, 'success'), pr(5, 'success')] })?.action).toBeUndefined();
  });
  it('tests.failed with a task id -> testsFailed fix pointing at the task; without one the old bubble stays', () => {
    expect(bubbleFor(notice({ taskId: 't1', runId: 'r1' }), ctx)).toEqual({
      mood: 'error',
      text: { key: 'lumi.bubble.testsFailedTask', params: { title: 'Login' } },
      target: { type: 'task', taskId: 't1' },
      kind: 'testsFailed',
      action: { kind: 'fix', fix: { kind: 'testsFailed', taskId: 't1' } },
    });
    expect(bubbleFor(notice(), ctx)).toEqual({ mood: 'error', text: { key: 'lumi.bubble.testsFailed' }, kind: 'testsFailed' });
  });
  it('a task falling back from running to todo after a failed run -> taskFailed fix', () => {
    const b = bubbleFor(toTodo, { ...ctx, tasks: [running], runs: [run('failed')] });
    expect(b).toEqual({
      mood: 'error',
      text: { key: 'lumi.bubble.taskFailed', params: { title: 'Login' } },
      target: { type: 'task', taskId: 't1' },
      kind: 'workflowFinished',
      action: { kind: 'fix', fix: { kind: 'taskFailed', taskId: 't1' } },
    });
  });
  it('a cancelled run, an Arena contender, a task not running before or another status gives no task bubble', () => {
    expect(bubbleFor(toTodo, { ...ctx, tasks: [running], runs: [run('cancelled')] })).toBeUndefined();
    expect(bubbleFor(toTodo, { ...ctx, tasks: [running], runs: [run('failed', { arenaId: 'a' })] })).toBeUndefined();
    expect(bubbleFor(toTodo, { ...ctx, tasks: [{ ...(running as object), status: 'todo' } as never], runs: [run('failed')] })).toBeUndefined();
    expect(bubbleFor(ev({ t: 'task.updated', task: { id: 't1', status: 'review' } }), { ...ctx, tasks: [running], runs: [run('failed')] })).toBeUndefined();
    expect(bubbleFor(toTodo, { ...ctx, tasks: [running], runs: [] })).toBeUndefined();
  });
  it('a PR conflicting now whose last known state was MERGEABLE -> conflict fix with the PR', () => {
    const b = bubbleFor(listed([mergeable(4, 'CONFLICTING')]), { ...ctx, mergeable: { 4: 'MERGEABLE' } });
    expect(b).toEqual({ mood: 'error', text: { key: 'lumi.bubble.prConflict', params: { n: 4 } }, target: { type: 'pr', number: 4 }, kind: 'prOrCi', action: { kind: 'fix', fix: { kind: 'conflict', pr: 4 } } });
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING', 'CLOSED')]), { ...ctx, mergeable: { 4: 'MERGEABLE' } })).toBeUndefined();
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING')]), { ...ctx, mergeable: { 4: 'CONFLICTING' } })).toBeUndefined();
  });
  it('MERGEABLE -> UNKNOWN -> CONFLICTING bubbles: UNKNOWN does not overwrite the known state', () => {
    let known = knownMergeable({}, [mergeable(4, 'MERGEABLE')]);
    expect(bubbleFor(listed([mergeable(4, 'UNKNOWN')]), { ...ctx, mergeable: known })).toBeUndefined();
    known = knownMergeable(known, [mergeable(4, 'UNKNOWN')]);
    expect(known).toEqual({ 4: 'MERGEABLE' });
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING')]), { ...ctx, mergeable: known })?.action).toEqual({ kind: 'fix', fix: { kind: 'conflict', pr: 4 } });
  });
  it('baseline: no conflict bubble on the first list, for a new PR, or for a PR already conflicting at start', () => {
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING')]), ctx)).toBeUndefined();
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING')]), { ...ctx, mergeable: {} })).toBeUndefined();
    expect(bubbleFor(listed([mergeable(9, 'CONFLICTING')]), { ...ctx, mergeable: { 4: 'MERGEABLE' } })).toBeUndefined();
    // Already conflicting at start: first seen CONFLICTING, then UNKNOWN, then CONFLICTING again.
    let known = knownMergeable({}, [mergeable(4, 'CONFLICTING')]);
    known = knownMergeable(known, [mergeable(4, 'UNKNOWN')]);
    expect(bubbleFor(listed([mergeable(4, 'CONFLICTING')]), { ...ctx, mergeable: known })).toBeUndefined();
    // First seen UNKNOWN: still no known state, so no bubble.
    expect(bubbleFor(listed([mergeable(5, 'CONFLICTING')]), { ...ctx, mergeable: knownMergeable({}, [mergeable(5, 'UNKNOWN')]) })).toBeUndefined();
  });
  it('knownMergeable keeps the same reference when nothing changes', () => {
    const known = { 4: 'MERGEABLE' } as const;
    expect(knownMergeable(known, [mergeable(4, 'MERGEABLE'), mergeable(5, 'UNKNOWN'), { number: 6 } as never])).toBe(known);
    expect(knownMergeable(known, [mergeable(4, 'CONFLICTING')])).toEqual({ 4: 'CONFLICTING' });
  });
  it('pr.detailed revealing a conflict first also bubbles', () => {
    const detailed = (m: string) => ev({ t: 'pr.detailed', detail: mergeable(4, m), updatedAt: '' });
    expect(bubbleFor(detailed('CONFLICTING'), { ...ctx, mergeable: { 4: 'MERGEABLE' } })?.action).toEqual({ kind: 'fix', fix: { kind: 'conflict', pr: 4 } });
    expect(bubbleFor(detailed('CONFLICTING'), ctx)).toBeUndefined();
    expect(bubbleFor(detailed('MERGEABLE'), { ...ctx, mergeable: { 4: 'MERGEABLE' } })).toBeUndefined();
  });
  it('several newly conflicting PRs -> one summary without action', () => {
    const b = bubbleFor(listed([mergeable(4, 'CONFLICTING'), mergeable(6, 'CONFLICTING')]), { ...ctx, mergeable: { 4: 'MERGEABLE', 6: 'MERGEABLE' } });
    expect(b).toEqual({ mood: 'error', text: { key: 'lumi.bubble.prConflictMany', params: { count: 2 } }, target: { type: 'pr', number: 4 }, kind: 'prOrCi' });
  });
  it('a task merge that clashed (task.diff with conflicts) -> conflict fix with the task', () => {
    const b = bubbleFor(ev({ t: 'task.diff', diff: { taskId: 't1', available: true, files: [], conflicts: ['a.ts'] } }), ctx);
    expect(b).toEqual({ mood: 'error', text: { key: 'lumi.bubble.taskConflict', params: { title: 'Login' } }, target: { type: 'task', taskId: 't1' }, kind: 'workflowFinished', action: { kind: 'fix', fix: { kind: 'conflict', taskId: 't1' } } });
    expect(bubbleFor(ev({ t: 'task.diff', diff: { taskId: 't1', available: true, files: [] } }), ctx)).toBeUndefined();
    expect(bubbleFor(ev({ t: 'task.diff', diff: { taskId: 't1', available: true, files: [], conflicts: [] } }), ctx)).toBeUndefined();
  });
  it('automation.launched -> one text per fix kind, pointing at the task, no action', () => {
    const launched = (fix: object) => bubbleFor(ev({ t: 'automation.launched', fix, taskId: 't1' }), ctx);
    expect(launched({ kind: 'ci', pr: 12 })).toEqual({ mood: 'working', text: { key: 'lumi.bubble.autoCi', params: { n: 12 } }, target: { type: 'task', taskId: 't1' }, kind: 'prOrCi' });
    expect(launched({ kind: 'conflict', pr: 12 })?.text).toEqual({ key: 'lumi.bubble.autoPrConflict', params: { n: 12 } });
    expect(launched({ kind: 'taskFailed', taskId: 't1' })).toMatchObject({ text: { key: 'lumi.bubble.autoTask', params: { title: 'Login' } }, kind: 'workflowFinished' });
    expect(launched({ kind: 'testsFailed', taskId: 't1' })).toMatchObject({ text: { key: 'lumi.bubble.autoTests', params: { title: 'Login' } }, kind: 'testsFailed' });
    expect(launched({ kind: 'conflict', taskId: 't1' })?.text).toEqual({ key: 'lumi.bubble.autoTaskConflict', params: { title: 'Login' } });
  });
  it('automation.capReached -> a bubble naming the cap; skipped and the automatic result give none', () => {
    expect(bubbleFor(ev({ t: 'automation.capReached', cap: 3 }), ctx)).toEqual({ mood: 'sleeping', text: { key: 'lumi.bubble.autoCap', params: { n: 3 } }, kind: 'quotaExhausted' });
    expect(bubbleFor(ev({ t: 'automation.skipped', fix: { kind: 'ci', pr: 1 }, reason: 'cap' }), ctx)).toBeUndefined();
    expect(bubbleFor(ev({ t: 'automation.result', fix: { kind: 'ci', pr: 1 }, ok: true, taskId: 't1', auto: true }), ctx)).toBeUndefined();
    expect(LUMI_EVENT_TYPES.has('automation.skipped')).toBe(false);
    expect(LUMI_EVENT_TYPES.has('automation.result')).toBe(false);
  });
  it('automation events from another repo give no bubble', () => {
    const other = { ...ctx, repoPath: '/a' };
    expect(bubbleFor(ev({ t: 'automation.launched', fix: { kind: 'ci', pr: 1 }, taskId: 't1', repoPath: '/b' }), other)).toBeUndefined();
    expect(bubbleFor(ev({ t: 'automation.capReached', cap: 3, repoPath: '/b' }), other)).toBeUndefined();
    expect(bubbleFor(ev({ t: 'automation.launched', fix: { kind: 'ci', pr: 1 }, taskId: 't1', repoPath: '/a' }), other)).toBeDefined();
  });
  it('the new bubbles respect their preference', () => {
    expect(bubbleFor(notice({ taskId: 't1' }), { ...ctx, prefs: { testsFailed: false } })).toBeUndefined();
    expect(bubbleFor(toTodo, { ...ctx, tasks: [running], runs: [run('failed')], prefs: { workflowFinished: false } })).toBeUndefined();
    expect(bubbleFor(ev({ t: 'automation.launched', fix: { kind: 'ci', pr: 1 }, taskId: 't1' }), { ...ctx, prefs: { prOrCi: false } })).toBeUndefined();
  });
});

describe('fix results', () => {
  type R = Parameters<typeof fixResultBubble>[0];
  const ci = { kind: 'ci', pr: 3, runId: '9' } as const;
  const res = (extra: Partial<R>): R => ({ t: 'automation.result', fix: ci, ok: false, ...extra }) as R;
  const msg = (code: string) => ({ code, params: {}, message: `m:${code}` }) as never;
  const err: LumiBubble = { id: 1, mood: 'error', text: 'ci', kind: 'prOrCi', at: 0, target: { type: 'pr', number: 3 }, action: { kind: 'fix', fix: ci, state: 'sending' } };

  it('ok with an agent started -> "on its way", happy, pointing at the task', () => {
    expect(fixResultBubble(res({ ok: true, taskId: 't9', message: msg('automation.started') }), 'prOrCi')).toEqual({ mood: 'success', text: { key: 'lumi.fix.onTheWay' }, target: { type: 'task', taskId: 't9' }, kind: 'prOrCi' });
    expect(fixResultBubble(res({ ok: true, taskId: 't9', message: msg('automation.startedLocalHead') }), 'prOrCi').text).toEqual({ key: 'lumi.fix.onTheWay' });
  });
  it('ok with nothing to fix -> the core message', () => {
    const m = msg('automation.prMergesClean');
    expect(fixResultBubble(res({ ok: true, taskId: 't9', message: m }), 'prOrCi')).toMatchObject({ mood: 'success', text: { msg: m, fallback: 'm:automation.prMergesClean' } });
  });
  it('duplicate -> "already on it", pointing at the task when known', () => {
    expect(fixResultBubble(res({ reason: 'duplicate', taskId: 't9', message: msg('automation.duplicate') }), 'prOrCi')).toEqual({ mood: 'working', text: { key: 'lumi.fix.duplicate' }, target: { type: 'task', taskId: 't9' }, kind: 'prOrCi' });
    expect(fixResultBubble(res({ reason: 'duplicate' }), 'prOrCi').target).toBeUndefined();
  });
  it('error -> the core message (or a generic one), worried', () => {
    expect(fixResultBubble(res({ reason: 'error' }), 'prOrCi')).toEqual({ mood: 'error', text: { key: 'lumi.fix.error' }, kind: 'prOrCi' });
    const m = msg('flow.taskNotFound');
    expect(fixResultBubble(res({ reason: 'error', message: m }), 'prOrCi').text).toEqual({ msg: m, fallback: 'm:flow.taskNotFound' });
  });
  it('replaces the current sending bubble in place, restarts its clock and drops the action', () => {
    const q: BubbleQueue = { current: err, shownAt: 0, queue: [] };
    const { queue, shown } = applyFixResult(q, res({ ok: true, taskId: 't9', message: msg('automation.started') }), 500, 2);
    expect(queue.current).toEqual({ id: 2, at: 500, mood: 'success', text: { key: 'lumi.fix.onTheWay' }, target: { type: 'task', taskId: 't9' }, kind: 'prOrCi' });
    expect(queue.shownAt).toBe(500);
    expect(shown).toBe(queue.current);
  });
  it('replaces a matching queued bubble too, for every reason', () => {
    for (const reason of ['duplicate', 'error'] as const) {
      const q: BubbleQueue = { queue: [{ ...err, id: 5, action: { kind: 'fix', fix: ci } }] };
      const { queue, shown } = applyFixResult(q, res({ reason }), 10, 6);
      expect(queue.queue).toHaveLength(1);
      expect(queue.queue[0]).toMatchObject({ id: 6, kind: 'prOrCi' });
      expect(queue.queue[0]!.action).toBeUndefined();
      expect(shown).toBeUndefined();
    }
  });
  it('with no matching bubble, only a launch gets a bubble of its own', () => {
    const q: BubbleQueue = { queue: [] };
    expect(applyFixResult(q, res({ ok: true, taskId: 't9', message: msg('automation.started') }), 0, 1).queue.queue).toHaveLength(1);
    expect(applyFixResult(q, res({ ok: true, message: msg('automation.prMergesClean') }), 0, 1).queue).toBe(q);
    expect(applyFixResult(q, res({ reason: 'error' }), 0, 1).queue).toBe(q);
    expect(applyFixResult(q, res({ ok: true, taskId: 't9' }), 0, 1, { prOrCi: false }).queue).toBe(q);
  });
  it('the automatic result never touches the queue', () => {
    const q: BubbleQueue = { current: err, shownAt: 0, queue: [] };
    expect(applyFixResult(q, res({ ok: true, taskId: 't9', auto: true }), 0, 1).queue).toBe(q);
  });
});
