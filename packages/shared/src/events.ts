import type { Msg } from './messages';
import type {
  LocalModelFit,
  LocalRecommendation,
  MachineInfo,
  FlowIssueView,
  WorktreeView,
  SimilarWork,
  WeeklyReport,
  ArenaView,
  Building,
  CityBreadcrumb,
  CityImpact,
  CliToolStatus,
  BuildingPlan,
  CodeGraphStats,
  CodeIndexStatus,
  DocCandidate,
  DoctorFixAction,
  DoctorReport,
  FileDiff,
  GameView,
  CityRoad,
  FlowEntry,
  TaskDiff,
  AssignmentTable,
  AutomationPatch,
  FixFailReason,
  AutomationSkipReason,
  FixRef,
  HubSettings,
  RouteStep,
  ImportedTicket,
  LanguageSlice,
  MemoryEntry,
  MemorySource,
  ModelPrice,
  ModelRef,
  PermissionRequest,
  PrDetail,
  GhProfile,
  PrPanelError,
  PrStateFilter,
  PrSummary,
  QuotaForecast,
  QuotaWindow,
  RepoRef,
  ReusablePrompt,
  ReusableRule,
  Role,
  Run,
  Snapshot,
  Task,
  Usage,
  WorkflowView,
  WorkspaceProfile,
} from './types';
import type { PublishInput, PublishPhase, PublishView } from './publish';

/** Events from core to UI (SPEC §14, plus snapshot/task.updated/workflow.updated for state sync). */
/** One row of the priority table as the router would walk it now (`key` is 'default' or the row's levels). */
export interface RoutePreview {
  key: string;
  steps: RouteStep[];
  chosen?: string;
}

/** `table: null` asks the core to restore the built-in table (the desktop does not import the router). */
export type SettingsPatch = Omit<Partial<HubSettings>, 'table' | 'automation'> & { table?: AssignmentTable | null; automation?: AutomationPatch };

export type RunningCommand = { command: string; startedAt: string };

