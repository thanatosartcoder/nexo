import type { HubEvent, NotificationPrefs, PrSummary, RoutePreview, Task } from '@hub/shared';
import { allChainsExhausted } from './lumi';
import type { LumiBubble } from './lumiBubbles';
import type { SwitchProposal } from './store';
import type { UiText } from './uiText';

export interface LumiEventContext {
  tasks: Task[];
  prevPrs: PrSummary[];
  prevExhausted: boolean;
  preview?: RoutePreview[];
  prefs?: NotificationPrefs;
  proposal?: SwitchProposal;
}

// Same predicate as the PR CI badge in IconRail.
const FAILED = new Set(['failure', 'timed_out', 'action_required']);
const hasFailedCheck = (pr: PrSummary): boolean => pr.checks.some((c) => !!c.conclusion && FAILED.has(c.conclusion));

/** Event types that can produce a bubble: the store skips building the context for anything else. */
export const LUMI_EVENT_TYPES: ReadonlySet<HubEvent['t']> = new Set<HubEvent['t']>([
  'workflow.finished',
  'notice',
  'switch.confirmed',
  'routing.preview',
  'pr.actionResult',
  'pr.listed',
]);

export function bubbleFor(e: HubEvent, ctx: LumiEventContext): Omit<LumiBubble, 'id' | 'at'> | undefined {
  const b = build(e, ctx);
  // 'explore' and 'cheer' bubbles never come through here, and would not depend on the preferences anyway.
  if (b && b.kind !== 'explore' && b.kind !== 'cheer' && ctx.prefs?.[b.kind] === false) return undefined;
  return b;
}

function build(e: HubEvent, ctx: LumiEventContext): Omit<LumiBubble, 'id' | 'at'> | undefined {
  switch (e.t) {
    case 'workflow.finished': {
      const title = ctx.tasks.find((t) => t.id === e.taskId)?.title ?? e.slug;
      return { mood: 'success', text: { key: 'lumi.bubble.readyForReview', params: { title } }, target: { type: 'task', taskId: e.taskId }, kind: 'workflowFinished' };
    }
    case 'notice':
      // The notice carries no task id or title, so the bubble has no target.
      // A notice forwarded from another repo keeps its toast, which shows the [repo] prefix.
      if (e.repo) return undefined;
      return e.msg.code === 'tests.failed' ? { mood: 'error', text: { key: 'lumi.bubble.testsFailed' }, kind: 'testsFailed' } : undefined;
    case 'switch.confirmed': {
      const model = ctx.proposal?.to.label;
      const text: UiText = model ? { key: 'lumi.bubble.switched', params: { model } } : { key: 'lumi.bubble.switchedPlain' };
      return { mood: 'working', text, target: { type: 'task', taskId: e.taskId }, kind: 'quotaExhausted' };
    }
    case 'routing.preview':
      return !ctx.prevExhausted && allChainsExhausted(e.preview)
        ? { mood: 'sleeping', text: { key: 'lumi.bubble.allExhausted' }, target: { type: 'quotas' }, kind: 'quotaExhausted' }
        : undefined;
    case 'pr.actionResult':
      return e.action === 'merge' && e.ok && e.number !== undefined
        ? { mood: 'success', text: { key: 'lumi.bubble.prMerged', params: { n: e.number } }, target: { type: 'pr', number: e.number }, kind: 'prOrCi' }
        : undefined;
    case 'pr.listed': {
      const newly = e.prs.filter((pr) => pr.state === 'OPEN' && hasFailedCheck(pr) && ctx.prevPrs.some((p) => p.number === pr.number && !hasFailedCheck(p)));
      const first = newly[0];
      if (!first) return undefined;
      const text: UiText = newly.length > 1 ? { key: 'lumi.bubble.ciFailedMany' as const, params: { count: newly.length } } : { key: 'lumi.bubble.ciFailed' as const, params: { n: first.number } };
      return { mood: 'error', text, target: { type: 'pr', number: first.number }, kind: 'prOrCi' };
    }
    default:
      return undefined;
  }
}
