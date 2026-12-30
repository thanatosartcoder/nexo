/**
 * Text Nexo writes for agents. It is always English, whatever the UI language;
 * what the person wrote (titles, descriptions, rules, flow names) is interpolated untouched.
 */

export const AGENT = {
  /** Base guide sent with every run. */
  guide: [
    'You work from Nexo, alongside agents from other providers.',
    'The "context-hub" MCP server is the project source of truth:',
    '- When you start, call get_project_context.',
    '- Record technical decisions with save_decision.',
    '- Before finishing, call write_handoff with goal, done, pending, files and decisions.',
    '- Run a single simple command per terminal call (do not chain with &&, ;, | or redirections).',
  ].join('\n'),

  /** The person reads these texts in Nexo; what stays in the repository has its own language. Rules come later and win. */
  replyLanguage: (locale: 'es' | 'en'): string =>
    [
      `Write your messages, step results, browser reports, handoff notes and saved decisions in ${locale === 'es' ? 'Spanish' : 'English'}.`,
      'What goes into the repository or GitHub (code, comments, documents, commits, pull requests and review drafts) keeps the language of the project.',
      'Quote commands, errors and interface text as they are. If the task, the step or a rule asks for another language, follow it.',
    ].join(' '),

  reuseMerged: 'Its work is already merged into the main branch: look for it in the code.',
  reuseUnmerged: 'Its work is not merged yet (it lives in its own worktree): use it as a reference, do not copy it blindly.',
  reuseHeader: (title: string, where: string): string => `## Similar previous work\nThe task "${title}" solved something similar. ${where}`,
  reuseOutro: 'Reuse its decisions, files and approach where they help this task; do not repeat research that is already done.',

  rulesHeader: '## Active rules\n\n',

  prReviewInstruction:
    '\n\nThis task reviews a pull request: when you finish your review, call write_review_draft with summary and comments ([{ path, line, body }]) to leave a local draft ready to copy. Never publish anything on GitHub.',

  handoffFallback: (tail?: string): string => (tail ? `Last lines of the previous agent:\n${tail}` : 'Run produced no output'),
  handoffPending: (title: string): string => `Complete: ${title}`,

  /** Run error when the agent reported the step as failed without a reason. */
  stepFailedFallback: 'The step reported a failure.',
  /** Run error when the project's test command failed after the step. */
  projectTestsFailed: 'The project tests failed.',

  /** Browser steps (Fase 27). */
  browserNoReport: 'The agent finished without a browser report.',
  browserTarget: (url: string): string =>
    `## Browser\nThe app under test is ${url}. The person already logged in and left its page open. First reload that page: read its URL with browser_snapshot and call browser_navigate to that same URL (if it contains #, go to about:blank in between). Do not go to the address above if it is the login page. Other sites are blocked.`,

  autoSwitchNote: (from: string): string => `Automatic provider switch: ${from} ran out of quota. Continue the task.`,
  undoSwitchNote: 'The user undid the provider switch: you continue the task.',

  /** Outside a flow: a hook stopped the publication. */
  publishFixTask: (title: string, output: string): string =>
    [
      `Nexo tried to publish the task "${title}" and a git hook of the project rejected it. Nothing was pushed.`,
      '', 'Hook output:', '```', output.trim() || '(no output)', '```', '',
      'Instructions:',
      '- Reproduce the failure with the command the hook runs and fix its cause in this worktree.',
      '- Do not commit, push, skip or change the hooks: the person publishes again from Nexo.',
    ].join('\n'),

  mergeConflictTask: (a: { target: string; title: string; files: string[] }): string =>
    [
      `Resolve merge conflicts when bringing branch \`${a.target}\` into the worktree of the task "${a.title}".`,
      `Conflicting files:\n${a.files.map((f) => `- ${f}`).join('\n')}`,
      'Instructions:',
      '- Edit each conflicting file to correctly combine the changes from both branches.',
      '- Remove ALL conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`).',
      '- Do not run `git merge --abort`. When you are done, Nexo will retry the merge automatically.',
    ].join('\n\n'),

  fixCiTask: (a: { number: number; title: string; head: string; base: string; url: string; checkNames: string[]; logExcerpt?: string }): string => {
    const parts = [
      `Fix the CI failures of Pull Request #${a.number}: "${a.title}".`,
      `PR branch: ${a.head} (base: ${a.base}).`,
      `URL: ${a.url}`,
      a.checkNames.length ? `Failing checks: ${a.checkNames.join(', ')}.` : 'Review the CI checks that failed on this PR.',
    ];
    if (a.logExcerpt) parts.push('', 'CI log excerpt:', '```', a.logExcerpt, '```');
    parts.push(
      '',
      'Instructions:',
      '- Reproduce and diagnose the failure locally in this worktree.',
      '- Apply the minimal fix needed and verify with the project tests/linters.',
      '- Do not publish anything on GitHub or push automatically; leave the changes ready in the worktree.',
    );
    return parts.join('\n');
  },

  /** Fase 22: retry a task whose last run failed. `outputTail` is already cut to 8000 characters. */
  retryFailedTask: (a: { title: string; error?: string; outputTail?: string }): string => {
    const parts = [`The previous run of the task "${a.title}" failed. Find out why and finish the task.`];
    parts.push('', `Error: ${a.error?.trim() || 'no detail'}`);
    if (a.outputTail) parts.push('', 'Last output of the previous run:', '```', a.outputTail, '```');
    parts.push(
      '',
      'Instructions:',
      '- Diagnose the failure from the error and the output before changing anything.',
      '- Fix the cause, then complete what the task asks for and verify with the project tests/linters.',
      '- Do not publish anything on GitHub or push automatically; leave the changes ready in the worktree.',
    );
    return parts.join('\n');
  },

  /** Fase 22: make the project tests pass again after a run left them failing. */
  fixTests: (a: { title: string; testCommand?: string; tail?: string }): string => {
    const parts = [`The project tests are failing after the last run of the task "${a.title}". Make them pass.`];
    if (a.testCommand) parts.push('', `Test command: \`${a.testCommand}\``);
    if (a.tail) parts.push('', 'End of the test output:', '```', a.tail, '```');
    parts.push(
      '',
      'Instructions:',
      '- Run the test command to reproduce the failure in this worktree.',
      '- Fix the code (not the tests) unless a test is clearly wrong; keep the task\'s intent.',
      '- Do not publish anything on GitHub or push automatically; leave the changes ready in the worktree.',
    );
    return parts.join('\n');
  },

  /** Fase 22: the PR's base branch was merged into its worktree and left conflict markers. */
  resolvePrConflicts: (a: { number: number; title: string; head: string; base: string; url: string; files: string[] }): string =>
    [
      `Resolve the merge conflicts of Pull Request #${a.number}: "${a.title}".`,
      `PR branch: ${a.head} (base: ${a.base}).`,
      `URL: ${a.url}`,
      '',
      `Nexo merged \`${a.base}\` into this worktree and these files conflict:`,
      ...a.files.map((f) => `- ${f}`),
      '',
      'Instructions:',
      '- Edit each conflicting file to correctly combine the changes from both branches.',
      '- Remove ALL conflict markers (`<<<<<<<`, `=======`, `>>>>>>>`).',
      '- Do not run `git merge --abort`; check that tests and types still pass.',
      '- Do not publish anything on GitHub or push automatically; leave the changes ready in the worktree.',
    ].join('\n'),

  generalComment: 'general comment',
  reviewItem: (state: string, author: string, body: string): string => `- [Review ${state}] @${author}: ${body || '(changes requested)'}`,

  addressReviewTask: (a: { number: number; title: string; head: string; base: string; url: string; items: string[] }): string =>
    [
      `Address the review comments of Pull Request #${a.number}: "${a.title}".`,
      `PR branch: ${a.head} (base: ${a.base}).`,
      `URL: ${a.url}`,
      '',
      a.items.length ? 'Review comments to address:' : 'Review the PR code and address the pending feedback.',
      ...a.items,
      '',
      'Instructions:',
      '- Apply the requested changes in each file/line of this worktree.',
      '- Check that tests and types still pass.',
      '- Do not publish anything on GitHub or push automatically; leave the changes ready in the worktree.',
    ].join('\n'),

  arenaNote:
    'Arena: other models solve this same task in parallel and the user will pick the best solution. Make yours complete and explain your decisions at the end.',

  flowAssistantPrompt: (a: { repoName: string; sources: string[]; commands: string[]; docText: string }): string =>
    [
      `Design a workflow for the repository "${a.repoName}" that follows exactly the conventions, verification steps, tests and reviews described in its documentation.`,
      a.sources.length ? `Files analyzed: ${a.sources.join(', ')}.` : '',
      a.commands.length ? `Detected verification commands: ${a.commands.slice(0, 10).join(', ')}.` : '',
      a.docText ? `\nRepository documentation:\n${a.docText}` : '',
    ]
      .filter(Boolean)
      .join('\n'),

  noDecisionsNote: '\nIn this flow there is no need to record decisions with save_decision.',

  /** Header of the prompt that starts a flow step. */
  stepHeader: (a: { n: number; total: number; flowName: string; label: string; note?: string; parallel?: { b: number; of: number } }): string => {
    const where = a.parallel ? `Step ${a.n}/${a.total} (in parallel ${a.parallel.b}/${a.parallel.of})` : `Step ${a.n}/${a.total}`;
    return `${where} of flow "${a.flowName}": ${a.label}.${a.note ? ` ${a.note}` : ''}`;
  },
  arenaStepHeader: (n: number, total: number, flowName: string): string =>
    `Step ${n}/${total} of flow "${flowName}": Arena. Other models solve this same step in parallel and the user will pick the best proposal.`,

  stepNotes: {
    addedAfterFinish: 'Step added after the flow finished: continue on top of the work already done.',
    resumed: (budgetBoost: boolean): string =>
      `${budgetBoost ? 'Resumed with 50% more budget.' : 'Resumed after a pause.'} Continue where it left off.`,
    approvalNote: (note: string): string => `Approval note: ${note}`,
    changesRequested: (note: string): string => `Changes requested at approval: ${note}`,
    redoStep: (note: string): string =>
      `The person reviewed this step and asked you to redo it: ${note}. Your previous work is still in the worktree; change it as asked.`,
    retry: (label: string, attempt: number, max: number, reason: string): string =>
      `Retry after failure in ${label} (attempt ${attempt}/${max}): ${reason}. Review the handoff and fix the problem.`,
    modelFailed: (error: string | undefined): string => `The previous model failed (${error ?? 'no detail'}). Continue the step.`,
    publishRejected: (output: string): string =>
      [
        'The person tried to publish and a git hook of the project rejected it. Nothing was pushed. This time you may change code: reproduce the failure with the command the hook runs and fix its cause.',
        `Hook output:\n\`\`\`\n${output.trim() || '(no output)'}\n\`\`\``,
        'Do not commit, push, skip or change the hooks. The person may have edited the draft: call write_publish_draft again only if your fix changes what it says.',
      ].join('\n\n'),
    stepBudgetExhausted: (model: string): string => `Step budget exhausted with ${model}. Finish the step concisely.`,
    browserBlocked: (reason: string): string => `Your previous check was blocked (${reason}). The person logged in again: check the task from the start.`,
  },
};