export type HubEvent =
  | { t: 'snapshot'; snapshot: Snapshot }
  | { t: 'task.created'; task: Task }
  | { t: 'task.updated'; task: Task }
  | { t: 'task.classified'; taskId: string; level: number; reasons: string[]; reasonMsgs?: Msg[] }
  | { t: 'run.started'; run: Run }
  | { t: 'run.updated'; run: Run }
  | { t: 'run.output'; runId: string; chunk: string }
  | { t: 'run.backlog'; runId: string; chunks: string[] }
  /** Shell commands the agent has running right now, written as in the run output. Empty when they end. */
  | { t: 'run.commands'; runId: string; commands: RunningCommand[] }
  | { t: 'run.file_changed'; runId: string; path: string; module: string }
  | { t: 'run.usage'; runId: string; usage: Usage }
  | { t: 'run.finished'; runId: string; ok: boolean; underBudget: boolean }
  | { t: 'quota.updated'; window: QuotaWindow }
  | { t: 'forecast.updated'; forecasts: QuotaForecast[] }
  | { t: 'worktrees.listed'; worktrees: WorktreeView[] }
  | { t: 'memory.listed'; entries: MemoryEntry[]; contextMd: string; query?: string }
  | { t: 'memory.docs'; candidates: DocCandidate[] }
  | { t: 'task.similar'; taskId: string; matches: SimilarWork[] }
  | { t: 'report.ready'; report: WeeklyReport }
  /** Answer to `machine.info`: identity is cached by the core, RAM and disk are read fresh. */
  | { t: 'machine.info'; machine: MachineInfo }
  | {
      t: 'local.testResult';
      ok: boolean;
      ids: string[];
      fits?: LocalModelFit[];
      machine?: MachineInfo;
      recommendations?: LocalRecommendation[];
      ms?: number;
      jsonSchema?: boolean;
      msg?: Msg;
    }
  /** What each row of the priority table would pick now; pushed after settings, catalog and quota changes. */
  | { t: 'routing.preview'; preview: RoutePreview[] }
  | { t: 'settings.updated'; settings: HubSettings; prices: ModelPrice[]; models?: ModelRef[] }
  | {
      t: 'switch.proposed';
      taskId: string;
      from: ModelRef;
      to: ModelRef;
      /** English text (`reasonMsg.message`). */
      reason: string;
      /** `quota.switch.*` (Fase 18). */
      reasonMsg?: Msg;
      /** ISO time at which the switch happens if nobody answers. */
      autoAt: string;
    }
  | { t: 'switch.confirmed' | 'switch.cancelled' | 'switch.undone'; taskId: string }
  | { t: 'handoff.written'; taskId: string; handoffId: string }
  | { t: 'workflow.step'; taskId: string; module: string; step: number; total: number; role: Role }
  | { t: 'workflow.updated'; workflow: WorkflowView }
  | { t: 'workflow.finished'; id: string; taskId: string; module: string; slug: string }
  | {
      t: 'city.updated';
      scope?: string[];
      breadcrumbs?: CityBreadcrumb[];
      buildings: Building[];
      roads?: CityRoad[];
      customized?: boolean;
      repoLanguages?: LanguageSlice[];
    }
  | { t: 'city.impact'; impact?: CityImpact }
  | { t: 'game.updated'; game: GameView }
  | { t: 'arena.updated'; arena: ArenaView }
  | { t: 'arena.diff'; arenaId: string; runId: string; diff: TaskDiff }
  /** A reward to celebrate: "+120 XP" over the building, achievement unlocked. */
  | {
      t: 'game.reward';
      amount: number;
      /** XP kind (`flow_done`, …, `goal_claimed`) or `'achievement'`: the desktop labels it with `xp.<kind>` / `achievements.<id>.name`. */
      kind?: string;
      /** @deprecated Spanish fallback; use `kind` / `achievement.id`. */
      label: string;
      module?: string;
      /** `name` is a Spanish fallback; use `id`. */
      achievement?: { id: string; name: string; cosmetic: string };
    }
  | { t: 'xp.gained'; amount: number; reason: string }
  | { t: 'achievement.unlocked'; id: string }
  | { t: 'flows.updated'; flows: FlowEntry[] }
  | {
      t: 'flow.generated';
      yaml: string;
      model: string;
      /** English `path: message` lines; `issues` carries the same warnings coded for the UI. */
      warnings: string[];
      issues?: FlowIssueView[];
      suggestedCommands?: string[];
      source?: string;
    }
  | { t: 'permission.requested'; request: PermissionRequest }
  | { t: 'permission.resolved'; requestId: string; decision: 'once' | 'always' | 'deny' }
  | { t: 'ticket.imported'; input: string; ticket?: ImportedTicket; error?: string; errorMsg?: Msg }
  | { t: 'shell.opened'; taskId: string; cwd: string; shell: string }
  | { t: 'shell.output'; taskId: string; data: string }
  | { t: 'shell.closed'; taskId: string; code?: number }
  | { t: 'workspace.profiles'; profiles: WorkspaceProfile[]; repos: RepoRef[] }
  | { t: 'task.diff'; diff: TaskDiff }
  /** The publish card of a task: what `publish.open` answers, and each change after it. */
  | { t: 'publish.view'; taskId: string; view?: PublishView; error?: Msg }
  | { t: 'publish.phase'; taskId: string; phase: PublishPhase }
  | { t: 'publish.done'; taskId: string; number: number; url: string }
  | { t: 'git.branches'; current?: string; branches: string[] }
  | { t: 'cli.status'; tools: CliToolStatus[] }
  /** System & workspace diagnostic report (Plan 4, Fase 14.3). */
  | { t: 'doctor.report'; report: DoctorReport }
  | {
      t: 'pr.listed';
      state: PrStateFilter;
      prs: PrSummary[];
      viewerLogin?: string;
      updatedAt: string;
      pollingMs?: number;
      error?: PrPanelError;
    }
  | { t: 'pr.detailed'; detail: PrDetail; updatedAt: string }
  | { t: 'pr.detailError'; number: number; msg: Msg }
  | { t: 'pr.diff'; number: number; files: FileDiff[]; error?: string; msg?: Msg }
  | { t: 'pr.checkLog'; number: number; runId: string; log: string; truncated: boolean; error?: string; msg?: Msg }
  /** Answer to `gh.profile`: `profile` on success, otherwise `error` (English) plus its coded `msg`. */
  | { t: 'gh.profile'; login: string; profile?: GhProfile; error?: string; msg?: Msg }
  | { t: 'pr.actionResult'; action: string; number?: number; ok: boolean; url?: string; msg: Msg }
  | { t: 'library.updated'; rules: ReusableRule[]; prompts: ReusablePrompt[] }
  | { t: 'codeIndex.updated'; status: CodeIndexStatus }
  | { t: 'codeGraph.stats'; stats: CodeGraphStats }
  | { t: 'codeGraph.plan'; plan: BuildingPlan }
  | { t: 'codeGraph.planError'; module: string; error: string }
  /** Non-error information for a toast (budget alerts, automatic triggers). */
  | {
      t: 'notice';
      tone: 'info' | 'warn';
      msg: Msg;
      /** Source repo name for notices forwarded from an inactive repo. */
      repo?: string;
      /** Task and run the notice is about (`tests.failed`, Fase 22), so the desktop can offer a fix. */
      taskId?: string;
      runId?: string;
    }
  /**
   * Answer to `automation.fix`: an agent is on its way (`ok`), or why not. `message` says what happened.
   * `repoPath` is set by the Workspace when the answer comes from an inactive repo.
   */
  | { t: 'automation.result'; fix: FixRef; ok: boolean; taskId?: string; reason?: FixFailReason; message?: Msg; auto?: boolean; repoPath?: string }
  /** The automatic mode sent an agent (Fase 22 §5). `repoPath` names the repo, which may not be the active one. */
  | { t: 'automation.launched'; fix: FixRef; taskId: string; repoPath?: string }
  /** The automatic mode hit its daily cap; sent once per local day and repo. */
  | { t: 'automation.capReached'; cap: number; repoPath?: string }
  /** The automatic mode saw an error but sent no agent, and why. No bubble: for history and tests. */
  | { t: 'automation.skipped'; fix: FixRef; reason: AutomationSkipReason; repoPath?: string }
  /** Answer to `browser.shot`: `data` is base64, absent when the screenshot could not be read (Fase 27). */
  | { t: 'browser.shot'; runId: string; file: string; data?: string }
  /** Answer to `task.file`: `data` is base64, absent when the file could not be read. */
  | { t: 'task.file'; taskId: string; file: string; data?: string }
  | { t: 'error'; msg: Msg };

