import { describe, expect, it } from 'vitest';
import type { PrSummary } from '@hub/shared';
import { PR_SAID_KEY, PR_SAID_MAX, addPrSaid, parsePrSaid, prOpenKey, prOpenSummary, prSaidCache } from './prSummary';

const check = (id: string, conclusion: string, over: Record<string, unknown> = {}) => ({ id, name: id, status: 'completed', conclusion, ...over });
const pr = (over: Partial<PrSummary> = {}): PrSummary =>
  ({ number: 7, title: 'p', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: '', headRefOid: 'aaa', updatedAt: 'u1', checks: [check('lint', 'success')], ...over }) as PrSummary;
const red = (over: Partial<PrSummary> = {}) => pr({ checks: [check('lint', 'success'), check('test', 'failure', { runId: '9' })] as never, ...over });

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};

describe('prOpenSummary', () => {
  it('CI failed is an error with the ci fix and the failing run', () => {
    expect(prOpenSummary(red())).toEqual({
      key: 'ci:test',
      text: { key: 'lumi.screen.ciFailed', params: { n: 7 } },
      mood: 'error',
      target: { type: 'pr', number: 7 },
      action: { kind: 'fix', fix: { kind: 'ci', pr: 7, runId: '9' } },
      level: 'error',
    });
  });
  it('timed_out and action_required also fail; without a runId the fix has none', () => {
    const s = prOpenSummary(pr({ checks: [check('b', 'timed_out'), check('a', 'action_required')] as never }));
    expect(s?.key).toBe('ci:a,b');
    expect(s?.action).toEqual({ kind: 'fix', fix: { kind: 'ci', pr: 7 } });
  });
  it('CI beats a conflict; a conflict is an error with the conflict fix', () => {
    expect(prOpenSummary(red({ mergeable: 'CONFLICTING' }))?.key).toBe('ci:test');
    expect(prOpenSummary(pr({ mergeable: 'CONFLICTING', reviewDecision: 'APPROVED' }))).toEqual({
      key: 'conflict',
      text: { key: 'lumi.screen.conflict', params: { n: 7 } },
      mood: 'error',
      target: { type: 'pr', number: 7 },
      action: { kind: 'fix', fix: { kind: 'conflict', pr: 7 } },
      level: 'error',
    });
  });
  it('ready: the repo rules say CLEAN and all checks are green; info with no action', () => {
    expect(prOpenSummary(pr({ reviewDecision: 'APPROVED', mergeStateStatus: 'CLEAN' }))).toEqual({ key: 'ready', text: { key: 'lumi.screen.ready', params: { n: 7 } }, mood: 'success', target: { type: 'pr', number: 7 }, level: 'info' });
    expect(prOpenSummary(pr({ mergeStateStatus: 'HAS_HOOKS' })).key).toBe('ready');
  });
  it('never says ready unless mergeReadiness is ready (Fase 24)', () => {
    for (const mergeStateStatus of ['BEHIND', 'BLOCKED', 'DIRTY', 'DRAFT', 'UNKNOWN', 'UNSTABLE', '', undefined]) {
      for (const isDraft of [false, true]) {
        const s = prOpenSummary(pr({ reviewDecision: 'APPROVED', mergeStateStatus, isDraft }));
        expect(s.key).not.toBe('ready');
        expect((s.text as { key: string }).key).not.toBe('lumi.screen.ready');
      }
    }
    expect(prOpenSummary(pr({ isDraft: true, mergeStateStatus: 'CLEAN' })).key).not.toBe('ready');
  });
  it('behind asks to update against the base branch', () => {
    expect(prOpenSummary(pr({ mergeStateStatus: 'BEHIND', baseRefName: 'staging', reviewDecision: 'APPROVED' }))).toEqual({
      key: 'behind',
      text: { key: 'lumi.screen.behind', params: { n: 7, base: 'staging' } },
      mood: 'idle',
      target: { type: 'pr', number: 7 },
      level: 'info',
    });
  });
  it('a draft with green checks says it can be marked ready; without checks it is just a draft', () => {
    expect(prOpenSummary(pr({ isDraft: true })).text).toEqual({ key: 'lumi.screen.draftGreen', params: { n: 7 } });
    expect(prOpenSummary(pr({ mergeStateStatus: 'DRAFT' })).key).toBe('draftGreen');
    expect(prOpenSummary(pr({ isDraft: true, checks: [] })).key).toBe('draft');
  });
  it('blocked gives the reason: approval or required checks', () => {
    expect(prOpenSummary(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' })).text).toEqual({ key: 'lumi.screen.blockedReview', params: { n: 7 } });
    expect(prOpenSummary(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'APPROVED' })).text).toEqual({ key: 'lumi.screen.blockedChecks', params: { n: 7 } });
  });
  it('a draft with conflicts still offers the conflict fix', () => {
    expect(prOpenSummary(pr({ isDraft: true, mergeable: 'CONFLICTING' })).key).toBe('conflict');
    expect(prOpenSummary(pr({ mergeStateStatus: 'DIRTY' })).key).toBe('conflict');
  });
  it('truth table: every state says one info sentence', () => {
    const run = [check('lint', 'success'), check('test', 'pending', { status: 'in_progress' })] as never;
    const t = (p: PrSummary) => {
      const s = prOpenSummary(p);
      return [s.key, (s.text as { key: string }).key, s.level, s.mood];
    };
    expect(t(pr({ reviewDecision: 'CHANGES_REQUESTED' }))).toEqual(['changes', 'lumi.screen.changes', 'info', 'idle']);
    expect(t(pr({ reviewDecision: 'APPROVED', checks: run }))).toEqual(['running', 'lumi.screen.running', 'info', 'working']);
    expect(t(pr({ isDraft: true, checks: [] }))).toEqual(['draft', 'lumi.screen.draft', 'info', 'idle']);
    expect(t(pr({ isDraft: true, reviewDecision: 'APPROVED' }))[0]).toBe('draftGreen');
    expect(t(pr())).toEqual(['review', 'lumi.screen.awaitingGreen', 'info', 'idle']);
    expect(t(pr({ reviewDecision: 'REVIEW_REQUIRED' }))[1]).toBe('lumi.screen.awaitingGreen');
    expect(t(pr({ checks: [] }))).toEqual(['review', 'lumi.screen.awaitingReview', 'info', 'idle']);
    expect(t(pr({ reviewDecision: 'APPROVED', mergeable: 'UNKNOWN' }))).toEqual(['checking', 'lumi.screen.checking', 'info', 'working']);
    expect(t(pr({ state: 'MERGED' }))).toEqual(['merged', 'lumi.screen.merged', 'info', 'idle']);
    expect(t(pr({ state: 'CLOSED' }))).toEqual(['closed', 'lumi.screen.closed', 'info', 'idle']);
    expect(prOpenSummary(pr({ state: 'CLOSED', checks: [check('x', 'failure')] as never })).key).toBe('closed');
    expect(prOpenSummary(pr({ state: 'MERGED', mergeable: 'CONFLICTING' })).key).toBe('merged');
    expect(prOpenSummary(pr({ reviewDecision: 'CHANGES_REQUESTED' })).action).toBeUndefined();
  });
});

