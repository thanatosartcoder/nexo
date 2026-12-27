import { describe, expect, it } from 'vitest';
import { LUMI_EVENT_TYPES, bubbleFor } from './lumiEvents';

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
    expect([...LUMI_EVENT_TYPES].sort()).toEqual(['notice', 'pr.actionResult', 'pr.listed', 'routing.preview', 'switch.confirmed', 'workflow.finished']);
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