/**
 * Status lines the orchestrator adds to the run output. The next agent reads them through the handoff tail
 * (AGENT.handoffFallback), so they are English like the rest of the raw run output.
 */
export const RUN_LINES = {
  runningTests: (cmd: string): string => `▸ Running tests: ${cmd}`,
  testsFailed: (seconds: string): string => `✖ Tests failed (${seconds} s)`,
  testsPassed: (seconds: string): string => `✔ Tests passed (${seconds} s)`,
  session: (model: string, id: string): string => `● ${model} · session ${id}`,
  done: (ok: boolean): string => (ok ? '✓ done' : '✖ finished with errors'),
} as const;

/**
 * Commit and reflog messages Nexo writes in the person's repo. Always English, never localized: they live in git,
 * which the person's team reads. Titles and branch names are interpolated untouched. isHubCommit matches the prefix.
 */
export const COMMIT = {
  prefix: 'Nexo: ',
  taskCommit: (title: string, taskId: string): string => `${title}\n\nMade with Nexo (task ${taskId}).`,
  merge: (title: string): string => `Nexo: ${title}`,
  integrateBeforeMerge: (target: string): string => `Nexo: integrate ${target} before merging`,
  beforeConflicts: (taskId: string): string => `Nexo: changes before resolving conflicts (${taskId})`,
  bringTarget: (target: string): string => `Nexo: bring ${target} into the worktree`,
  conflictsResolved: (target: string): string => `Nexo: conflicts resolved with ${target}`,
  arenaStart: 'Nexo: Arena starting point',
  beforeParallel: 'Nexo: changes before the parallel group',
  parallelStep: (key: string): string => `Nexo: parallel step ${key}`,
  mergeParallel: (key: string): string => `Nexo: merge ${key}`,
} as const;