describe('prOpenKey', () => {
  it('is repo, number, head and state; a new head or another CI state changes it', () => {
    const k = (p: PrSummary) => prOpenKey('/r', p, prOpenSummary(p));
    expect(k(red())).toBe('/r|7|aaa|ci:test');
    expect(k(red({ headRefOid: 'bbb' }))).not.toBe(k(red()));
    expect(k(pr({ checks: [check('lint', 'failure')] as never }))).not.toBe(k(red()));
    expect(k(pr({ mergeable: 'CONFLICTING' }))).toBe('/r|7|aaa|conflict');
    expect(k(pr())).toBe('/r|7|aaa|review');
    // The readiness is in the key: behind then ready speaks again on the same head.
    expect(k(pr({ mergeStateStatus: 'BEHIND' }))).toBe('/r|7|aaa|behind');
    expect(k(pr({ mergeStateStatus: 'CLEAN' }))).toBe('/r|7|aaa|ready');
    expect(k(pr({ state: 'MERGED' }))).toBe('/r|7|aaa|merged');
  });
  it('falls back to updatedAt without a head SHA', () => {
    expect(prOpenKey('/r', red({ headRefOid: '' }), prOpenSummary(red()))).toBe('/r|7|u1|ci:test');
  });
});

describe('PR said cache', () => {
  it('persists in the injected storage and survives a restart', () => {
    const st = memory();
    const a = prSaidCache(st);
    expect(a.has('k1')).toBe(false);
    a.add('k1');
    expect(JSON.parse(st.m.get(PR_SAID_KEY)!)).toEqual(['k1']);
    expect(prSaidCache(st).has('k1')).toBe(true);
  });
  it('keeps at most PR_SAID_MAX entries, dropping the oldest', () => {
    let list: string[] = [];
    for (let i = 0; i < PR_SAID_MAX + 5; i++) list = addPrSaid(list, `k${i}`);
    expect(list).toHaveLength(PR_SAID_MAX);
    expect(list[0]).toBe('k5');
    expect(addPrSaid(['a', 'b'], 'a')).toEqual(['b', 'a']);
  });
  it('reads the storage lazily, once', () => {
    const st = memory();
    let reads = 0;
    const c = prSaidCache({ getItem: (k) => (reads++, st.getItem(k)), setItem: st.setItem });
    expect(reads).toBe(0);
    c.has('x');
    c.add('y');
    c.has('y');
    expect(reads).toBe(1);
  });
  it('treats unreadable storage as empty', () => {
    expect(parsePrSaid(null)).toEqual([]);
    expect(parsePrSaid('nope')).toEqual([]);
    expect(parsePrSaid('{"a":1}')).toEqual([]);
    expect(parsePrSaid('["a",2,"b"]')).toEqual(['a', 'b']);
  });
});
