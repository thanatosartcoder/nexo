import type { CityImpact, FixRef, HubEvent, LumiChatter, PrSummary, QuotaWindow, Run, Task, WorkflowView } from '@hub/shared';
import type { LumiMood } from '../components/lumi/types';
import { providerLabel } from '../components/providerMeta';
import type { LumiFixAction, LumiTarget } from './lumiBubbles';
import type { Section } from './store';
import type { UiText } from './uiText';

export type SummaryLevel = 'error' | 'info' | 'detail';

/** What Lumi says about the screen on show (Fase 22 §2): the one sentence that matters most there. */
export interface Summary {
  /** Encodes the content (`prs:ci:1327`, `tasks:review:2`): a key is said once per session. */
  key: string;
  text: UiText;
  mood: LumiMood;
  target?: LumiTarget;
  action?: LumiFixAction;
  level: SummaryLevel;
}

/** The store slices screenSummary reads; only the current section's are filled. */
export interface SummarySnapshot {
  prs?: readonly PrSummary[];
  tasks?: readonly Task[];
  /** Newest first, as the store keeps them. */
  runs?: readonly Run[];
  quotas?: readonly QuotaWindow[];
  workflows?: readonly WorkflowView[];
  impact?: CityImpact;
}

interface SummaryState {
  prs: PrSummary[];
  tasks: Task[];
  runs: Run[];
  quotas: QuotaWindow[];
  workflows: WorkflowView[];
  cityImpact?: CityImpact;
}

/** Picks the slices for one section (references only, nothing is computed). */
export function summarySnapshot(section: Section, s: SummaryState): SummarySnapshot | undefined {
  switch (section) {
    case 'prs':
      return { prs: s.prs };
    case 'tasks':
      return { tasks: s.tasks, runs: s.runs };
    case 'quotas':
      return { quotas: s.quotas };
    case 'workflows':
      return { workflows: s.workflows };
    case 'map':
      return { impact: s.cityImpact };
    default:
      return undefined;
  }
}

/** Events that can change a section's summary: the store only recomputes for these while on that section. */
const SECTION_EVENTS: Partial<Record<Section, ReadonlySet<HubEvent['t']>>> = {
  prs: new Set<HubEvent['t']>(['snapshot', 'pr.listed', 'pr.detailed']),
  tasks: new Set<HubEvent['t']>(['snapshot', 'task.created', 'task.updated', 'run.started', 'run.updated']),
  quotas: new Set<HubEvent['t']>(['snapshot', 'quota.updated']),
  workflows: new Set<HubEvent['t']>(['snapshot', 'workflow.updated', 'workflow.step', 'workflow.finished']),
  map: new Set<HubEvent['t']>(['snapshot', 'city.impact']),
};

export const summaryEventFor = (section: Section, t: HubEvent['t']): boolean => SECTION_EVENTS[section]?.has(t) === true;

const LEVELS: Record<LumiChatter, ReadonlySet<SummaryLevel>> = {
  quiet: new Set<SummaryLevel>(['error']),
  normal: new Set<SummaryLevel>(['error', 'info']),
  chatty: new Set<SummaryLevel>(['error', 'info', 'detail']),
};

/** quiet: errors only; normal (default): errors and info; chatty: everything. */
export const chatterAllows = (chatter: LumiChatter | undefined, level: SummaryLevel): boolean => LEVELS[chatter ?? 'normal'].has(level);

// Same predicate as the PR CI badge and Lumi's CI bubble.
const FAILED = new Set(['failure', 'timed_out', 'action_required']);
const GREEN = new Set(['success', 'neutral', 'skipped']);
const isFailed = (c: PrSummary['checks'][number]): boolean => !!c.conclusion && FAILED.has(c.conclusion);
const isGreen = (pr: PrSummary): boolean => pr.checks.every((c) => c.status === 'completed' && GREEN.has(c.conclusion));
const fixAction = (fix: FixRef): LumiFixAction => ({ kind: 'fix', fix });
/** `n3` for a plural count, the item itself for one. */
const many = (n: number): string => `n${n}`;

function prsSummary(prs: readonly PrSummary[]): Summary | undefined {
  const open = prs.filter((p) => p.state === 'OPEN');
  const red = open.filter((p) => p.checks.some(isFailed));
  const first = red[0];
  if (first) {
    if (red.length > 1) {
      return { key: `prs:ci:${many(red.length)}`, text: { key: 'lumi.screen.ciFailedMany', params: { count: red.length } }, mood: 'error', target: { type: 'pr', number: first.number }, level: 'error' };
    }
    const runId = first.checks.find((c) => isFailed(c) && c.runId)?.runId;
    return {
      key: `prs:ci:${first.number}`,
      text: { key: 'lumi.screen.ciFailed', params: { n: first.number } },
      mood: 'error',
      target: { type: 'pr', number: first.number },
      action: fixAction({ kind: 'ci', pr: first.number, ...(runId ? { runId } : {}) }),
      level: 'error',
    };
  }
  const conflicting = open.filter((p) => p.mergeable === 'CONFLICTING');
  const c = conflicting[0];
  if (c) {
    if (conflicting.length > 1) {
      return { key: `prs:conflict:${many(conflicting.length)}`, text: { key: 'lumi.screen.conflictMany', params: { count: conflicting.length } }, mood: 'error', target: { type: 'pr', number: c.number }, level: 'error' };
    }
    return { key: `prs:conflict:${c.number}`, text: { key: 'lumi.screen.conflict', params: { n: c.number } }, mood: 'error', target: { type: 'pr', number: c.number }, action: fixAction({ kind: 'conflict', pr: c.number }), level: 'error' };
  }
  const ready = open.filter((p) => !p.isDraft && p.reviewDecision === 'APPROVED' && p.mergeable === 'MERGEABLE' && isGreen(p));
  const r = ready[0];
  if (!r) return undefined;
  if (ready.length > 1) {
    return { key: `prs:ready:${many(ready.length)}`, text: { key: 'lumi.screen.readyMany', params: { count: ready.length } }, mood: 'success', target: { type: 'pr', number: r.number }, level: 'info' };
  }
  return { key: `prs:ready:${r.number}`, text: { key: 'lumi.screen.ready', params: { n: r.number } }, mood: 'success', target: { type: 'pr', number: r.number }, level: 'info' };
}

