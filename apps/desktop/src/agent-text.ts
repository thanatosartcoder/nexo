import type { HubCommand } from '@hub/shared';

/**
 * Text Nexo writes for agents from the desktop. It is always English, whatever the UI language;
 * what the person wrote (task titles, comment bodies, file paths) is interpolated untouched.
 */
export const AGENT_DIFF = {
  intro: (title: string): string => `Apply the following review fixes in the current worktree of the task "${title}":`,
  outro: 'Keep the rest of the changes intact and run the relevant checks when you finish.',
};

/** `bullets` is the pre-formatted list of the person's inline comments. */
export function diffCommentsPrompt(title: string, bullets: string): string {
  return [AGENT_DIFF.intro(title), '', bullets, '', AGENT_DIFF.outro].join('\n');
}

/** Review comments go to a running task as a new run; in a step diff (flow paused at a checkpoint) they redo that step. */
export function diffCommentsCommand(taskId: string, prompt: string, scope?: { workflowRunId: string }): HubCommand {
  return scope ? { c: 'workflow.reject', workflowRunId: scope.workflowRunId, note: prompt } : { c: 'run.start', taskId, prompt };
}

/** Refresh the diff being shown: the step's own diff when scoped, the task's otherwise. */
export function diffRefreshCommand(taskId: string, scope?: { workflowRunId: string }): HubCommand {
  return scope ? { c: 'workflow.checkpointDiff', workflowRunId: scope.workflowRunId } : { c: 'task.diff', taskId };
}
