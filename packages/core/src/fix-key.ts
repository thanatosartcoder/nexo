import type { FixRef } from '@hub/shared';

/** What is known about an error when its key is built: the PR head commit and the failing run. */
export interface FixKeyContext {
  /** PR head commit (CI and PR conflicts). */
  headSha?: string;
  /** Failing run: the CI run for `ci` (when the head is unknown), the agent run for task kinds. */
  runId?: string;
}

/** Prefix of a task conflict's key; such a job blocks a re-send only while its agent works (not while in review). */
export const TASK_CONFLICT_KEY_PREFIX = 'conflict:task:';

/**
 * Stable key of an error sent to an agent (Fase 22 §4), so the same error is never fixed twice:
 * `ci:<pr>:<headSha|runId>`, `task:<taskId>:<runId>`, `tests:<taskId>:<runId>`,
 * `conflict:pr:<pr>:<headSha>`, `conflict:task:<taskId>`. A missing part is written as `?`.
 */
export function errorKey(fix: FixRef, ctx: FixKeyContext = {}): string {
  switch (fix.kind) {
    case 'ci':
      return `ci:${fix.pr}:${ctx.headSha ?? fix.runId ?? ctx.runId ?? '?'}`;
    case 'taskFailed':
      return `task:${fix.taskId}:${ctx.runId ?? '?'}`;
    case 'testsFailed':
      return `tests:${fix.taskId}:${ctx.runId ?? '?'}`;
    case 'conflict':
      return 'pr' in fix ? `conflict:pr:${fix.pr}:${ctx.headSha ?? '?'}` : `${TASK_CONFLICT_KEY_PREFIX}${fix.taskId}`;
  }
}