function tasksSummary(tasks: readonly Task[], runs: readonly Run[]): Summary | undefined {
  // A task back in todo whose newest run failed (not cancelled, not an Arena contender), as Lumi's taskFailed bubble.
  const todo = new Map<string, Task>();
  for (const t of tasks) if (t.status === 'todo') todo.set(t.id, t);
  const failed: Task[] = [];
  if (todo.size > 0) {
    const seen = new Set<string>();
    for (const r of runs) {
      if (seen.has(r.taskId)) continue;
      seen.add(r.taskId);
      const t = todo.get(r.taskId);
      if (t && r.status === 'failed' && !r.arenaId) failed.push(t);
    }
  }
  const f = failed[0];
  if (f) {
    if (failed.length > 1) return { key: `tasks:failed:${many(failed.length)}`, text: { key: 'lumi.screen.taskFailedMany', params: { count: failed.length } }, mood: 'error', level: 'error' };
    return {
      key: `tasks:failed:${f.id}`,
      text: { key: 'lumi.screen.taskFailed', params: { title: f.title } },
      mood: 'error',
      target: { type: 'task', taskId: f.id },
      action: fixAction({ kind: 'taskFailed', taskId: f.id }),
      level: 'error',
    };
  }
  const review = tasks.filter((t) => t.status === 'review');
  const one = review.length === 1 ? review[0] : undefined;
  if (review.length === 0) return undefined;
  return { key: `tasks:review:${review.length}`, text: { key: 'lumi.screen.review', params: { count: review.length } }, mood: 'success', ...(one ? { target: { type: 'task' as const, taskId: one.id } } : {}), level: 'info' };
}

/** 80, 90 or 100: the key only changes when the use crosses one of them. */
export const quotaBucket = (pct: number): 80 | 90 | 100 => (pct >= 100 ? 100 : pct >= 90 ? 90 : 80);

function quotasSummary(quotas: readonly QuotaWindow[]): Summary | undefined {
  // The weekly window with the highest known use, at 80 % or more.
  let top: QuotaWindow | undefined;
  for (const q of quotas) if (q.window === '7d' && !q.stale && q.usedPct >= 80 && (!top || q.usedPct > top.usedPct)) top = q;
  if (!top) return undefined;
  const bucket = quotaBucket(top.usedPct);
  return {
    key: `quotas:${top.provider}:${bucket}`,
    text: { key: 'lumi.screen.quota', params: { provider: providerLabel(top.provider), pct: Math.round(top.usedPct) } },
    mood: bucket === 100 ? 'sleeping' : 'working',
    target: { type: 'quotas' },
    level: 'info',
  };
}

function workflowsSummary(workflows: readonly WorkflowView[]): Summary | undefined {
  const waiting = workflows.filter((w) => w.status === 'waiting_approval');
  const w = waiting[0];
  if (w) {
    if (waiting.length > 1) return { key: `workflows:approval:${many(waiting.length)}`, text: { key: 'lumi.screen.flowApprovalMany', params: { count: waiting.length } }, mood: 'idle', level: 'info' };
    return { key: `workflows:${w.id ?? w.taskId}:approval:${(w.step ?? 0) + 1}`, text: { key: 'lumi.screen.flowApproval', params: { name: w.name } }, mood: 'idle', target: { type: 'task', taskId: w.taskId }, level: 'info' };
  }
  const run = workflows.find((x) => x.status === 'running' && x.steps.length > 0);
  if (!run) return undefined;
  const n = Math.min((run.step ?? 0) + 1, run.steps.length);
  return { key: `workflows:${run.id ?? run.taskId}:step:${n}`, text: { key: 'lumi.screen.flowStep', params: { name: run.name, n, m: run.steps.length } }, mood: 'working', target: { type: 'task', taskId: run.taskId }, level: 'detail' };
}

function mapSummary(impact: CityImpact | undefined): Summary | undefined {
  const n = impact?.modules.length ?? 0;
  if (!impact || n === 0) return undefined;
  return { key: `map:impact:${impact.kind}:${impact.id}:${n}`, text: { key: 'lumi.screen.impact', params: { n } }, mood: 'idle', level: 'detail' };
}

/** The single most important sentence for a section (error > info > detail), or nothing to say. */
export function screenSummary(section: Section, snap: SummarySnapshot): Summary | undefined {
  switch (section) {
    case 'prs':
      return prsSummary(snap.prs ?? []);
    case 'tasks':
      return tasksSummary(snap.tasks ?? [], snap.runs ?? []);
    case 'quotas':
      return quotasSummary(snap.quotas ?? []);
    case 'workflows':
      return workflowsSummary(snap.workflows ?? []);
    case 'map':
      return mapSummary(snap.impact);
    default:
      return undefined;
  }
}
