import { describe, expect, it } from 'vitest';
import { LUMI_BUBBLE_MS, LUMI_QUEUE_MAX, LUMI_COVER_MAX, LUMI_COVER_MS, LUMI_SEND_HOLD_MS, bubbleClickIgnored, coverFix, dismiss, enqueue, hasErrorOfFamily, hasExploreBubble, hasFixBubble, pause, placeBubble, replaceFixBubble, resume, sameFix, setFixState, tick, type BubbleQueue, type LumiBubble } from './lumiBubbles';
import type { FixRef } from '@hub/shared';

const b = (id: number): LumiBubble => ({ id, mood: 'success', text: `b${id}`, kind: 'workflowFinished', at: 0 });
const empty: BubbleQueue = { queue: [] };

describe('bubble queue', () => {
  it('shows one at a time, in order, for LUMI_BUBBLE_MS', () => {
    let q = enqueue(enqueue(empty, b(1)), b(2));
    q = tick(q, 0);
    expect(q.current?.id).toBe(1);
    q = tick(q, LUMI_BUBBLE_MS - 1);
    expect(q.current?.id).toBe(1);
    q = tick(q, LUMI_BUBBLE_MS);
    expect(q.current?.id).toBe(2);
    q = tick(q, 2 * LUMI_BUBBLE_MS);
    expect(q.current).toBeUndefined();
  });
  it('pauses while hovered', () => {
    let q = tick(enqueue(empty, b(1)), 0);
    q = pause(q, 1000);
    q = tick(q, 9000);
    expect(q.current?.id).toBe(1);
    q = resume(q, 9000);
    q = tick(q, 9000 + LUMI_BUBBLE_MS - 1000 - 1);
    expect(q.current?.id).toBe(1);
    q = tick(q, 9000 + LUMI_BUBBLE_MS - 1000);
    expect(q.current).toBeUndefined();
  });
  it('keeps at most LUMI_QUEUE_MAX waiting, dropping the oldest', () => {
    let q: BubbleQueue = empty;
    for (let i = 1; i <= LUMI_QUEUE_MAX + 2; i++) q = enqueue(q, b(i));
    expect(q.queue.map((x) => x.id)).toEqual([3, 4, 5, 6, 7]);
  });
  it('over the cap, evicts non-explore bubbles before explore ones', () => {
    const ex = (id: number): LumiBubble => ({ ...b(id), kind: 'explore' });
    let q: BubbleQueue = empty;
    for (let i = 1; i <= 3; i++) q = enqueue(q, ex(i));
    for (let i = 4; i <= 8; i++) q = enqueue(q, b(i));
    expect(q.queue.map((x) => x.id)).toEqual([1, 2, 3, 7, 8]);
    for (let i = 9; i <= 10; i++) q = enqueue(q, ex(i));
    expect(q.queue.map((x) => x.id)).toEqual([1, 2, 3, 9, 10]);
    q = enqueue(q, ex(11));
    expect(q.queue.map((x) => x.id)).toEqual([2, 3, 9, 10, 11]);
  });
  it('hasExploreBubble sees the current and the queued ones', () => {
    expect(hasExploreBubble(empty)).toBe(false);
    expect(hasExploreBubble({ queue: [b(1)] })).toBe(false);
    expect(hasExploreBubble({ queue: [{ ...b(1), kind: 'explore' }] })).toBe(true);
    expect(hasExploreBubble({ current: { ...b(1), kind: 'explore' }, queue: [] })).toBe(true);
  });
  it('resume without pause returns the same queue', () => {
    const q = tick(enqueue(empty, b(1)), 0);
    expect(resume(q, 100)).toBe(q);
  });
  it('tick while paused keeps current even after its time', () => {
    const q = tick(pause(tick(enqueue(enqueue(empty, b(1)), b(2)), 0), 10), 10 * LUMI_BUBBLE_MS);
    expect(q.current?.id).toBe(1);
  });
  it('enqueue while paused keeps current and pausedAt', () => {
    const q = enqueue(pause(tick(enqueue(empty, b(1)), 0), 10), b(2));
    expect(q.current?.id).toBe(1);
    expect(q.pausedAt).toBe(10);
    expect(q.queue.map((x) => x.id)).toEqual([2]);
  });
  it('tick on an empty queue returns the same reference', () => {
    const q: BubbleQueue = { queue: [] };
    expect(tick(q, 1000)).toBe(q);
  });
  it('dismiss drops the current bubble, keeps the queue and shows the next on the next tick', () => {
    let q = pause(tick(enqueue(enqueue(empty, b(1)), b(2)), 0), 100);
    q = dismiss(q);
    expect(q).toEqual({ queue: [b(2)] });
    expect(tick(q, 200).current?.id).toBe(2);
  });
  it('dismiss with nothing showing keeps the same reference', () => {
    const q = enqueue(empty, b(1));
    expect(dismiss(q)).toBe(q);
  });
});

