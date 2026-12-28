import type { PrSummary } from './types';

/** Where a PR stands against the base branch's protection rules (Fase 24). */
export type MergeReadinessKind = 'ready' | 'behind' | 'blocked' | 'draft' | 'conflicts' | 'unstable' | 'checking';

export interface MergeReadiness {
  kind: MergeReadinessKind;
  /** Whether GitHub lets it merge now (`unstable` merges with a warning). */
  canMerge: boolean;
  /** The one-click fix the user can run: `gh pr ready` or `gh pr update-branch`. */
  action?: 'markReady' | 'updateBranch';
  /** Why a `blocked` PR cannot merge: a missing or rejected review, or else required checks. */
  blockedBy?: 'review' | 'checks';
}

/**
 * Reads GitHub's `mergeStateStatus`, which already applies branch protection (required checks, approvals, up to
 * date). A draft always wins; anything unknown or missing is `checking`, never assumed ready. `undefined` when the
 * PR is not open.
 */
export function mergeReadiness(
  pr: Pick<PrSummary, 'state' | 'isDraft' | 'mergeable' | 'mergeStateStatus' | 'reviewDecision'>,
): MergeReadiness | undefined {
  if (pr.state !== 'OPEN') return undefined;
  const status = (pr.mergeStateStatus ?? '').toUpperCase();
  if (pr.isDraft || status === 'DRAFT') return { kind: 'draft', canMerge: false, action: 'markReady' };
  if (status === 'DIRTY' || pr.mergeable === 'CONFLICTING') return { kind: 'conflicts', canMerge: false };
  switch (status) {
    case 'BEHIND':
      return { kind: 'behind', canMerge: false, action: 'updateBranch' };
    case 'BLOCKED': {
      const review = pr.reviewDecision === 'REVIEW_REQUIRED' || pr.reviewDecision === 'CHANGES_REQUESTED';
      return { kind: 'blocked', canMerge: false, blockedBy: review ? 'review' : 'checks' };
    }
    case 'UNSTABLE':
      return { kind: 'unstable', canMerge: true };
    case 'CLEAN':
    case 'HAS_HOOKS':
      return { kind: 'ready', canMerge: true };
    default:
      return { kind: 'checking', canMerge: false };
  }
}
