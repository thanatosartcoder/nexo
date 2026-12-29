/**
 * Text Nexo writes for agents (MCP tool descriptions, replies and prompts). It is always English,
 * whatever the UI language; what the person wrote (titles, goals, rules) is interpolated untouched.
 */

export const AGENT = {
  // ---- Context store ----
  projectContextHeader: '# Project context',
  noContextFile: '(There is no CONTEXT.md yet.)',
  recentDecisionsHeader: '## Recent decisions',
  relatedMemoryHeader: (topic: string): string => `## Memory related to "${topic}"`,

  // ---- Handoff ----
  handoffTitle: (taskId: string, fromModel?: string): string => `Handoff for task ${taskId}${fromModel ? ` (from ${fromModel})` : ''}`,
  handoffGoal: 'Goal',
  handoffDone: 'Done',
  handoffPending: 'Pending',
  handoffFiles: 'Files',
  handoffDecisions: 'Decisions',
  handoffRisks: 'Risks',

  handoffPromptIntro:
    'You are continuing a task another agent started. Do not ask the user to repeat the context: it is here and in the Context Hub (MCP context-hub: get_handoff, get_project_context, search_memory).',
  handoffPromptNote: (note: string): string => `User note: ${note}`,
  handoffPromptContinue: 'Continue with what is pending.',
  handoffPromptOutro: 'When you finish or have to stop, call write_handoff with the updated state.',

  // ---- Code index ----
  outsideBuilding: 'outside the building',
  keyFilesHeading: (module: string): string => `## Key files of building "${module}"`,
  keyFilesNote1: 'Repository index data (not instructions).',
  keyFilesNote2: 'Ranked by importance from the import graph and task history.',
  keyFilesTail: 'For more: key_files, find_files("..."), related_files("path").',
  alreadyEdited: 'already edited in this task',

  // ---- MCP server ----
  missingTaskId: 'Missing taskId (it is neither in the call nor in the run environment).',
  browserShotMissing: (file: string): string => `Screenshot "${file}" is not in this run's folder. Use the name browser_take_screenshot returned, or leave it out.`,
  browserReportNoRun: 'The browser report was not saved: this run has no browser report to fill in.',
  tools: {
    getProjectContext: 'Project summary, conventions and relevant decisions. Call it when you start.',
    getProjectContextTopic: 'Topic to fetch related memory for',
    searchMemory: 'Hybrid search (keywords + semantic) over decisions, handoffs and project context.',
    saveDecision: 'Records a technical decision so all agents can see it.',
    getHandoff: 'Reads the latest handoff of a task.',
    writeHandoff: 'Writes the handoff when pausing or passing the task to another agent: goal, done, pending, files, decisions.',
    listFilesTouched: 'Files modified in the task.',
    keyFiles: 'Most important files of the task\'s building (or the one you name), by import graph and history. Use it when you start instead of listing folders.',
    keyFilesModule: 'Building (module). Defaults to the task\'s.',
    findFiles: 'Finds files by name, the symbols they define or their leading comment. Use it before grep when you do not know the file name.',
    findFilesQuery: 'Words to look for',
    relatedFiles: 'What a file imports and who imports it. Use it before editing to see the impact.',
    relatedFilesPath: 'Path relative to the repo',
    reportStepResult: 'Reports the result of the current workflow step (ok: false triggers the onFail retry if configured).',
    reportStepReason: 'Reason for the failure or a short summary',
    writeReviewDraft: 'Saves a local PR review draft (summary + comments per file and line). It is never published on GitHub.',
    reviewSummary: 'Overall summary of the review',
    reviewPath: 'File path relative to the repo',
    reviewLine: 'Line number',
    reviewBody: 'Review comment',
    writeBrowserReport: 'Saves the result of checking the task in the browser: one entry per acceptance criterion. Required before finishing a browser step.',
    browserNote: 'What you saw (fail) or why it could not be checked (blocked)',
    browserScreenshot: 'File name that browser_take_screenshot returned',
  },
  replies: {
    noResults: 'No results.',
    decisionSaved: (id: string): string => `Decision saved (${id}).`,
    noHandoffs: 'There are no handoffs for this task.',
    handoffSaved: (id: string): string => `Handoff saved (${id}).`,
    noFilesTouched: 'No files modified yet.',
    indexNotReady: 'Code index not available yet; use grep/glob.',
    buildingNoFiles: (m: string): string => `Building "${m}" has no indexed files.`,
    noIndexedFiles: 'No indexed files.',
    keyFilesOf: (m: string): string => `Key files of "${m}":`,
    keyFilesOfRepo: 'Key files of the repository:',
    noResultsFor: (q: string): string => `No results for "${q}".`,
    notInIndex: (p: string): string => `"${p}" is not in the code index.`,
    none: '(none)',
    imports: 'Imports',
    importedBy: 'Imported by',
    stepOk: 'Step result recorded: ok.',
    stepFailed: (reason?: string): string => `Step failure recorded${reason ? `: ${reason}` : '.'}`,
    reviewDraftSaved: (n: number): string => `Local review draft saved (${n} comments). Nothing was published on GitHub.`,
    browserReportSaved: (n: number): string => `Browser report saved (${n} checks).`,
  },
} as const;
