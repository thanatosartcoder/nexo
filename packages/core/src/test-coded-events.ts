import { afterEach, expect } from 'vitest';
import { MSG_EN, type HubEvent } from '@hub/shared';

/** Event types that carry text for the person: their text travels only as a coded `msg`. */
const TEXT_EVENTS = new Set<HubEvent['t']>(['notice', 'error', 'pr.actionResult', 'pr.detailError']);

const violations: string[] = [];

/** Problems with one event's text: no `msg`, an unknown code, or a leftover legacy `message` field. */
export function codedTextProblems(e: HubEvent): string[] {
  if (!TEXT_EVENTS.has(e.t)) return [];
  const out: string[] = [];
  const m = (e as { msg?: { code?: unknown; message?: unknown } }).msg;
  if (!m || typeof m.code !== 'string') out.push(`${e.t}: no msg`);
  else {
    if (!Object.hasOwn(MSG_EN, m.code)) out.push(`${e.t}: unknown code ${m.code}`);
    if (typeof m.message !== 'string') out.push(`${e.t}: msg without English message`);
  }
  if (Object.hasOwn(e, 'message')) out.push(`${e.t}: legacy message field`);
  return out;
}

/**
 * Event listener wrapper for tests: records text events without a valid coded `msg`.
 * Records instead of throwing, so a bad event can't be swallowed by the emitter's own try/catch.
 */
export function coded(e: HubEvent): HubEvent {
  violations.push(...codedTextProblems(e));
  return e;
}

afterEach(() => {
  const found = violations.splice(0);
  expect(found, 'every text event carries a msg whose code is a MsgCode').toEqual([]);
});
