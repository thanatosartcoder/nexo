/**
 * Text Nexo writes for agents from the adapters. It is always English, whatever the UI language;
 * tool names and paths are interpolated untouched.
 */

/** Error message of a run the user cancelled; the core matches it to tell a cancel from a failure. */
export const RUN_CANCELLED = 'Run cancelled';

export const AGENT = {
  /** Sent when the agent ended its turn right after a tool call Nexo denied. */
  continueAfterBlock: (reasons: string[]): string =>
    `Nexo blocked by policy: ${reasons.join('; ')}. Do not retry it or work around it with other tools. ` +
    'Continue the original task with the allowed tools only: reading and editing files inside the worktree and the Context Hub.',
  /** Why a tool call was denied (the agent reads it; the UI shows only command reasons, coded in commands.ts). */
  deny: {
    mcpServer: (name: string): string => `MCP server not authorized (${name})`,
    toolKind: (kind: string): string => `tool type not allowed (${kind})`,
    tool: (title: string): string => `tool not allowed (${title})`,
    noPaths: 'tool without declared paths',
    outsideWorktree: "path outside the task's worktree",
  },
} as const;
