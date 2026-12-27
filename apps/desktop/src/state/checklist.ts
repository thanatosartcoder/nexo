import type { CliToolStatus, HubEvent } from '@hub/shared';

export type ChecklistItem = 'ai' | 'repo' | 'task' | 'merge' | 'flow' | 'rule';
export const CHECKLIST: ChecklistItem[] = ['ai', 'repo', 'task', 'merge', 'flow', 'rule'];
export const CHECKLIST_KEY = 'nexo.lumi.checklist';
export interface ChecklistState {
  done: ChecklistItem[];
  dismissed: boolean;
}

const browser = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

export function readChecklist(storage?: Pick<Storage, 'getItem'>): ChecklistState {
  try {
    // Inside the try: reading `localStorage` itself can throw when storage is blocked.
    const raw = JSON.parse((storage ?? browser())?.getItem(CHECKLIST_KEY) ?? 'null') as { done?: unknown; dismissed?: unknown } | null;
    return { done: CHECKLIST.filter((i) => (raw?.done as unknown[] | undefined)?.includes(i)), dismissed: raw?.dismissed === true };
  } catch {
    return { done: [], dismissed: false };
  }
}

export function writeChecklist(s: ChecklistState, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? browser())?.setItem(CHECKLIST_KEY, JSON.stringify(s));
  } catch {
    /* private mode: not remembered */
  }
}

/** A coding CLI that is installed and not known to be logged out. */
export const aiReadyFrom = (tools: CliToolStatus[] | undefined): boolean =>
  !!tools?.some((c) => (c.id === 'claude-code' || c.id === 'antigravity' || c.id === 'opencode') && c.installed && c.authenticated !== false);

/** Items this event completes, in checklist order and not already done. `state.rules` is the rule count before the event. */
export function checklistFrom(e: HubEvent, state: { rules: number }, prev: ChecklistItem[]): ChecklistItem[] {
  if (prev.length >= CHECKLIST.length) return [];
  const hit = new Set<ChecklistItem>();
  switch (e.t) {
    case 'snapshot':
      if (aiReadyFrom(e.snapshot.cliTools)) hit.add('ai');
      if (e.snapshot.repoPath) hit.add('repo');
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
    case 'workflow.updated':
    case 'workflow.step':
    case 'workflow.finished':
      hit.add('flow');
      break;
    case 'library.updated':
      if (e.rules.length > state.rules) hit.add('rule');
      break;
  }
  return CHECKLIST.filter((i) => hit.has(i) && !prev.includes(i));
}
