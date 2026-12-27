import { describe, expect, it } from 'vitest';
import { LUMI_BUBBLE_MS, LUMI_QUEUE_MAX, dismiss, enqueue, hasExploreBubble, pause, resume, tick, type BubbleQueue, type LumiBubble } from './lumiBubbles';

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
