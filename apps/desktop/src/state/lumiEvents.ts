import type { FixRef, HubEvent, NotificationPrefs, PrSummary, RoutePreview, Run, Task } from '@hub/shared';
import { allChainsExhausted } from './lumi';
import { enqueue, replaceFixBubble, sameFix, type BubbleQueue, type LumiBubble, type LumiBubbleKind } from './lumiBubbles';
import type { SwitchProposal } from './store';
import type { UiText } from './uiText';

export interface LumiEventContext {
  tasks: Task[];
  prevPrs: PrSummary[];
  prevExhausted: boolean;
  preview?: RoutePreview[];
  prefs?: NotificationPrefs;
  proposal?: SwitchProposal;
  /** Runs before this event, newest first: a task that falls back to todo is a failure only if its last run failed. */
  runs?: Run[];
  /** The repo on screen: automation events from another repo get no bubble (their task ids are not here). */
  repoPath?: string;
  /** Last known (not UNKNOWN) mergeable state per PR number, before this event. */
  mergeable?: KnownMergeable;
}

export type KnownMergeable = Readonly<Record<number, 'MERGEABLE' | 'CONFLICTING'>>;

/** Records each PR's mergeable state, skipping UNKNOWN (GitHub still computing). Same reference when nothing changed. */
export function knownMergeable(known: KnownMergeable, prs: readonly Pick<PrSummary, 'number' | 'mergeable'>[]): KnownMergeable {
  let next: Record<number, 'MERGEABLE' | 'CONFLICTING'> | undefined;
  for (const pr of prs) {
    const m = pr.mergeable;
    if ((m === 'MERGEABLE' || m === 'CONFLICTING') && known[pr.number] !== m) (next ??= { ...known })[pr.number] = m;
  }
  return next ?? known;
}

/**
 * An open PR conflicting now whose last known state was MERGEABLE. A PR never seen with a known state (first list,
 * new PR, already conflicting at start) is the baseline and does not count; UNKNOWN in between is skipped.
 */
const newConflict = (pr: PrSummary, ctx: LumiEventContext): boolean =>
  pr.state === 'OPEN' && pr.mergeable === 'CONFLICTING' && ctx.mergeable?.[pr.number] === 'MERGEABLE';
const conflictBubble = (n: number): BubbleDraft => ({
  mood: 'error',
  text: { key: 'lumi.bubble.prConflict', params: { n } },
  target: { type: 'pr', number: n },
  kind: 'prOrCi',
  action: { kind: 'fix', fix: { kind: 'conflict', pr: n } },
});

export type BubbleDraft = Omit<LumiBubble, 'id' | 'at'>;
type FixResultEvent = Extract<HubEvent, { t: 'automation.result' }>;

// Same predicate as the PR CI badge in IconRail.
const FAILED = new Set(['failure', 'timed_out', 'action_required']);
const isFailed = (c: PrSummary['checks'][number]): boolean => !!c.conclusion && FAILED.has(c.conclusion);
const hasFailedCheck = (pr: PrSummary): boolean => pr.checks.some(isFailed);
const titleOf = (ctx: LumiEventContext, taskId: string): string => ctx.tasks.find((t) => t.id === taskId)?.title ?? taskId;
const otherRepo = (repoPath: string | undefined, ctx: LumiEventContext): boolean => !!repoPath && !!ctx.repoPath && repoPath !== ctx.repoPath;
const fixAction = (fix: FixRef): LumiBubble['action'] => ({ kind: 'fix', fix });

/** The notification kind (preference) a fix's bubbles fall under: PRs, tests, or the task kind. */
export function fixBubbleKind(fix: FixRef): LumiBubbleKind {
  if ('pr' in fix) return 'prOrCi';
  return fix.kind === 'testsFailed' ? 'testsFailed' : 'workflowFinished';
}

/** Event types that can produce a bubble: the store skips building the context for anything else. */
export const LUMI_EVENT_TYPES: ReadonlySet<HubEvent['t']> = new Set<HubEvent['t']>([
  'workflow.finished',
  'notice',
  'switch.confirmed',
  'routing.preview',
  'pr.actionResult',
  'pr.listed',
  'pr.detailed',
  'task.updated',
  'task.diff',
  'automation.launched',
  'automation.capReached',
]);

