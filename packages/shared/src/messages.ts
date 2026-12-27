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
  // Flow engine (Fase 18, tanda 4): step names are data (`step`, plus `stepRole` when the step has no own name).
  'flow.promptMissing': '{step}: prompt “{slug}” is not in the library; the step continues with its instructions.',
  'flow.promptMissingFatal': '{step}: prompt “{slug}” is not in the library.',
  'flow.stepWaitingQuota': 'Flow “{flow}”: {step} is waiting for quota and resumes {days, plural, =0 {at {time}} =1 {tomorrow at {time}} other {in # days at {time}}}.',
  'flow.waitingQuota': 'Waiting for quota: {model} {reason}; resumes on its own {days, plural, =0 {at {time}} =1 {tomorrow at {time}} other {in # days at {time}}}.',
  'flow.resumeFailed': 'Could not resume “{flow}”: {detail}',
  'flow.approvalPending': 'Flow “{flow}” is waiting for your approval.',
  'flow.approvalPendingMessage': 'Flow “{flow}” is waiting for your approval: {message}',
  'flow.approvalWaiting': 'Waiting for your approval.',
  'flow.noModelQuota': '{step}: neither {model} nor its fallback has quota right now.',
  'flow.usingFallback': '{step} uses its fallback {fallback}: {model} has no quota.',
  'flow.parallelConflict': 'The parallel steps clash in {files}.',
  'flow.pausedConflict': 'Flow “{flow}” paused: the parallel steps clash in {files}.',
  'flow.stepFailed': '{step} failed: {error}',
  'flow.stepFailedNoDetail': '{step} failed: no detail',
  'flow.arenaPending': 'Arena: when the proposals finish, pick the winner.',
  'flow.pausedByUser': 'Paused by the user.',
  'flow.stoppedByUser': 'Stopped by the user.',
  'flow.cancelledByUser': 'Cancelled by the user.',
  'flow.stepAdded': 'Flow “{flow}”: {step} added; it starts now.',
  'flow.resumed': 'Flow “{flow}” resumed.',
  'flow.resumedBoost': 'Flow “{flow}” resumed. Budget +50%.',
  'flow.approved': 'Flow “{flow}”: approved; continuing with {step}.',
  'flow.changesRequested': 'Flow “{flow}”: changes requested; back to {step}.',
  'flow.retrying': '{step} failed ({reason}); back to {target} (attempt {attempt}/{max}).',
  'flow.failedTimes': '{step} failed {times, plural, one {once} other {# times}}: review it.',
  'flow.pausedAfterRetries': 'Flow “{flow}” paused: {step} failed {times, plural, one {once} other {# times}}.',
  'flow.fallbackAfterFailure': '{step} failed with {model}; continuing with its fallback {fallback}.',
  'flow.noQuota': 'No quota: {reason}',
  'flow.budgetWarning': '“{flow}” · {step, plural, =0 {flow} other {step #}} at {pct}% of its budget ({used} of {limit} tokens).',
  'flow.budgetFallback': '“{flow}” · step {step} reached its budget: continuing with the fallback {fallback}.',
  'flow.budgetExhausted': '{step, plural, =0 {Flow} other {Step #}} budget exhausted ({used} of {limit} tokens).',
  'flow.budgetPaused':
    '“{flow}” paused: {step, plural, =0 {flow} other {step #}} budget exhausted ({used} of {limit} tokens). You can resume it with 50% more.',
  'flow.autoApplied': 'Level {level} task: applying flow “{flow}” automatically.',
  'flow.scheduledStarted': 'Scheduled flow “{flow}”: new task started.',
  'flow.taskNotFound': 'Task {taskId} does not exist.',
  'flow.taskRunningApply': 'The task has a run in progress: stop it before applying a flow.',
  'flow.alreadyOpen': 'The task already has a running or paused flow.',
  'flow.notFound': 'Flow {slug} does not exist.',
  'flow.runGone': 'That flow no longer exists.',
  'flow.invalidStep': 'Invalid step: {detail}.',
  'flow.arenaFromEditor': 'An Arena step is added from the flow editor.',
  'flow.unknownModel': 'Invalid step: unknown model “{model}”.',
  'flow.unknownFallback': 'Invalid step: unknown fallback “{model}”.',
  'flow.endedIncomplete': 'This flow ended without completing: apply it to the task again.',
  'flow.taskGone': "This flow's task no longer exists.",
  'flow.maxSteps': 'A flow allows at most 12 steps.',
  'flow.taskMerged': 'The task was already merged: create a new one to continue.',
  'flow.taskBusy': 'The task has a run in progress.',
  'flow.otherFlowOpen': 'The task already has another running flow.',
  'flow.onlyPendingSteps': 'Only steps that have not started yet can be removed.',
  'flow.notPaused': 'The task has no paused flow.',
  'flow.taskAlreadyRunning': 'The task already has a run in progress.',
  'flow.approveFirst': 'This step is waiting for your approval: approve it or ask for changes.',
  'flow.notWaitingApproval': 'This flow is not waiting for approval.',
  'flow.changesMissing': 'Say which changes are needed.',
  'flow.noPreviousStep': 'There is no previous step to go back to.',
  'flow.generateFailed':
    'Could not generate a valid flow with the cheap models available. Try describing it another way or build it by hand.',
  'flow.repoNoDocs': 'No CLAUDE.md, AGENTS.md or scripts in package.json / composer.json were found in this repository.',
  'flow.fileHasErrors': 'Flow {slug}.yaml has errors:\n{errors}',
  'flow.invalid': 'The flow is not valid:\n{errors}',
  'flow.nameTaken': 'A flow named “{name}” already exists.',
  'flow.issueLine': 'line {line} · {path}: {message}',
  'flow.trigger.manual': 'Manual',
  'flow.trigger.level': 'Level {level}+ tasks',
  'flow.trigger.schedule': 'Scheduled · {cron}',
  'flow.trigger.pullRequest': 'Pull request',
  'flow.trigger.pullRequestBase': 'Pull request into {base}',
  'flow.trigger.commit': 'Commit',
  'flow.trigger.commitBranch': 'Commit on {branch}',
  'flow.trigger.ciFailed': 'CI failed',
  'flow.trigger.ciFailedWorkflow': 'CI failed · {workflow}',
  'flow.trigger.ciFailedBranch': 'CI failed on {branch}',
  // Flow validation (schema.ts / parse.ts): `min`/`max` come from the zod issue when it has them.
  'flow.issue.tokensNumber': 'must be a number of tokens',
  'flow.issue.integer': 'must be a whole number',
  'flow.issue.positive': 'must be greater than 0',
  'flow.issue.slug': 'use lowercase letters, numbers and hyphens (e.g. php-style)',
  'flow.issue.stepNumber': 'must be a step number',
  'flow.issue.stepNumberMin': 'step numbers start at 1',
  'flow.issue.gotoMissing': 'the target step is missing',
  'flow.issue.retriesMissing': 'the maximum number of retries (1–3) is missing',
  'flow.issue.retriesMin': 'at least 1 retry',
  'flow.issue.retriesMax': 'at most 3 retries',
  'flow.issue.unknownRole': 'unknown role; use one of: {roles}',
  'flow.issue.modelMissing': 'the model is missing',
  'flow.issue.maxChars': 'at most {max} characters',
  'flow.issue.rulesPerStep': 'at most {max} rules per step',
  'flow.issue.rulesPerFlow': 'at most {max} rules per flow',
  'flow.issue.unknownMcp': 'unknown MCP server; use: {servers}',
  'flow.issue.arenaModelsMin': 'Arena needs 2 or 3 models',
  'flow.issue.arenaModelsMax': 'Arena allows at most 3 models',
  'flow.issue.arenaModelsList': 'Arena needs the list of 2 or 3 models',
  'flow.issue.customNeedsInstructions': 'a custom step needs instructions or a prompt',
  'flow.issue.fallbackSame': 'the fallback is the same model as the step',
  'flow.issue.parallelMin': 'a parallel group needs 2 or 3 steps',
  'flow.issue.parallelMax': 'a parallel group allows at most 3 steps',
  'flow.issue.parallelRole': 'a parallel step cannot be arena or approval',
  'flow.issue.parallelOnFail': 'put onFail on the parallel group, not on a sub-step',
  'flow.issue.levelMissing': 'the level (1–5) is missing',
  'flow.issue.levelRange': 'the level goes from 1 to 5',
  'flow.issue.cronMissing': 'the cron expression is missing',
  'flow.issue.cronInvalid': 'invalid cron expression (e.g. "0 7 * * 1-5")',
  'flow.issue.scheduleTaskMissing': 'the task created on each run is missing',
  'flow.issue.scheduleTaskShort': 'describe the task that is created',
  'flow.issue.unknownTrigger': 'unknown trigger; use manual, task_level_gte, schedule, pull_request, commit or ci_failed',
  'flow.issue.nameMissing': 'the name is missing',
  'flow.issue.nameShort': 'the name is too short',
  'flow.issue.version': 'unsupported version (use 1)',
  'flow.issue.onExceed': 'use pause or fallback',
  'flow.issue.stepsMin': 'a flow needs at least one step',
  'flow.issue.stepsMax': 'at most {max} steps',
  'flow.issue.gotoForward': 'goto must point to an earlier step',
  'flow.issue.gotoUnknown': 'there is no earlier step called “{target}”',
  'flow.issue.unknownField': 'unknown field: {fields}',
  'flow.issue.missing': 'this field is missing',
  'flow.issue.modelUnavailable': 'model not available: {model}',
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
  'run.budgetWarning': '{model} has used {pct}% of the run budget ({used} of {limit}).',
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
  // Doctor checks (Fase 18 §4.2): titles come from `doctor.<code>.title` in the desktop; these are the details.
  'doctor.cli.binaryMissing': 'Binary “{bin}” not found in PATH.',
  'doctor.git.available': 'v{version} available',
  'doctor.git.installed': 'Installed',
  'doctor.git.missing': 'Git not found in PATH (needed for worktrees and diffs).',
  'doctor.quota.noClaude': 'Claude Code is not installed; no statusLine setup needed.',
  'doctor.quota.missingScript':
    'The ~/.hub/claude-statusline.sh script is missing. Without it, Nexo only sees Claude quota inside its own runs.',
  'doctor.quota.missingSettings':
    'The statusLine entry in ~/.claude/settings.json is missing. Without it, Nexo only sees Claude quota inside its own runs.',
  'doctor.quota.missingBoth':
    'The ~/.hub/claude-statusline.sh script and the statusLine entry in ~/.claude/settings.json are missing. Without them, Nexo only sees Claude quota inside its own runs.',
  'doctor.quota.jqMissing': 'The script is installed, but “jq” is missing from PATH to read the Claude quota.',
  'doctor.quota.activeNow': 'Active · last reading just now.',
  'doctor.quota.activeMinutes': 'Active · last reading {minutes} min ago.',
  'doctor.quota.ready': 'Set up and ready.',
  'doctor.quota.waiting': 'Set up · waiting for the next Claude Code session.',
  'doctor.folders.ok': 'Read and write OK in ~/.hub-ia and the repository’s .hub/.',
  'doctor.folders.notWritable': 'No write permission in {path}.',
  'doctor.sqlite.ok': 'Databases OK: {files}.',
  'doctor.sqlite.failed': 'Integrity check failed: {detail}',
  'doctor.repo.notGit': 'This folder is not a Git repository; isolated worktrees and diffs are off.',
  'doctor.repo.orphans':
    '{count, plural, one {# orphan worktree} other {# orphan worktrees}} in .hub/worktrees taking up space.',
  'doctor.repo.ok': '{count, plural, one {# active worktree} other {# active worktrees}} · no orphans.',
  // CLI tool notes (CliToolStatus.noteMsg).
  'cli.notInstalled': 'Not installed in PATH',
  'cli.modelsAvailable': '{count, plural, one {# model available} other {# models available}}',
  'cli.loginPending': 'Sign-in pending',
  'cli.ready': 'Ready',
  'cli.ghOptional': 'Optional (PRs and CI)',
  'cli.sessionActive': 'Signed in',
  'cli.runGhLogin': 'Run gh auth login',
  'cli.tokeiActive': 'Fast line count on',
  'cli.tokeiOptional': 'Optional (Nexo uses its own counter)',
  // Game (claim/equip errors).
  'game.goalUnavailable': 'That goal can no longer be claimed.',
  'game.goalAlreadyClaimed': 'That reward was already claimed.',
  'game.goalNotDone': 'The goal is not met yet.',
  'game.cosmeticUnknown': 'Cosmetic {id} does not exist.',
  'game.cosmeticLocked': 'Unlock its achievement to use this reward.',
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
  // Quota (Fase 18, tanda 5). Reasons travel nested: `reason` (English) + `reasonCode` + the reason's own params (see nestMsg).
  'quota.reason.notInstalled': 'is not installed',
  'quota.reason.weekly': 'has no weekly quota left',
  'quota.reason.session': 'has no quota left in the 5 h session',
  'quota.reason.autoBudget': 'reached its weekly budget for automatic work ({cap}%)',
  'quota.switch.exhausted': '{model} ran out of quota.',
  'quota.switch.sessionAt': '{model} is at {pct}% of its session.',
  'quota.noProvider': '{reason} No other provider has quota available.',
  'quota.forecast.exhausted': '{window, select, 5h {Session} other {Week}} · exhausted',
  'quota.forecast.reachesReset': '{window, select, 5h {Session} other {Week}} · reaches the reset (~{pct}%)',
  'quota.forecast.runsOut': '{window, select, 5h {Session} other {Week}} · runs out {duration} before the reset',
  'quota.forecast.lowerEffort': 'At {effort, select, low {low} other {medium}} effort, {model} would last past the reset.',
  // Router: heuristic classification reasons (labels) and why a candidate model was dropped.
  'router.reason.minor': 'minor change (rename, docs or formatting)',
  'router.reason.scoped': 'scoped task (tests, styles or copy)',
  'router.reason.hard': 'refactor, migration or hard problem',
  'router.reason.system': 'whole-system scope',
  'router.reason.regular': 'regular feature',
  'router.reason.critical': 'touches critical modules ({modules})',
  'router.reason.files': 'mentions {count} files',
  'router.reason.modules': 'spans {count} modules',
  'router.reason.long': 'long description',
  'router.skip.unknownModel': 'model not available',
  'router.skip.excluded': 'provider just ran out',
  'router.skip.session': 'session at {pct}%',
  'router.skip.weekly': 'weekly quota used up',
  'router.skip.noRoom': 'the task would not fit before the reset',
  'router.skip.offline': 'local server not responding',
  'router.skip.notInstalled': 'CLI not installed or not signed in',
  'routing.table.emptyChain': 'Every row needs at least one model.',
  'routing.table.duplicate': 'A row lists the same model twice.',
  'routing.table.tooLong': 'A row can list up to 5 models.',
  // Ticket import. `ticket.needsSettings*` are the ones the UI answers with a “Go to Settings” button.
  'ticket.badReference': 'Paste a Jira (…/browse/KEY-123), GitHub Issue (…/issues/42 or #42) or Linear URL.',
  'ticket.ghFailed': 'Could not read issue {key} with gh ({detail}). Check that gh is signed in.',
  'ticket.needsSettings':
    'Set your {service, select, jira {Jira email and API token} other {Linear API key}} in Settings · Integrations to import {key}.',
  'ticket.needsSettingsBranch':
    'Set your {service, select, jira {Jira email and API token} other {Linear API key}} in Settings · Integrations to import {key} (branch found: {branch}).',
  'ticket.jiraHttp': 'Jira answered HTTP {status} for {key}. Check the token and permissions.',
  'ticket.linearHttp': 'Linear answered HTTP {status} for {key}.',
  'ticket.linearNotFound': 'Ticket {key} was not found in Linear.',
  // PR panel (gh). Unclassified gh output is error.raw.
  'pr.noGh': 'GitHub CLI (`gh`) was not found. Install it (for example `brew install gh`) to use the PR panel.',
  'pr.noAuth': 'GitHub CLI (`gh`) is not signed in. Run `gh auth login` in your terminal.',
  'pr.noRemote': 'This repository has no GitHub remote set up.',
  'pr.ghFailed': 'The GitHub CLI (`gh`) operation could not be completed.',
  'pr.invalidNumber': 'Invalid PR number.',
  'pr.invalidRunId': 'Invalid CI run ID.',
  'pr.badListResponse': 'Invalid GitHub CLI response while listing PRs.',
  'pr.unexpectedListResponse': 'Unexpected GitHub CLI response while listing PRs.',
  'pr.badDetailResponse': 'Invalid GitHub CLI response while loading PR #{number}.',
  'pr.emptyComment': 'The comment cannot be empty.',
  'pr.invalidReviewType': 'Invalid review type.',
  'pr.invalidMergeMethod': 'Invalid merge method.',
  'pr.titleRequired': 'The PR title is required.',
  'pr.headRequired': 'The source branch (head) is required.',
  'pr.fetchFailed': 'Could not fetch PR #{number} (neither pull/{number}/head from origin nor branch {branch}).',
  // Arena.
  'arena.modelCount': 'Arena needs 2 or 3 different models.',
  'arena.waitForRun': 'Wait for the current run to finish before opening an Arena.',
  'arena.alreadyOpen': 'This task already has an open Arena.',
  'arena.noQuota': 'No quota right now: {models}.',
  'arena.gone': 'That Arena no longer exists.',
  'arena.notThisArena': 'That proposal is not part of this Arena.',
  'arena.finished': 'This Arena has already finished.',
  'arena.waitProposals': 'Wait for all proposals to finish.',
  'arena.proposalFailed': 'That proposal did not finish successfully: pick another one.',
  // Tasks, runs and merges (orchestrator).
  'task.notFound': 'Task not found.',
  'task.noHandoff': 'That task left no handoff to reuse.',
  'task.busyOrFlow': 'The task is already running or has an open flow.',
  'task.alreadyDone': 'The task is already finished.',
  'task.arenaOpen': 'The task has an open Arena: pick a proposal or cancel it.',
  'task.flowPaused': 'The task has a paused flow: resume or cancel it before starting another run.',
  'task.parallelNeedsWorktrees': 'Parallel steps need a git repository with worktrees.',
  'task.noWorktrees': 'This folder does not use worktrees.',
  'task.flowRunning': 'The flow is still running.',
  'task.stopBeforeDiscard': 'Stop the run before discarding the changes.',
  'merge.waitRun': 'Wait for the run to finish before merging.',
  'merge.arenaOpen': 'The task has an open Arena: pick a proposal before merging.',
  'merge.flowRunning': 'The flow is still running: wait for it to finish.',
  'adapter.missing': 'No adapter is installed for {provider}.',
  'worktrees.notFound': 'Worktree “{key}” does not exist in .hub/worktrees.',
  'worktrees.taskRunning': 'Cannot delete the worktree of a running task (“{task}”).',
  'worktrees.arenaOpen': 'Cannot delete the worktree of an open Arena.',
  'repo.notGit': 'This folder is not a git repository.',
  'city.buildingNotFound': 'Building “{scope}” was not found, so its interior cannot be organized.',
  'city.organizeInteriorFailed':
    'Could not organize the interior of “{module}” with the cheap models available. Check your quotas or try again.',
  'city.organizeFailed': 'Could not organize the city with the cheap models available. Check your quotas or try again.',
  'city.moduleNotFound': 'Module “{module}” was not found in the city hierarchy.',
  'city.invalidScope': 'Invalid building scope.',
  'memory.decisionGone': 'That decision no longer exists.',
  'memory.contextNotDeletable': 'CONTEXT.md is edited, not deleted, from here.',
  'memory.decisionNeedsContent': 'The decision needs a title and content.',
  'memory.noteNeedsContent': 'The note needs a title and content.',
  // Diff panel (TaskDiff.reasonMsg).
  'diff.notGit': 'The project is not a git repository: agents work directly in the folder.',
  'diff.mergedInto': 'Merged into {target}.',
  'diff.discarded': 'Changes discarded.',
  'diff.noWorktree': 'The task has no worktree yet.',
  'diff.detachedHead': 'Your repository is on a detached HEAD: switch to a branch to compare.',
  // Git.
  'git.detachedImpact': 'Your repository is on a detached HEAD: switch to a branch to compute the impact.',
  'git.detachedMerge': 'Your repository is on a detached HEAD: switch to a branch before merging.',
  'git.noWorktreeToMerge': 'The task has no worktree to merge.',
  'git.noWorktree': 'The task has no worktree.',
  'git.nothingToMerge': 'There are no changes to merge.',
  'git.mergeFailed': 'Could not merge ({detail}). Your branch {target} was left as it was.',
  'git.mergeConflicts': 'Could not merge: conflicts in {files}. Your branch {target} was left as it was.',
  'git.mergeFailedGeneric': 'Could not merge. Your branch {target} was left as it was.',
  'git.dirtyTarget': 'You have unsaved changes in {target}. Commit or stash them before merging.',
  'git.proposalGone': "That proposal's worktree no longer exists.",
  'git.baseBranchMissing': 'Base branch “{branch}” was not found locally or on origin.',
  'git.branchMissing': 'Branch “{branch}” was not found.',
  'git.targetBranchMissing': 'Target branch “{branch}” was not found.',
  'shell.worktreeMissing': 'The worktree folder does not exist: {path}',
  // Workspace.
  'workspace.folderMissing': 'Folder “{path}” does not exist.',
  'workspace.noRepoOpen': 'No repository is open in the workspace.',
  'workspace.profileNameEmpty': 'The profile name cannot be empty.',
  'workspace.repoNotOpen': 'Repository “{repo}” is not open.',
  'workspace.lastRepo': 'At least one repository must stay open.',
  'workspace.repoBusy': 'Cannot close “{repo}” while it has agents working.',
  // Prompt & rules library.
  'library.unavailable': 'The prompt and rules library is not available.',
  'library.ruleGone': 'The rule no longer exists.',
  'library.promptGone': 'The prompt no longer exists.',
  'library.badRuleSlug': 'Rule slug “{slug}” is not valid.',
  'library.badSlug': 'Slug “{slug}” is not valid.',
  'library.ruleNeedsTitle': 'The rule needs a title.',
  'library.promptNeedsTitle': 'The prompt needs a title.',
  'library.ruleNeedsBody': 'The rule needs content.',
  'library.promptNeedsBody': 'The prompt needs content.',
  'library.unknownScope': 'Unknown scope: “{scope}”.',
  'library.scopeRepoMissing': 'The scope repository is missing.',
  'library.scopeProfileMissing': 'The scope profile is missing.',
  'library.ruleSlugTaken': 'A rule with slug “{slug}” already exists in that scope.',
  'library.promptSlugTaken': 'A prompt with slug “{slug}” already exists in that scope.',
  // Command permissions (PermissionRequest.reasonMsg).
  'permission.emptyCommand': 'empty command',
  'permission.compound': 'chaining, redirecting or substituting commands is not allowed; run a single command',
  'permission.dangerousArgs': 'arguments that write or delete are not allowed',
  'permission.outsideCwd': "the command must run inside the task's worktree",
  'permission.pathOutside': 'path outside the worktree ({path})',
  'permission.notAllowed': 'command is not in the allowed list (Settings · Allowed commands): {command}',
  'permission.notInList': 'command outside the allowed list',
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

/**
 * Params that carry another coded message inside this one: `<name>` (its English text),
 * `<name>Code` and the inner params namespaced as `<name>.<key>`, so they can never collide
 * with the outer ones. The desktop's describeMsg re-renders `<name>` from `core.<name>Code`.
 */
export function nestMsg(name: string, inner: Msg): MsgParams {
  const out: MsgParams = { [name]: inner.message, [`${name}Code`]: inner.code };
  for (const [k, v] of Object.entries(inner.params ?? {})) out[`${name}.${k}`] = v;
  return out;
}

export function noticeEvent(tone: 'info' | 'warn', m: Msg): Extract<HubEvent, { t: 'notice' }> {
  return { t: 'notice', tone, msg: m };
}

export function errorEvent(err: unknown): Extract<HubEvent, { t: 'error' }> {
  return { t: 'error', msg: toErrorMsg(err) };
}
