import type { LumiMood } from '../components/lumi/types';
import type { NotificationKind } from './notifications';
import type { UiText } from './uiText';

export const LUMI_BUBBLE_MS = 5000;
export const LUMI_QUEUE_MAX = 5;
export type LumiTarget = { type: 'task'; taskId: string } | { type: 'pr'; number: number } | { type: 'quotas' };
export interface LumiBubble {
  id: number;
  mood: LumiMood;
  text: UiText;
  target?: LumiTarget;
  /** 'explore' is Lumi's first-visit narration, 'cheer' a checklist step: neither depends on notification preferences. */
  kind: NotificationKind | 'explore' | 'cheer';
  at: number;
  /** A checklist step was done: the floating Lumi throws confetti. */
  celebrate?: true;
}
export interface BubbleQueue {
  current?: LumiBubble;
  shownAt?: number;
  pausedAt?: number;
  queue: LumiBubble[];
}

export function enqueue(q: BubbleQueue, b: LumiBubble): BubbleQueue {
  const queue = [...q.queue, b];
  // Over the cap, the oldest non-explore bubbles go first so the first-visit narration survives a burst of notifications.
  while (queue.length > LUMI_QUEUE_MAX) {
    const i = queue.findIndex((x) => x.kind !== 'explore');
    queue.splice(i === -1 ? 0 : i, 1);
  }
  return { ...q, queue };
}

/** True while an 'explore' bubble is showing or waiting. */
export const hasExploreBubble = (q: BubbleQueue): boolean => q.current?.kind === 'explore' || q.queue.some((x) => x.kind === 'explore');

export function tick(q: BubbleQueue, now: number): BubbleQueue {
  if (q.pausedAt !== undefined) return q;
  if (!q.current && q.queue.length === 0) return q;
  if (q.current && q.shownAt !== undefined && now - q.shownAt < LUMI_BUBBLE_MS) return q;
  const [next, ...rest] = q.queue;
  return next ? { current: next, shownAt: now, queue: rest } : { queue: [] };
}

export function pause(q: BubbleQueue, now: number): BubbleQueue {
  return q.current && q.pausedAt === undefined ? { ...q, pausedAt: now } : q;
}

export function resume(q: BubbleQueue, now: number): BubbleQueue {
  if (q.pausedAt === undefined || q.shownAt === undefined) return q;
  const { pausedAt: _p, ...rest } = q;
  return { ...rest, shownAt: q.shownAt + (now - q.pausedAt) };
}

/** Drops the current bubble; the next one shows on the next tick. */
export function dismiss(q: BubbleQueue): BubbleQueue {
  return q.current ? { queue: q.queue } : q;
}