export function bubbleFor(e: HubEvent, ctx: LumiEventContext): BubbleDraft | undefined {
  const b = build(e, ctx);
  return b && allowed(b, ctx.prefs) ? b : undefined;
}

// 'explore', 'cheer' and 'screen' bubbles never come through here, and would not depend on the preferences anyway.
const allowed = (b: BubbleDraft, prefs?: NotificationPrefs): boolean =>
  b.kind === 'explore' || b.kind === 'cheer' || b.kind === 'screen' || prefs?.[b.kind] !== false;

function build(e: HubEvent, ctx: LumiEventContext): BubbleDraft | undefined {
  switch (e.t) {
    case 'workflow.finished': {
      const title = ctx.tasks.find((t) => t.id === e.taskId)?.title ?? e.slug;
      return { mood: 'success', text: { key: 'lumi.bubble.readyForReview', params: { title } }, target: { type: 'task', taskId: e.taskId }, kind: 'workflowFinished' };
    }
    case 'notice': {
      // A notice forwarded from another repo keeps its toast, which shows the [repo] prefix.
      if (e.repo || e.msg.code !== 'tests.failed') return undefined;
      const taskId = e.taskId;
      // Without a task id (an older core) the bubble has no target and nothing to send.
      if (!taskId) return { mood: 'error', text: { key: 'lumi.bubble.testsFailed' }, kind: 'testsFailed' };
      const fix: FixRef = { kind: 'testsFailed', taskId };
      return { mood: 'error', text: { key: 'lumi.bubble.testsFailedTask', params: { title: titleOf(ctx, taskId) } }, target: { type: 'task', taskId }, kind: 'testsFailed', action: fixAction(fix) };
    }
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
      // CI first: one pr.listed gives one bubble, and a red CI usually matters more than a conflict.
      const newly = e.prs.filter((pr) => pr.state === 'OPEN' && hasFailedCheck(pr) && ctx.prevPrs.some((p) => p.number === pr.number && !hasFailedCheck(p)));
      const first = newly[0];
      if (first) {
        if (newly.length > 1) return { mood: 'error', text: { key: 'lumi.bubble.ciFailedMany', params: { count: newly.length } }, target: { type: 'pr', number: first.number }, kind: 'prOrCi' };
        const runId = first.checks.find((c) => isFailed(c) && c.runId)?.runId;
        const fix: FixRef = { kind: 'ci', pr: first.number, ...(runId ? { runId } : {}) };
        return { mood: 'error', text: { key: 'lumi.bubble.ciFailed', params: { n: first.number } }, target: { type: 'pr', number: first.number }, kind: 'prOrCi', action: fixAction(fix) };
      }
      const conflicting = e.prs.filter((pr) => newConflict(pr, ctx));
      const c = conflicting[0];
      if (!c) return undefined;
      if (conflicting.length > 1) return { mood: 'error', text: { key: 'lumi.bubble.prConflictMany', params: { count: conflicting.length } }, target: { type: 'pr', number: c.number }, kind: 'prOrCi' };
      return conflictBubble(c.number);
    }
    case 'pr.detailed':
      // The detail also updates the known state, so a conflict it reveals first is offered here.
      return newConflict(e.detail, ctx) ? conflictBubble(e.detail.number) : undefined;
    case 'task.updated': {
      // A run that failed for good sends its task from running back to todo (after run.updated and run.finished).
      // A cancelled run, a flow step that continues (running), a conflict run (review) or an Arena contender does not.
      const task = e.task;
      if (task.status !== 'todo' || ctx.tasks.find((t) => t.id === task.id)?.status !== 'running') return undefined;
      const last = ctx.runs?.find((r) => r.taskId === task.id);
      if (!last || last.status !== 'failed' || last.arenaId) return undefined;
      return { mood: 'error', text: { key: 'lumi.bubble.taskFailed', params: { title: task.title } }, target: { type: 'task', taskId: task.id }, kind: 'workflowFinished', action: fixAction({ kind: 'taskFailed', taskId: task.id }) };
    }
    case 'task.diff': {
      // Only a merge attempt that clashed carries conflicts.
      const { taskId, conflicts } = e.diff;
      if (!conflicts?.length) return undefined;
      return { mood: 'error', text: { key: 'lumi.bubble.taskConflict', params: { title: titleOf(ctx, taskId) } }, target: { type: 'task', taskId }, kind: 'workflowFinished', action: fixAction({ kind: 'conflict', taskId }) };
    }
    case 'automation.launched': {
      // The automatic mode's launch; its `automation.result {auto:true}` gets no bubble, so this is the only one.
      if (otherRepo(e.repoPath, ctx)) return undefined;
      return { mood: 'working', text: launchedText(e.fix, ctx), target: { type: 'task', taskId: e.taskId }, kind: fixBubbleKind(e.fix) };
    }
    case 'automation.capReached':
      if (otherRepo(e.repoPath, ctx)) return undefined;
      return { mood: 'sleeping', text: { key: 'lumi.bubble.autoCap', params: { n: e.cap } }, kind: 'quotaExhausted' };
    default:
      return undefined;
  }
}