describe('fix bubbles (Fase 22)', () => {
  const withFix = (id: number, fix: FixRef): LumiBubble => ({ ...b(id), mood: 'error', action: { kind: 'fix', fix } });

  it('sameFix compares kind and task, or PR (and the CI run when both have one)', () => {
    expect(sameFix({ kind: 'ci', pr: 1 }, { kind: 'ci', pr: 1, runId: '5' })).toBe(true);
    expect(sameFix({ kind: 'ci', pr: 1, runId: '5' }, { kind: 'ci', pr: 1, runId: '5' })).toBe(true);
    expect(sameFix({ kind: 'ci', pr: 1, runId: '5' }, { kind: 'ci', pr: 1, runId: '6' })).toBe(false);
    expect(sameFix({ kind: 'ci', pr: 1 }, { kind: 'ci', pr: 2 })).toBe(false);
    expect(sameFix({ kind: 'ci', pr: 1 }, { kind: 'conflict', pr: 1 })).toBe(false);
    expect(sameFix({ kind: 'conflict', pr: 1 }, { kind: 'conflict', taskId: 't1' })).toBe(false);
    expect(sameFix({ kind: 'conflict', taskId: 't1' }, { kind: 'conflict', taskId: 't1' })).toBe(true);
    expect(sameFix({ kind: 'taskFailed', taskId: 't1' }, { kind: 'taskFailed', taskId: 't2' })).toBe(false);
    expect(sameFix({ kind: 'taskFailed', taskId: 't1' }, { kind: 'testsFailed', taskId: 't1' })).toBe(false);
  });
  it('never queues a second error bubble for the same fix, current or queued', () => {
    const fix: FixRef = { kind: 'conflict', pr: 4 };
    let q = placeBubble(empty, withFix(1, fix), 0);
    q = placeBubble(q, withFix(2, fix), 0);
    expect(q.queue.map((x) => x.id)).toEqual([1]);
    q = tick(q, 0);
    expect(placeBubble(q, withFix(3, fix), 0)).toBe(q);
    // Another fix, or a bubble without action, still queues.
    expect(placeBubble(q, withFix(4, { kind: 'conflict', pr: 5 }), 0).queue).toHaveLength(1);
    expect(placeBubble(q, b(5), 0).queue).toHaveLength(1);
  });
  it('a failed task whose tests failed already has its bubble', () => {
    const q = placeBubble(empty, withFix(1, { kind: 'testsFailed', taskId: 't1' }), 0);
    expect(hasFixBubble(q, { kind: 'taskFailed', taskId: 't1' })).toBe(true);
    expect(hasFixBubble(q, { kind: 'taskFailed', taskId: 't2' })).toBe(false);
  });
  it('replaces a fix bubble in place (current or queued), or enqueues when none matches', () => {
    const fix: FixRef = { kind: 'ci', pr: 3 };
    const next = b(9);
    let q = tick(enqueue(enqueue(empty, withFix(1, fix)), b(2)), 0);
    const r = replaceFixBubble(q, fix, next, 100)!;
    expect(r.current).toBe(next);
    expect(r.shownAt).toBe(100);
    expect(r.queue.map((x) => x.id)).toEqual([2]);
    q = enqueue(enqueue(empty, b(1)), withFix(2, fix));
    expect(replaceFixBubble(q, fix, next, 0)!.queue.map((x) => x.id)).toEqual([1, 9]);
    expect(replaceFixBubble(q, { kind: 'ci', pr: 4 }, next, 0)).toBeUndefined();
    expect(placeBubble(q, next, 0, { kind: 'ci', pr: 4 }).queue.map((x) => x.id)).toEqual([1, 2, 9]);
    expect(placeBubble(q, next, 0, fix).queue.map((x) => x.id)).toEqual([1, 9]);
  });
  it('a sending bubble holds past its lifetime until the result, then leaves after the hold', () => {
    let q = tick(enqueue(enqueue(empty, withFix(1, { kind: 'ci', pr: 3 })), b(2)), 0);
    q = setFixState(q, 1, 'sending', 1000);
    expect(q.current?.action?.state).toBe('sending');
    expect(q.shownAt).toBe(1000);
    expect(tick(q, 1000 + LUMI_BUBBLE_MS * 3).current?.id).toBe(1);
    expect(tick(q, 1000 + LUMI_SEND_HOLD_MS).current?.id).toBe(2);
    // Only the current bubble with that id changes.
    expect(setFixState(q, 2, 'sending', 0)).toBe(q);
  });
  it("'screen' bubbles can be evicted like any non-explore bubble", () => {
    let q: BubbleQueue = enqueue(empty, { ...b(0), kind: 'screen' });
    for (let i = 1; i <= LUMI_QUEUE_MAX; i++) q = enqueue(q, b(i));
    expect(q.queue.some((x) => x.kind === 'screen')).toBe(false);
  });
  it('an error already covered by a recent automatic launch is not queued (launch before the PR list)', () => {
    const covered = coverFix([], { kind: 'ci', pr: 5, runId: '7' }, 1000);
    const err = withFix(1, { kind: 'ci', pr: 5, runId: '7' });
    expect(placeBubble(empty, err, 2000, undefined, covered)).toBe(empty);
    expect(hasFixBubble(empty, { kind: 'ci', pr: 5 }, covered, 2000)).toBe(true);
    // Another error, or the same one once the cover expired, is offered.
    expect(placeBubble(empty, withFix(2, { kind: 'ci', pr: 6 }), 2000, undefined, covered).queue).toHaveLength(1);
    expect(placeBubble(empty, err, 1000 + LUMI_COVER_MS, undefined, covered).queue).toHaveLength(1);
  });
  it('coverFix keeps the newest LUMI_COVER_MAX and drops expired ones', () => {
    let list = coverFix([], { kind: 'conflict', pr: 0 }, 0);
    for (let i = 1; i <= LUMI_COVER_MAX + 5; i++) list = coverFix(list, { kind: 'conflict', pr: i }, i);
    expect(list).toHaveLength(LUMI_COVER_MAX);
    expect(list[0]!.fix).toEqual({ kind: 'conflict', pr: LUMI_COVER_MAX + 5 });
    expect(coverFix(list, { kind: 'conflict', pr: 99 }, LUMI_COVER_MS + 1000)).toHaveLength(1);
  });
  it("'failed' sets the text and restarts the clock, so the bubble stays its full lifetime", () => {
    let q = tick(enqueue(empty, withFix(1, { kind: 'ci', pr: 3 })), 0);
    q = setFixState(q, 1, 'failed', 4000, { key: 'lumi.fix.sendFailed' });
    expect(q.current).toMatchObject({ text: { key: 'lumi.fix.sendFailed' }, action: { state: 'failed' } });
    expect(q.shownAt).toBe(4000);
    expect(tick(q, 4000 + LUMI_BUBBLE_MS - 1).current?.id).toBe(1);
    expect(tick(q, 4000 + LUMI_BUBBLE_MS).current).toBeUndefined();
  });
  it('the bubble click is ignored on its action button and while sending', () => {
    const fix: FixRef = { kind: 'ci', pr: 3 };
    const onButton = { closest: (sel: string) => (sel === '[data-lumi-action]' ? {} : null) };
    const onText = { closest: () => null };
    expect(bubbleClickIgnored(onButton, withFix(1, fix))).toBe(true);
    expect(bubbleClickIgnored(onText, withFix(1, fix))).toBe(false);
    expect(bubbleClickIgnored(onText, { ...withFix(1, fix), action: { kind: 'fix', fix, state: 'sending' } })).toBe(true);
    expect(bubbleClickIgnored(null, b(2))).toBe(false);
  });
});

describe('hasErrorOfFamily', () => {
  const b = (kind: LumiBubble['kind'], mood: LumiBubble['mood'], id = 1): LumiBubble => ({ id, at: 0, kind, mood, text: 'x' });
  it('finds an error event bubble of the family, current or queued', () => {
    expect(hasErrorOfFamily({ current: b('testsFailed', 'error'), shownAt: 0, queue: [] }, 'tasks')).toBe(true);
    expect(hasErrorOfFamily({ queue: [b('testsFailed', 'error')] }, 'tasks')).toBe(true);
    expect(hasErrorOfFamily({ queue: [b('workflowFinished', 'error')] }, 'tasks')).toBe(true);
  });
  it('ignores other families, non-error moods and screen bubbles', () => {
    expect(hasErrorOfFamily({ queue: [b('prOrCi', 'error')] }, 'tasks')).toBe(false);
    expect(hasErrorOfFamily({ queue: [b('prOrCi', 'success'), b('workflowFinished', 'success')] }, 'tasks')).toBe(false);
    expect(hasErrorOfFamily({ queue: [b('screen', 'error')] }, 'tasks')).toBe(false);
    expect(hasErrorOfFamily({ queue: [] }, 'tasks')).toBe(false);
  });
});