/** Commands from UI to core. */
export type HubCommand =
  | { c: 'hello' }
  | { c: 'switch.confirm'; taskId: string }
  | { c: 'switch.cancel'; taskId: string }
  | { c: 'switch.undo'; taskId: string }
  | { c: 'task.create'; title: string; description?: string; model?: string; baseBranch?: string; repoPath?: string; ruleSlugs?: string[]; module?: string }
  | { c: 'run.start'; taskId: string; model?: string; prompt?: string; /** Start from this similar task's handoff. */ reuseFrom?: string }
  | { c: 'task.similar'; taskId: string }
  | { c: 'report.get'; days?: 7 | 30 }
  /** Run the task by itself when its model has quota again (or stop waiting). */
  | { c: 'run.queue'; taskId: string; queued: boolean }
  /** Kanban moves, title/description/baseBranch edits and manual model choice; model null = back to the router. */
  | { c: 'task.update'; taskId: string; status?: Task['status']; model?: string | null; title?: string; description?: string | null; baseBranch?: string | null; ruleSlugs?: string[] | null; testUrl?: string | null }
  /** `table: null` restores the built-in priority table. */
  | { c: 'settings.update'; patch: SettingsPatch }
  /** Probe a local OpenAI-compatible server without saving anything; answers with `local.testResult`. */
  | { c: 'local.test'; baseUrl: string; apiKey?: string }
  /** This computer's RAM, disk and identity for Settings > Local AI, with or without a local server; answers with `machine.info`. */
  | { c: 'machine.info' }
  /** Re-read the model lists of every installed provider (pushed back as `settings.updated`). */
  | { c: 'models.refresh' }
  | { c: 'price.update'; price: ModelPrice }
  | { c: 'run.cancel'; runId: string }
  | { c: 'run.backlog'; runId: string }
  /** "Pasar la posta": hand the task to another model with a handoff (SPEC §6.3). */
  | { c: 'handoff.pass'; taskId: string; toModel: string; note?: string }
  /** Flows (SPEC §9): save validates and writes .hub/flujos/<slug>.yaml. */
  | { c: 'flow.save'; yaml: string; previousSlug?: string }
  | { c: 'flow.delete'; slug: string }
  | { c: 'flow.generate'; description: string }
  /** Generate a flow YAML + suggested safe commands by reading CLAUDE.md / repo conventions (Plan 4, Fase 11.3). */
  | { c: 'flow.generateFromRepo' }
  /** Answer a live interactive command permission request (Plan 4, Fase 11.1). */
  | { c: 'permission.respond'; requestId: string; decision: 'once' | 'always' | 'deny' }
  /** Import title, description, checklist & suggested base branch from Jira, GitHub Issues or Linear (Plan 4, Fase 11.4). */
  | { c: 'ticket.import'; input: string }
  /** Interactive shell PTY bound to a task's worktree (Plan 4, Fase 12.2). */
  | { c: 'shell.open'; taskId: string; cols?: number; rows?: number }
  | { c: 'shell.input'; taskId: string; data: string }
  | { c: 'shell.resize'; taskId: string; cols: number; rows: number }
  | { c: 'shell.close'; taskId: string }
  | { c: 'flow.apply'; taskId: string; slug: string; supervised?: boolean }
  | { c: 'workflow.pause'; taskId: string }
  /** Resume after a pause; after a budget stop the limit grows by 50 %. */
  | { c: 'workflow.resume'; taskId: string }
  | { c: 'workflow.cancel'; taskId: string }
  /** Human approval step (Fase 6.2): approve to continue, or reject with a note to repeat the previous step. */
  | { c: 'workflow.approve'; workflowRunId: string; note?: string; nextInstructions?: string; skipNext?: boolean }
  | { c: 'workflow.checkpointDiff'; workflowRunId: string }
  /** The person logged in: start the waiting browser step (Fase 27). */
  | { c: 'workflow.browserReady'; workflowRunId: string }
  /** Open the browser window of the waiting step again (Fase 27). */
  | { c: 'workflow.browserOpen'; workflowRunId: string }
  /** Read one screenshot of a run's browser report; answers with the `browser.shot` event. */
  | { c: 'browser.shot'; runId: string; file: string }
  /** Read a Markdown file or image of the task's worktree for its preview; answers with the `task.file` event. */
  | { c: 'task.file'; taskId: string; file: string }
  | { c: 'workflow.reject'; workflowRunId: string; note: string }
  /** Build the publish card. `base` recomputes the file list against another target. */
  | { c: 'publish.open'; taskId: string; base?: string }
  /** The person pressed Publish: the only command that commits, pushes and opens the PR. */
  | { c: 'publish.send'; taskId: string; input: PublishInput }
  | { c: 'publish.discard'; taskId: string }
  /** Send the hook error of the last attempt to an agent. */
  | { c: 'publish.fix'; taskId: string }
  | { c: 'task.diff'; taskId: string }
  | { c: 'game.claim'; goalId: string; week: string }
  | { c: 'cosmetic.equip'; id: string; equipped: boolean }
  | { c: 'city.enter'; scope: string[] }
  | { c: 'city.relayout'; scope?: string[] }
  /** Ask a cheap model to group the repo's folder tree (or a building's interior) into clean modules and save `.hub/city.json`. */
  | { c: 'city.organize'; scope?: string[] }
  /** Drop custom/AI children for a building scope and return to automatic folder detection. */
  | { c: 'city.resetScope'; scope: string[] }
  /** Compute (or clear) Impact X-Ray for a task or git branch against the active city view (Plan 4, Fase 10.2). */
  | { c: 'city.impact'; taskId?: string; branch?: string }
  | { c: 'workflow.removeStep'; workflowRunId: string; index: number }
  | { c: 'worktrees.list' }
  | { c: 'worktrees.remove'; keys: string[] }
  /** Context Hub explorer (Fase 8.1–8.3). */
  | { c: 'memory.list'; source?: MemorySource; module?: string; paths?: string[]; days?: number }
  | { c: 'memory.search'; query: string; source?: MemorySource; module?: string; paths?: string[]; days?: number }
  | { c: 'memory.update'; source: 'decision' | 'note' | 'context'; ref: string; title?: string; body: string }
  | { c: 'memory.createNote'; title: string; body: string; module?: string }
  | { c: 'memory.delete'; source: MemorySource; ref: string }
  | { c: 'memory.listDocs' }
  | { c: 'memory.importDocs'; paths: string[] }
  /** Canvas, live view: one more step on a flow run; it runs when its turn comes (now, if the flow had finished). */
  | { c: 'workflow.addStep'; workflowRunId: string; step: { role: string; model?: string; name?: string; instructions?: string; message?: string }; at?: number }
  | { c: 'arena.start'; taskId: string; models: string[] }
  | { c: 'arena.pick'; arenaId: string; runId: string }
  | { c: 'arena.cancel'; arenaId: string }
  | { c: 'arena.diff'; arenaId: string; runId: string }
  | { c: 'task.merge'; taskId: string }
  /** Reverse-merges target into the worktree and launches an implementer agent to resolve conflicts (Fase 7.4). */
  | { c: 'task.resolveConflicts'; taskId: string; model?: string; /** false = stop in review instead of merging when done (default true). */ autoMerge?: boolean }
  | { c: 'task.discard'; taskId: string }
  /** Multi-repo workspace commands (Plan 2, Fase 9.4, ADR-0022). */
  | { c: 'workspace.addRepo'; path: string }
  | { c: 'workspace.switchRepo'; path: string }
  | { c: 'workspace.removeRepo'; path: string }
  /** Workspace profiles grouping repositories (Plan 4, Fase 13.2). */
  | {
      c: 'workspace.saveProfile';
      profile: { id?: string; name: string; color?: string; repos: string[]; allowedCommands?: string[]; favoriteFlows?: string[] };
    }
  | { c: 'workspace.deleteProfile'; profileId: string }
  /** Refresh git branch list for the active repository. */
  | { c: 'git.branches' }
  /** Re-probe installed CLI tools and login state (SPEC §12.1 #7). */
  | { c: 'cli.refresh' }
  /** Run full Nexo Doctor diagnostics or apply a 1-click fix (Plan 4, Fase 14.3). */
  | { c: 'doctor.run' }
  | { c: 'doctor.fix'; action: DoctorFixAction }
  /** Interactive GitHub PRs & CI panel (Plan 5, Fase 15). */
  | { c: 'pr.list'; state?: PrStateFilter; force?: boolean }
  | { c: 'pr.detail'; number: number; force?: boolean }
  | { c: 'pr.diff'; number: number }
  | { c: 'pr.checkLog'; number: number; runId: string; checkName?: string }
  | { c: 'pr.watch'; active: boolean; state?: PrStateFilter; number?: number }
  | { c: 'pr.comment'; number: number; body: string }
  | { c: 'pr.review'; number: number; event: 'approve' | 'request_changes' | 'comment'; body?: string }
  | { c: 'pr.merge'; number: number; method: 'squash' | 'merge' | 'rebase'; deleteBranch?: boolean }
  /** Mark a draft ready for review (`undo`: back to draft). User action only, never automatic (Fase 24). */
  | { c: 'pr.ready'; number: number; undo?: boolean }
  /** Bring the head branch up to date with its base (merge, or `rebase`). User action only (Fase 24). */
  | { c: 'pr.updateBranch'; number: number; rebase?: boolean }
  | { c: 'pr.rerunCheck'; number: number; runId: string; failedOnly?: boolean }
  | { c: 'pr.create'; title: string; body?: string; head: string; base?: string; draft?: boolean }
  | { c: 'pr.checkoutTask'; number: number }
  | { c: 'pr.fixCi'; number: number; runId?: string; checkName?: string; logExcerpt?: string }
  | { c: 'pr.addressReview'; number: number; commentIds?: number[] }
  /** A GitHub user's profile card data (Fase 23). `isBot` skips the user query (e.g. from `PrSummary.authorIsBot`). */
  | { c: 'gh.profile'; login: string; isBot?: boolean }
  /**
   * Send an error to an agent (Fase 22). It always stops in review: never push, merge or comment on GitHub. Always
   * manual: only the core's automatic mode launches with `auto`, so a client cannot set it.
   */
  | { c: 'automation.fix'; fix: FixRef }
  /** Reusable prompts & rules library (Plan 5, Fase 16). */
  | { c: 'library.list' }
  | { c: 'library.seedDefaults' }
  | { c: 'rule.save'; rule: Omit<ReusableRule, 'id' | 'updatedAt'> & { id?: string } }
  | { c: 'rule.delete'; id: string }
  | { c: 'rule.toggleAutoApply'; id: string; autoApply: boolean }
  | { c: 'prompt.save'; prompt: Omit<ReusablePrompt, 'id' | 'usageCount' | 'updatedAt'> & { id?: string } }
  | { c: 'prompt.delete'; id: string }
  | { c: 'prompt.markUsed'; id: string }
  /** Code graph (Plan 5, Fase 17). */
  | { c: 'codeGraph.reindex' }
  | { c: 'codeGraph.stats' }
  | { c: 'codeGraph.setControl'; enabled: boolean }
  | { c: 'codeGraph.plan'; module: string; taskId?: string }
  /** Dev only: pretend a provider's 5 h quota reached pct. */
  | { c: 'dev.simulateQuota'; provider: 'claude' | 'gemini'; pct: number };

export type HubEventType = HubEvent['t'];
