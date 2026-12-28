import type { FixRef } from '@hub/shared';
import type { LumiMood } from '../components/lumi/types';
import type { NotificationKind } from './notifications';
import type { UiText } from './uiText';

export const LUMI_BUBBLE_MS = 5000;
export const LUMI_QUEUE_MAX = 5;
/** How long a bubble whose fix is being sent waits for its `automation.result` before it leaves anyway. */
export const LUMI_SEND_HOLD_MS = 60_000;
export type LumiTarget = { type: 'task'; taskId: string } | { type: 'pr'; number: number } | { type: 'quotas' };
/**
 * 'explore' is Lumi's first-visit narration, 'cheer' a checklist step, 'screen' a per-screen summary (Fase 22):
 * none of them depends on notification preferences. Only 'explore' survives a full queue.
 */
export type LumiBubbleKind = NotificationKind | 'explore' | 'cheer' | 'screen';
/** "Send to an agent" on an error bubble: the button sends `automation.fix` and the bubble waits for the result. */
export interface LumiFixAction {
  kind: 'fix';
  fix: FixRef;
  /** 'sending' holds the bubble until the result replaces it; 'failed' means the command could not be sent. 'sent' is reserved. */
  state?: 'sending' | 'sent' | 'failed';
}
export interface LumiBubble {
  id: number;
  mood: LumiMood;
  text: UiText;
  target?: LumiTarget;
  kind: LumiBubbleKind;
  at: number;
  /** A checklist step was done: the floating Lumi throws confetti. */
  celebrate?: true;
  action?: LumiFixAction;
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
  // A fix on its way stays until its result replaces it (or the hold runs out, should the core never answer).
  if (q.current?.action?.state === 'sending' && q.shownAt !== undefined && now - q.shownAt < LUMI_SEND_HOLD_MS) return q;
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

/** Same error: same kind and same task, or same PR (and the same CI run when both name one). */
export function sameFix(a: FixRef, b: FixRef): boolean {
  if (a.kind !== b.kind) return false;
  if ('taskId' in a || 'taskId' in b) return 'taskId' in a && 'taskId' in b && a.taskId === b.taskId;
  if (a.pr !== b.pr) return false;
  return !(a.kind === 'ci' && b.kind === 'ci' && a.runId && b.runId && a.runId !== b.runId);
}

const all = (q: BubbleQueue): LumiBubble[] => (q.current ? [q.current, ...q.queue] : q.queue);

/**
 * An error bubble for this fix is already showing or waiting. A failed task whose tests failed already has its
 * `testsFailed` bubble (the notice comes first), so it counts as the same error.
 */
export function hasFixBubble(q: BubbleQueue, fix: FixRef): boolean {
  return all(q).some((b) => {
    const f = b.action?.fix;
    if (!f) return false;
    if (sameFix(f, fix)) return true;
    return fix.kind === 'taskFailed' && f.kind === 'testsFailed' && f.taskId === fix.taskId;
  });
}

/**
 * Replaces the bubble whose action is this fix, current or queued, with `next`. A replaced current bubble starts its
 * normal lifetime now. Undefined when no bubble has this fix.
 */
export function replaceFixBubble(q: BubbleQueue, fix: FixRef, next: LumiBubble, now: number): BubbleQueue | undefined {
  const hit = (b: LumiBubble) => !!b.action && sameFix(b.action.fix, fix);
  if (q.current && hit(q.current)) return { ...q, current: next, shownAt: now, ...(q.pausedAt !== undefined ? { pausedAt: now } : {}) };
  const i = q.queue.findIndex(hit);
  if (i === -1) return undefined;
  const queue = [...q.queue];
  queue[i] = next;
  return { ...q, queue };
}

/** Enqueues a bubble, unless it repeats an error bubble already there; `replaces` swaps that fix's bubble in place. */
export function placeBubble(q: BubbleQueue, b: LumiBubble, now: number, replaces?: FixRef): BubbleQueue {
  if (replaces) {
    const r = replaceFixBubble(q, replaces, b, now);
    if (r) return r;
  }
  if (b.action && hasFixBubble(q, b.action.fix)) return q;
  return enqueue(q, b);
}

/** Sets the current bubble's fix state; 'sending' restarts its clock so the hold counts from the click. */
export function setFixState(q: BubbleQueue, id: number, state: LumiFixAction['state'], now: number): BubbleQueue {
  const c = q.current;
  if (!c?.action || c.id !== id) return q;
  const current = { ...c, action: { ...c.action, state } };
  return state === 'sending' ? { ...q, current, shownAt: now, ...(q.pausedAt !== undefined ? { pausedAt: now } : {}) } : { ...q, current };
}
