import type { CliToolStatus, HubEvent } from '@hub/shared';
import { readKey, writeKey } from './safeStorage';

export type ChecklistItem = 'ai' | 'repo' | 'task' | 'merge' | 'flow' | 'rule';
export const CHECKLIST: ChecklistItem[] = ['ai', 'repo', 'task', 'merge', 'flow', 'rule'];
export const CHECKLIST_KEY = 'nexo.lumi.checklist';
export interface ChecklistState {
  done: ChecklistItem[];
  dismissed: boolean;
}

export function readChecklist(storage?: Pick<Storage, 'getItem'>): ChecklistState {
  let raw: { done?: unknown[]; dismissed?: unknown } | null = null;
  try {
    raw = JSON.parse(readKey(CHECKLIST_KEY, storage) ?? 'null');
  } catch {
    /* junk: start over */
  }
  return { done: CHECKLIST.filter((i) => Array.isArray(raw?.done) && raw.done.includes(i)), dismissed: raw?.dismissed === true };
}

export const writeChecklist = (s: ChecklistState, storage?: Pick<Storage, 'setItem'>): void => writeKey(CHECKLIST_KEY, JSON.stringify(s), storage);

/** A coding CLI that is installed and not known to be logged out. */
export const aiReadyFrom = (tools: CliToolStatus[] | undefined): boolean =>
  !!tools?.some((c) => (c.id === 'claude-code' || c.id === 'antigravity' || c.id === 'opencode') && c.installed && c.authenticated !== false);

/** Items this event completes, in checklist order and not already done. `state.rules` is the rule count before the event. */
export function checklistFrom(e: HubEvent, state: { rules: number }, prev: ChecklistItem[], first = false): ChecklistItem[] {
  if (prev.length >= CHECKLIST.length) return [];
  const hit = new Set<ChecklistItem>();
  switch (e.t) {
    case 'snapshot':
      if (aiReadyFrom(e.snapshot.cliTools)) hit.add('ai');
      if (e.snapshot.repoPath) hit.add('repo');
      // An install that already has history: what it did before this version counts, without a celebration.
      if (first) {
        const { tasks, rules, workflows } = e.snapshot;
        if (tasks.length) hit.add('task');
        if (tasks.some((t) => t.status === 'done')) hit.add('merge');
        if (workflows?.length) hit.add('flow');
        if (rules?.length) hit.add('rule');
      }
      break;
    case 'cli.status':
      if (aiReadyFrom(e.tools)) hit.add('ai');
      break;
    case 'task.created':
      hit.add('task');
      break;
    case 'notice':
      // The core's notice after a successful task merge (orchestrator `merge`).
      if (e.msg.code === 'task.merged') hit.add('merge');
      break;
    // Only a flow actually run: workflow.updated also fires on resume and recovery.
    case 'workflow.step':
      if (e.step === 1) hit.add('flow');
      break;
    case 'workflow.finished':
      hit.add('flow');
      break;
    case 'library.updated':
      if (e.rules.length > state.rules) hit.add('rule');
      break;
  }
  return CHECKLIST.filter((i) => hit.has(i) && !prev.includes(i));
}
