import { mergeReadiness, type HubCommand, type MergeReadiness } from '@hub/shared';
import type { MessageKey } from '../../i18n';

type ReadinessKey = 'ready' | 'behind' | 'blockedReview' | 'blockedChecks' | 'draft' | 'conflicts' | 'unstable' | 'checking';

/** The readiness kind, with `blocked` split by its reason: picks the label and the Merge `title`. */
export const readinessKey = (r: MergeReadiness): ReadinessKey =>
  r.kind === 'blocked' ? (r.blockedBy === 'review' ? 'blockedReview' : 'blockedChecks') : r.kind;

// Existing badge class strings only (CSS cap): green ready, red blocked/conflicts, amber behind/unstable, grey otherwise.
const OK = 'border-gemini/30 bg-gemini/12 text-gemini';
const BAD = 'border-danger/40 bg-danger/12 text-danger';
const WARN = 'border-warning/40 bg-warning/10 text-warning';
const IDLE = 'border-line bg-surface/70 text-text-muted';
const BADGE_CLS: Record<ReadinessKey, string> = {
  ready: OK,
  behind: WARN,
  blockedReview: BAD,
  blockedChecks: BAD,
  draft: IDLE,
  conflicts: BAD,
  unstable: WARN,
  checking: IDLE,
};

/** Label for the merge badge (detail and list); `{base}` is the PR's base branch. */
export function readinessBadge(r: MergeReadiness): { labelKey: MessageKey; cls: string } {
  const k = readinessKey(r);
  return { labelKey: `prs.mergeability.${k}`, cls: BADGE_CLS[k] };
}

/** Merge button `title`: why it is off, or the warning when it merges anyway (`unstable`). None when ready. */
export function mergeTitleKey(r: MergeReadiness): MessageKey | undefined {
  const k = readinessKey(r);
  return k === 'ready' ? undefined : `prs.mergeReason.${k}`;
}

/** The command a header action (or «Volver a borrador») sends. */
export function readinessCommand(number: number, action: 'markReady' | 'updateBranch' | 'backToDraft', rebase?: boolean): HubCommand {
  if (action === 'updateBranch') return rebase ? { c: 'pr.updateBranch', number, rebase: true } : { c: 'pr.updateBranch', number };
  return action === 'backToDraft' ? { c: 'pr.ready', number, undo: true } : { c: 'pr.ready', number };
}

/** «Volver a borrador» is offered for an open PR that is not a draft (nor a `DRAFT` status). */
export function canBackToDraft(pr: Parameters<typeof mergeReadiness>[0]): boolean {
  const r = mergeReadiness(pr);
  return r !== undefined && r.kind !== 'draft';
}

/** What the header action waits on after a send: a refreshed PR with another head, draft flag or merge state. */
export const prSnapshotKey = (pr: { number: number; headRefOid?: string; isDraft: boolean; mergeStateStatus?: string }): string =>
  `${pr.number}|${pr.headRefOid ?? ''}|${pr.isDraft}|${pr.mergeStateStatus ?? ''}`;

/** The hold after a send ends when the PR's snapshot changed or a later ready/updateBranch result for it failed. */
export function holdEnds(
  hold: { key: string; seq: number },
  snapshot: string,
  last?: { seq: number; action: string; number?: number; ok: boolean },
): boolean {
  if (hold.key !== snapshot) return true;
  if (!last || last.seq <= hold.seq || last.ok) return false;
  return (last.action === 'ready' || last.action === 'updateBranch') && snapshot.startsWith(`${last.number}|`);
}
