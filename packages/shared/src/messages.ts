import type { HubEvent } from './events';
import { formatMessage, type MsgParams } from './format';

/**
 * English templates for every message the core sends to the UI (spec Fase 18 §4.1).
 * The desktop translates by code (`core.<code>` in es.ts); English uses `message` as-is.
 */
export const MSG_EN = {
  'error.raw': '{detail}',
  'arena.ready': 'Arena ready: compare the proposals and pick the winner.',
  'arena.allFailed': 'No Arena proposal finished successfully.',
  'arena.picked': "{model} won: its proposal is now the task's work.",
  'workspace.flowFinished': '[{repo}] Flow “{flow}” finished.',
  'workspace.repoAdded': 'Repository “{repo}” added to the workspace.',
  'workspace.repoRemoved': 'Repository “{repo}” removed from the workspace.',
  'workspace.taskCreated': 'Task “{title}” created in {repo}.',
  'library.templatesAdded':
    'Templates added: {rules, plural, one {# rule} other {# rules}} and {prompts, plural, one {# prompt} other {# prompts}}.',
  'library.templatesPresent': 'The templates were already in your library.',
  'task.quotaBack': '“{title}”: {model} has quota again; the task starts.',
  'task.merged': '“{title}” merged into {target} ({files, plural, one {# file} other {# files}}).',
  'flow.savedWithWarnings': 'Flow saved with warnings: {warnings}',
  'memory.contextSaved': 'CONTEXT.md saved and reindexed.',
  'memory.decisionUpdated': 'Decision updated and reindexed.',
  'memory.noteUpdated': 'Note updated and reindexed.',
  'memory.noteSaved': 'Note saved to the Context Hub.',
  'memory.entryDeleted': 'Entry removed from memory.',
  'memory.imported':
    '{files, plural, one {# document imported} other {# documents imported}} ({chunks, plural, one {# section} other {# sections}} indexed locally).',
  'rules.missing': 'Rules not found in the library: {slugs}.',
  'rules.truncated': 'Active rules exceed {max} characters: only the first {count} were applied.',
  'tests.failed': 'Project tests are failing ({seconds} s).',
  'merge.conflictsLeft': 'Conflict markers are still left in {files}. Review the diff before merging.',
  'merge.resolving': 'Resolving conflicts in {files} with {model}…',
  'run.budgetWarning': '{model} has used {pct} % of the run budget ({used} of {limit}).',
  'run.budgetStopped': 'Run stopped: it reached its budget of {limit} tokens. You can continue it with Hand off.',
  'quota.overage':
    '{provider} went over the session limit and is using extra usage, billed apart from the subscription. Nexo will not assign it new work.',
  'quota.overageUntil':
    '{provider} went over the session limit and is using extra usage, billed apart from the subscription. Nexo will not assign it new work until {time}.',
  'worktrees.removed': '{count, plural, one {# worktree removed} other {# worktrees removed}}.',
  'worktrees.removedFreed': '{count, plural, one {# worktree removed} other {# worktrees removed}} ({size} freed).',
  'worktrees.orphansRemoved': '{count, plural, one {# orphan worktree removed} other {# orphan worktrees removed}}.',
  'city.interiorReset': 'Interior of “{module}” reset to automatic subfolders.',
  'city.interiorOrganized': 'Interior of “{module}” organized with {model}: {count} sub-modules saved in .hub/city.json.',
  'city.organized': 'City organized with {model}: {count} modules saved in .hub/city.json.',
  'doctor.statusLineInstalled': 'Claude statusLine installed at {path}.',
  'doctor.statusLineInstalledBackup': 'Claude statusLine installed at {path} (backup saved as settings.json.bak).',
  'pr.commentPosted': 'Comment posted on GitHub.',
  'pr.approved': 'PR #{number} approved on GitHub.',
  'pr.changesRequested': 'Change request for PR #{number} posted on GitHub.',
  'pr.reviewPosted': 'Review of PR #{number} posted on GitHub.',
  'pr.merged': 'PR #{number} merged on GitHub ({method}).',
  'pr.failedChecksRerun': 'Failed checks re-run on GitHub Actions.',
  'pr.ciRerun': 'CI run re-run on GitHub Actions.',
  'pr.created': 'PR #{number} created on GitHub.',
  'pr.createdNoNumber': 'PR created on GitHub.',
  'pr.taskCreated': 'Task created in the worktree of PR #{number} ({taskId}).',
  'pr.alreadyLinked': 'PR #{number} is already linked to task {taskId}.',
  'pr.fixCiStarted': 'Agent started in the worktree of PR #{number} to fix CI (task {taskId}).',
  'pr.addressReviewStarted': 'Agent started in the worktree of PR #{number} to address the review (task {taskId}).',
  'pr.triggerUnavailable':
    'Some flows have a pull request trigger, but the PRs cannot be read: check that `gh` is installed, signed in (`gh auth login`) and that the repo has a GitHub remote.',
  'pr.flowApplied': 'PR #{number}: applying flow “{flow}”.',
  'commit.flowApplied': 'Commit {sha} on {branch}: applying flow “{flow}”.',
  'ci.triggerUnavailable':
    'Some flows have a CI failure trigger, but GitHub Actions cannot be read: check that `gh` is installed and signed in (`gh auth login`).',
  'ci.flowApplied': 'CI failed ({run}): applying flow “{flow}”.',
} as const;

export type MsgCode = keyof typeof MSG_EN;

/** A message from the core: a stable code, its values and an English fallback. */
export interface Msg {
  code: MsgCode;
  params?: MsgParams;
  message: string;
}

export function msg(code: MsgCode, params?: MsgParams): Msg {
  return { code, ...(params ? { params } : {}), message: formatMessage(MSG_EN[code], params, 'en') };
}

/** An expected failure with a translatable message; anything else is shown raw (`error.raw`). */
export class HubError extends Error {
  constructor(readonly msg: Msg) {
    super(msg.message);
    this.name = 'HubError';
  }
}

export function toErrorMsg(err: unknown): Msg {
  if (err instanceof HubError) return err.msg;
  return msg('error.raw', { detail: err instanceof Error ? err.message : String(err) });
}

export function noticeEvent(tone: 'info' | 'warn', m: Msg): Extract<HubEvent, { t: 'notice' }> {
  return { t: 'notice', tone, message: m.message, msg: m };
}

export function errorEvent(err: unknown): Extract<HubEvent, { t: 'error' }> {
  const m = toErrorMsg(err);
  return { t: 'error', message: m.message, msg: m };
}