function launchedText(fix: FixRef, ctx: LumiEventContext): UiText {
  if (fix.kind === 'ci') return { key: 'lumi.bubble.autoCi', params: { n: fix.pr } };
  if ('pr' in fix) return { key: 'lumi.bubble.autoPrConflict', params: { n: fix.pr } };
  const title = titleOf(ctx, fix.taskId);
  if (fix.kind === 'testsFailed') return { key: 'lumi.bubble.autoTests', params: { title } };
  return fix.kind === 'conflict' ? { key: 'lumi.bubble.autoTaskConflict', params: { title } } : { key: 'lumi.bubble.autoTask', params: { title } };
}

/**
 * An agent started. The event has no runId: a launch answers automation.started (or startedLocalHead), a clean merge
 * ("nothing to fix") another code.
 */
export const fixLaunched = (e: FixResultEvent): boolean => e.ok && (!e.message || e.message.code.startsWith('automation.started'));

/** What the bubble says once a fix sent from Lumi answers: the agent is on its way, or why not. Never has an action. */
export function fixResultBubble(e: FixResultEvent, kind: LumiBubbleKind): BubbleDraft {
  const m = e.message;
  const coded = (key: 'lumi.fix.cap' | 'lumi.fix.quota' | 'lumi.fix.error'): UiText => (m ? { msg: m, fallback: m.message } : { key });
  const target = e.taskId ? { target: { type: 'task' as const, taskId: e.taskId } } : {};
  if (fixLaunched(e)) return { mood: 'success', text: { key: 'lumi.fix.onTheWay' }, ...target, kind };
  // Nothing to fix (a clean merge): the core says why, e.g. automation.prMergesClean.
  if (e.ok && m) return { mood: 'success', text: { msg: m, fallback: m.message }, ...target, kind };
  if (e.reason === 'duplicate') return { mood: 'working', text: { key: 'lumi.fix.duplicate' }, ...target, kind };
  return { mood: 'error', text: coded(e.reason === 'cap' ? 'lumi.fix.cap' : e.reason === 'quota' ? 'lumi.fix.quota' : 'lumi.fix.error'), ...target, kind };
}


/**
 * A manual fix's result replaces its error bubble in place. With no such bubble left, only a launch gets a small
 * bubble of its own (if its kind is allowed). The automatic mode's result is ignored: `automation.launched` has the bubble.
 */
export function applyFixResult(
  q: BubbleQueue,
  e: FixResultEvent,
  now: number,
  id: number,
  prefs?: NotificationPrefs,
): { queue: BubbleQueue; shown?: LumiBubble } {
  if (e.auto) return { queue: q };
  const old = [q.current, ...q.queue].find((b) => b?.action && sameFix(b.action.fix, e.fix));
  const next: LumiBubble = { ...fixResultBubble(e, old?.kind ?? fixBubbleKind(e.fix)), id, at: now };
  const replaced = replaceFixBubble(q, e.fix, next, now);
  if (replaced) return { queue: replaced, ...(replaced.current === next ? { shown: next } : {}) };
  if (!fixLaunched(e) || !allowed(next, prefs)) return { queue: q };
  return { queue: enqueue(q, next) };
}
