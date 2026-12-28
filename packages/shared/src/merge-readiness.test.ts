import { describe, expect, it } from 'vitest';
import { mergeReadiness } from './merge-readiness';
import type { PrSummary } from './types';

type Input = Parameters<typeof mergeReadiness>[0];
const pr = (over: Partial<Input> = {}): Input => ({
  state: 'OPEN',
  isDraft: false,
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviewDecision: '',
  ...over,
});

describe('mergeReadiness', () => {
  it.each([
    ['CLEAN', { kind: 'ready', canMerge: true }],
    ['HAS_HOOKS', { kind: 'ready', canMerge: true }],
    ['UNSTABLE', { kind: 'unstable', canMerge: true }],
    ['BEHIND', { kind: 'behind', canMerge: false, action: 'updateBranch' }],
    ['BLOCKED', { kind: 'blocked', canMerge: false, blockedBy: 'checks' }],
    ['DIRTY', { kind: 'conflicts', canMerge: false }],
    ['UNKNOWN', { kind: 'checking', canMerge: false }],
    ['SOMETHING_NEW', { kind: 'checking', canMerge: false }],
  ] as const)('maps mergeStateStatus %s', (status, expected) => {
    expect(mergeReadiness(pr({ mergeStateStatus: status }))).toEqual(expected);
  });

  it('a draft wins over every status and offers markReady', () => {
    for (const status of ['CLEAN', 'HAS_HOOKS', 'UNSTABLE', 'BEHIND', 'BLOCKED', 'DIRTY', 'DRAFT', 'UNKNOWN', undefined]) {
      expect(mergeReadiness(pr({ isDraft: true, mergeStateStatus: status }))).toEqual({
        kind: 'draft',
        canMerge: false,
        action: 'markReady',
      });
    }
    expect(mergeReadiness(pr({ isDraft: true, mergeable: 'CONFLICTING' }))?.kind).toBe('draft');
  });

  it('a DRAFT status is a draft even if isDraft lags', () => {
    expect(mergeReadiness(pr({ mergeStateStatus: 'DRAFT' }))?.kind).toBe('draft');
  });

  it('BLOCKED by a required or rejected review is blocked by review', () => {
    expect(mergeReadiness(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'REVIEW_REQUIRED' }))).toEqual({
      kind: 'blocked',
      canMerge: false,
      blockedBy: 'review',
    });
    expect(mergeReadiness(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'CHANGES_REQUESTED' }))?.blockedBy).toBe('review');
    expect(mergeReadiness(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: 'APPROVED' }))?.blockedBy).toBe('checks');
    expect(mergeReadiness(pr({ mergeStateStatus: 'BLOCKED', reviewDecision: undefined }))?.blockedBy).toBe('checks');
  });

  it('mergeable CONFLICTING is conflicts whatever the status says', () => {
    for (const status of ['CLEAN', 'BEHIND', 'BLOCKED', 'UNSTABLE', 'UNKNOWN', undefined]) {
      expect(mergeReadiness(pr({ mergeable: 'CONFLICTING', mergeStateStatus: status }))).toEqual({ kind: 'conflicts', canMerge: false });
    }
  });

  it('a missing or empty status is checking, even when mergeable is MERGEABLE', () => {
    expect(mergeReadiness(pr({ mergeStateStatus: undefined }))).toEqual({ kind: 'checking', canMerge: false });
    expect(mergeReadiness(pr({ mergeStateStatus: '' }))).toEqual({ kind: 'checking', canMerge: false });
    expect(mergeReadiness(pr({ mergeStateStatus: undefined, mergeable: 'UNKNOWN' }))?.kind).toBe('checking');
  });

  it('accepts lower-case statuses', () => {
    expect(mergeReadiness(pr({ mergeStateStatus: 'behind' }))?.kind).toBe('behind');
  });

  it('is undefined when the PR is not open', () => {
    expect(mergeReadiness(pr({ state: 'MERGED' }))).toBeUndefined();
    expect(mergeReadiness(pr({ state: 'CLOSED', isDraft: true }))).toBeUndefined();
  });

  it('takes a full PrSummary', () => {
    const full = { ...pr(), number: 1, title: 't', url: 'u', author: 'a', headRefName: 'h', baseRefName: 'b', headRefOid: 'o', additions: 0, deletions: 0, changedFiles: 0, labels: [], reviewRequests: [], updatedAt: '', checks: [] } satisfies PrSummary;
    expect(mergeReadiness(full)?.kind).toBe('ready');
  });
});
