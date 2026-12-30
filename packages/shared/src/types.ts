import type { Msg } from './messages';

export type Provider = 'claude' | 'gemini' | 'opencode' | 'local';

export type Role =
  | 'planner'
  | 'investigator'
  | 'implementer'
  | 'reviewer'
  | 'tester'
  | 'docs'
  | 'arena'
  | 'approval'
  | 'publish'
  | 'parallel'
  | 'custom';

export type TaskStatus = 'todo' | 'running' | 'review' | 'done';

export interface ModelRef {
  provider: Provider;
  model: string;
  /** Short display name, e.g. "Gemini 4 Neon". */
  label: string;
}

export type MemorySource = 'decision' | 'handoff' | 'context' | 'note' | 'doc';

export interface MemoryEntry {
  id: string;
  source: MemorySource;
  ref: string;
  title: string;
  body: string;
  at: string;
  module?: string;
  taskId?: string;
  authorModel?: string;
  files?: string[];
  score?: number;
  editable: boolean;
  /** Handoffs only: the parts of `body`, so the UI can word the headings (`body` is the English fallback). */
  sections?: MemorySection[];
  /** Handoffs with no task title or goal: the task id the UI names them by (`title` is the English fallback). */
  untitledId?: string;
}

export type MemorySectionKind = 'goal' | 'done' | 'pending' | 'decisions' | 'risks';

export interface MemorySection {
  kind: MemorySectionKind;
  /** Data text; list sections come as Markdown bullets. */
  text: string;
}

export interface DocCandidate {
  path: string;
  sizeKb: number;
  sections: number;
  imported: boolean;
}

export interface ReviewDraftComment {
  path: string;
  line: number;
  body: string;
}

/** Local PR review draft written by the Reviewer agent via MCP (Fase 7.5); never posted to GitHub. */
export interface ReviewDraft {
  taskId: string;
  summary: string;
  comments: ReviewDraftComment[];
  prUrl?: string;
  prNumber?: number;
  authorModel?: string;
  at: string;
}

/** Browser testing, per repository (Fase 27). */
export interface BrowserSettings {
  url?: string;
  /** Reminder shown to the person when they are asked to log in. Never sent to an agent. */
  hints?: string;
  hosts?: string[];
}

export interface BrowserCheck {
  criterion: string;
  result: 'pass' | 'fail' | 'blocked';
  note?: string;
  /** File name inside the run's browser folder. */
  screenshot?: string;
}

export interface BrowserReport {
  runId: string;
  url: string;
  /** Tested at the repository's address: it may not serve this task's changes. */
  fromRepo: boolean;
  summary?: string;
  /** Empty until the agent reports. */
  checks: BrowserCheck[];
  at: string;
}

/** The flow is waiting for the person to log in and confirm. */
export interface BrowserLoginView {
  /** The window is being opened: it cannot be confirmed yet. */
  opening: boolean;
  url?: string;
  fromRepo?: boolean;
  hints?: string;
  /** What the agent could not check last time. */
  reason?: string;
  /** The same, when Nexo wrote it: shown instead of `reason`. */
  reasonMsg?: Msg;
}

export interface Task {
  id: string;
  title: string;
  /** Optional detailed context, acceptance criteria or notes sent to the agent. */
  description?: string;
  /** Optional existing git branch this task branches from, diffs against and merges into. */
  baseBranch?: string;
  level: number;
  status: TaskStatus;
  module: string;
  model: ModelRef;
  tokens: number;
  workflowSlug?: string;
  /** Slugs of ReusableRule explicitly attached to this task (Plan 5, Fase 16). */
  ruleSlugs?: string[];
  /** true = model chosen by hand; the router never changes it (SPEC §7.3). */
  manual?: boolean;
  /** Why the classifier picked this level (SPEC §7.1): LLM labels in the UI language, or the heuristic's in English. */
  reasons?: string[];
  /** Heuristic reasons as codes (`router.reason.*`, Fase 18); absent for LLM labels and older rows. */
  reasonMsgs?: Msg[];
  estimatedTokens?: number;
  /** The router's priority chain walk for this task: which steps were skipped and why (Fase 19). */
  routeSteps?: RouteStep[];
  /** Waiting for quota: starts by itself when its model's provider has quota again (ADR-0017). */
  queuedAt?: string;
  /** Local PR review draft written by a Reviewer step (Fase 7.5). */
  reviewDraft?: ReviewDraft;
  /** Address that serves this task's changes, for browser testing (Fase 27). */
  testUrl?: string;
  /** The latest browser test of the task (Fase 27). */
  browserReport?: BrowserReport;
}

export interface Usage {
  input: number;
  output: number;
  reasoning?: number;
  cached?: number;
}

export type RunStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface Run {
  id: string;
  taskId: string;
  role: Role;
  model: ModelRef;
  startedAt: string;
  status: RunStatus;
  endedAt?: string;
  tokens: number;
  costUsd: number;
  /** Set when this run started from a handoff. */
  handoffFrom?: string;
  /** Set when this run is a contender of an Arena. */
  arenaId?: string;
  summary?: string;
  error?: string;
}

export interface QuotaWindow {
  provider: Provider;
  model: string;
  window: '5h' | '7d';
  usedPct: number;
  resetsAt: string;
  source: 'cli' | 'estimated';
  /** The window reset since the last report: its real use is unknown until a CLI reports again. */
  stale?: boolean;
}

export interface ActiveAgent {
  runId: string;
  provider: Provider;
  model: string;
  role: Role;
  /** File the agent is touching right now, for the hover tooltip. */
  file?: string;
}

export interface WorkflowStage {
  workflow: string;
  step: number;
  total: number;
  role: Role;
}

export interface BuildingFileStat {
  path: string;
  loc: number;
  churn30d: number;
}

export interface ExternalDep {
  module: string;
  direction: 'in' | 'out';
  weight: number;
}

export interface CityBreadcrumb {
  module: string;
  paths: string[];
}

/** Language breakdown slice (GitHub-style), sorted largest first (Plan 4, Fase 10.1). */
export interface LanguageSlice {
  name: string;
  color: string;
  loc: number;
  /** Share 0..100 rounded to 1 decimal place. */
  pct: number;
}

/** Impact X-Ray result for a task or git branch (Plan 4, Fase 10.2). */
export interface CityImpact {
  kind: 'task' | 'branch';
  id: string;
  label: string;
  baseBranch: string;
  files: string[];
  /** Affected modules in the active city view, with changed file count per module. */
  modules: { module: string; files: number }[];
  totalFiles: number;
}

export interface Building {
  module: string;
  footprint: { w: number; d: number };
  /** log(LOC) based height, without earned floors. */
  baseHeight: number;
  /** Lines of code (tokei, or Hub IA's own count) and tracked files. */
  loc?: number;
  files?: number;
  floorsEarned: number;
  churn30d: number;
  position: { x: number; y: number };
  activeAgents: ActiveAgent[];
  currentStage?: WorkflowStage;
  /** Plan 3 (City Drill-Down): true when this building contains navigable sub-modules. */
  hasChildren?: boolean;
  /** Number of immediate sub-modules inside this building. */
  childCount?: number;
  /** Repo-relative folder/file prefixes represented by this building. */
  paths?: string[];
  /** Largest / hottest source files inside this building (leaf view & Archivos tab). */
  topFiles?: BuildingFileStat[];
  /** Imports crossing the boundary of the current sub-city scope. */
  externalDeps?: ExternalDep[];
  /** GitHub-style language composition for this building or sub-building (Plan 4, Fase 10.1). */
  languages?: LanguageSlice[];
  /** Count of test/spec files inside this building (Plan 4, Fase 10.3). */
  testFiles?: number;
  /** Count of non-test source files inside this building (Plan 4, Fase 10.3). */
  codeFiles?: number;
}

/** A street: modules joined by imports (SPEC §10.1), drawn along the grid corridors. */
export interface CityRoad {
  from: string;
  to: string;
  weight: number;
  /** World coordinates (x, z on the ground). */
  path: { x: number; y: number }[];
}

export interface WorkflowStepView {
  role: Role;
  /** Display name (step name or role label). */
  label?: string;
  /** The step's own name, when the flow gives it one; otherwise the UI names it by `role`. */
  name?: string;
  model?: ModelRef;
  fallback?: ModelRef;
  /** Approval step message shown to the user. */
  message?: string;
  /** Retry jump on failure (Fase 6.3). */
  onFail?: { goto: number; label: string; max: number };
  /** 1-based attempt number when retries have happened (e.g. 2 of max+1). */
  attempt?: number;
  /** Project tests semaphore for this step's latest run (Fase 7.3). */
  tests?: { ok: boolean; durationMs: number; tail?: string };
  /** Parallel step branches (Fase 6.4): 2–3 sub-steps run concurrently in isolated worktrees. */
  branches?: WorkflowStepView[];
  state: 'done' | 'active' | 'pending' | 'failed' | 'paused' | 'waiting_approval';
  /** Tokens spent by this step so far (all its runs). */
  tokens?: number;
  maxTokens?: number;
  estimate?: number;
  runIds?: string[];
}

export type WorkflowStatus = 'running' | 'paused' | 'waiting_approval' | 'done' | 'failed' | 'cancelled';

export interface CheckpointFile {
  path: string;
  status: FileDiff['status'];
  additions: number;
  deletions: number;
}

/** The card shown when a supervised flow stops after a step (Fase 26). */
export interface CheckpointView {
  /** 0-based index of the step that just finished. */
  step: number;
  /** English step label (agentStepLabel). */
  label: string;
  /** Role id when the step has no name, for UI translation. */
  role?: Role;
  /** Model of the step's last run. */
  model?: ModelRef;
  tokens: number;
  tests?: { ok: boolean; durationMs: number };
  /** undefined = no snapshot / git failed. */
  files?: CheckpointFile[];
  /** Total changed files (`files` is capped at 50). */
  filesTotal?: number;
  handoff?: { done: string[]; pending: string[]; risks?: string };
  next?: { step: number; label: string; role?: Role; model?: ModelRef; instructions?: string; editable: boolean };
  at: string;
}

export interface WorkflowView {
  slug: string;
  name: string;
  module: string;
  taskId: string;
  steps: WorkflowStepView[];
  /** Live core: one execution of a flow on a task (SPEC §9.3). */
  id?: string;
  status?: WorkflowStatus;
  step?: number;
  tokens?: number;
  budget?: number;
  /** Why it stopped (budget, failure, user). English for coded notes; old rows keep their stored text. */
  note?: string;
  /** Coded note (Fase 18): the desktop renders it with describeMsg; absent on rows written before it. */
  noteMsg?: Msg;
  startedAt?: string;
  supervised?: boolean;
  checkpoint?: CheckpointView;
  /** Set while a browser step waits for the person to log in (Fase 27). */
  browserLogin?: BrowserLoginView;
  /** Set while a publish step waits for the person to review the card and publish. */
  publish?: true;
}

/** One flow validation issue (same shape as @hub/workflows FlowIssue): `msg` lets the UI translate it. */
export interface FlowIssueView {
  path: string;
  /** YAML path keys, to label `path` in the UI language (issuePathLabel in @hub/workflows). */
  pathKeys?: (string | number)[];
  /** English text, or the raw parser text when there is no code. */
  message: string;
  msg?: Msg;
  line?: number;
}

/** A flow in the library: saved in .hub/flujos/ or built in (SPEC §9.4). */
export interface FlowEntry {
  slug: string;
  name: string;
  description?: string;
  yaml: string;
  source: 'template' | 'saved';
  /** Trigger summary in English; `triggerMsg` carries the code for the UI. */
  trigger: string;
  triggerMsg?: Msg;
  steps: number;
  /** Estimated tokens for a level-3 task. */
  estimate: number;
  /** Invalid file on disk: shown, never run. English, one issue per line; `issues` has them coded. */
  error?: string;
  issues?: FlowIssueView[];
  nextRun?: string;
}

export interface FileDiff {
  path: string;
  status: 'added' | 'modified' | 'deleted' | 'renamed';
  additions: number;
  deletions: number;
  patch: string;
  binary?: boolean;
  truncated?: boolean;
}

/** Changes of a task's worktree against the branch it started from (SPEC §5.4). */
export interface TaskDiff {
  taskId: string;
  available: boolean;
  /** Why there is no diff (no worktree, not git…), in English. */
  reason?: string;
  /** Coded `reason` (`diff.*`, `arena.finished`) for the UI language (Fase 18). */
  reasonMsg?: Msg;
  branch?: string;
  /** Branch the merge goes into. */
  target?: string;
  /** Files with merge conflicts when a merge attempt clashed (Fase 7.4). */
  conflicts?: string[];
  files: FileDiff[];
  /** Set when the diff is scoped to one supervised-flow step (Fase 26). */
  scope?: { kind: 'step'; step: number; label: string; workflowRunId: string };
}

export type RankId = 'aldea' | 'pueblo' | 'ciudad' | 'metropolis';

export interface PlayerState {
  xp: number;
  level: number;
  streakDays: number;
  rank?: RankId;
  /** @deprecated Spanish fallback; the desktop names the rank with `ranks.<rank>.*`. */
  rankName?: string;
  /** XP inside the current level and XP a level needs (SPEC §11.2: 500). */
  levelXp?: number;
  levelSize?: number;
}

export type CosmeticId = 'statue' | 'park' | 'drone' | 'watchtower' | 'golden_helmet' | 'night_mode' | 'exclusive_template' | 'crown';

/** The desktop names achievements with `achievements.<id>.*`; `name`/`description` are Spanish fallbacks. */
export interface AchievementView {
  id: string;
  name?: string;
  description?: string;
  progress: number;
  target: number;
  unlockedAt?: string;
  cosmetic: CosmeticId;
}

/** The desktop names cosmetics with `cosmetics.<id>.*`; `name`/`description` are Spanish fallbacks. */
export interface CosmeticView {
  id: CosmeticId;
  name?: string;
  description?: string;
  achievementId: string;
  unlocked: boolean;
  equipped: boolean;
}

export interface WeeklyGoalView {
  id: string;
  /** ISO week, e.g. 2026-W51. */
  week: string;
  /** Spanish fallbacks; the desktop names goals with `goals.<id>.*`. */
  name?: string;
  description?: string;
  progress: number;
  target: number;
  unit?: '%';
  /** "Less than target" goals (quota use). */
  lowerIsBetter?: boolean;
  xp: number;
  done: boolean;
  claimedAt?: string;
}

export interface XpEventView {
  /** XP kind (`flow_done`, `task_under_budget`, `handoff_ok`, `cross_review`, `goal_claimed`): the desktop labels it with `xp.<kind>`. */
  kind: string;
  amount: number;
  /** @deprecated Spanish fallback; use `kind`. */
  label?: string;
  at: string;
  module?: string;
}

export interface ArenaEntryView {
  runId: string;
  model: ModelRef;
  status: RunStatus;
  tokens: number;
  durationMs?: number;
  /** Diff against the Arena's starting point, once the run finished. */
  files?: number;
  additions?: number;
  deletions?: number;
  summary?: string;
}

/** Arena: 2–3 models on the same task in parallel; the user picks the best (SPEC §9.1). */
export interface ArenaView {
  id: string;
  taskId: string;
  status: 'running' | 'choosing' | 'done' | 'cancelled';
  entries: ArenaEntryView[];
  winnerRunId?: string;
  /** Set when the Arena is a step of a flow. */
  workflow?: { name: string; step: number; total: number };
  startedAt: string;
}

/** Everything the Logros screen and the map need (SPEC §11). */
export interface GameView {
  player: PlayerState;
  achievements: AchievementView[];
  cosmetics: CosmeticView[];
  goals: WeeklyGoalView[];
  recent: XpEventView[];
}

/** One row of the editable priority table (SPEC §7.2, Fase 19): an ordered chain of model ids. */
export interface PriorityRow {
  levels: number[];
  label: string;
  chain: string[];
}

/** Kept as an alias so existing imports keep working. */
export type AssignmentRow = PriorityRow;

export interface AssignmentTable {
  version: 2;
  /** Chain for every task whose level has no row. */
  defaultChain: string[];
  rows: PriorityRow[];
}

/** Legacy shape, read-only (Fase 19 migrates it). */
export interface AssignmentTableV1 {
  defaultModel: string;
  defaultClaude: string;
  rows: { levels: number[]; label: string; claude: string; gemini: string }[];
}

export type ThemeId = 'espresso' | 'ocean' | 'forest' | 'amethyst' | 'sunset' | 'obsidian';

/** Per-event system notification preferences (Plan 2, Fase 9.1 + Plan 4, Fase 14.2). Undefined = enabled. */
export interface NotificationPrefs {
  workflowFinished?: boolean;
  approvalPending?: boolean;
  quotaExhausted?: boolean;
  quotaRecovered?: boolean;
  testsFailed?: boolean;
  prOrCi?: boolean;
  /** Subtle Web Audio cues on workflow finish, approval and permission prompts (Fase 14.2). */
  sounds?: boolean;
}

/** Live interactive command permission request (Plan 4, Fase 11.1). */
export interface PermissionRequest {
  id: string;
  runId: string;
  taskId: string;
  taskTitle: string;
  command: string;
  /** English text (`reasonMsg.message` when coded). */
  reason: string;
  /** `permission.*` (Fase 18). */
  reasonMsg?: Msg;
  suggestedPrefix?: string;
  canAlwaysAllow: boolean;
  expiresAt: string;
}

/** External ticket imported from Jira, GitHub Issues or Linear (Plan 4, Fase 11.4). */
export interface ImportedTicket {
  source: 'github' | 'jira' | 'linear';
  key: string;
  url?: string;
  title: string;
  description: string;
  suggestedBranch?: string;
  labels?: string[];
}

/** Local optional API credentials for external trackers (stored locally, never in repo). */
export interface IntegrationSettings {
  jira?: { baseUrl?: string; email?: string; apiToken?: string };
  linear?: { apiKey?: string };
}

/**
 * Stand-in for a stored local api key in everything sent to the UI (`settings.updated`, snapshot).
 * A patch whose `local.apiKey` is absent or equals this keeps the stored key; `''` clears it.
 * Because of that, the mask itself cannot be used as a real key: the UI ignores it and the core reads it as "keep".
 */
export const LOCAL_API_KEY_MASK = '••••';

/** Machine-wide settings of the local OpenAI-compatible model server (Fase 19). */
export interface LocalSettings {
  /** Root of the OpenAI-compatible API, e.g. http://127.0.0.1:11434/v1. Empty = no local provider. */
  baseUrl?: string;
  /** Optional bearer token. Stored like the integration credentials; never logged. */
  apiKey?: string;
  /** Last model list the user saw (cache for the settings screen). */
  models?: { id: string; label: string }[];
  modelsAt?: number;
}

/** One step of a priority chain as the router saw it; `skipped` says why it was passed over. */
export interface RouteStep {
  model: string;
  skipped?: Msg;
}

/** Router and quota settings, editable in Ajustes. */
export interface HubSettings {
  table: AssignmentTable;
  /** Show the 6 s notice before switching provider (SPEC §7.4). */
  warnBeforeSwitch: boolean;
  /** 5 h usage that triggers a switch. */
  switchAtPct: number;
  /** Ask a cheap model to classify new tasks (falls back to heuristics). */
  llmClassifier: boolean;
  criticalModules: string[];
  effort: 'low' | 'medium' | 'high';
  /** Token cap for a run outside a flow; 0 = no cap (SPEC §8.5). */
  runBudgetTokens?: number;
  /** Safe command prefixes agents may run in the worktree (ADR-0008). */
  allowedCommands?: string[];
  /** OpenCode models offered in Hub IA, as provider/model ids (ADR-0014). None until the user picks. */
  opencodeModels?: string[];
  /**
   * Weekly % a provider may reach through automatic work (flows started by a
   * trigger). Past it, that work waits for the weekly reset (ADR-0017).
   */
  autoBudgetPct?: Partial<Record<Provider, number>>;
  /** Preferred code editor CLI for opening worktrees (Fase 7.2): code, cursor, zed… empty = auto-detect. */
  editor?: string;
  /** User-confirmed project test command run in the worktree (Fase 7.3). Never auto-run unconfirmed. */
  testCommand?: string;
  /** Per-event desktop notification toggles (Fase 9.1). */
  notifications?: NotificationPrefs;
  /** Closing the main window keeps Hub IA in the menu bar / tray (Fase 9.3). */
  minimizeToTray?: boolean;
  /** Browser testing address, notes and allowed sites. Belongs to one repository, never shared (Fase 27). */
  browser?: BrowserSettings;
  /** Lumi, the mascot (Fase 20). Undefined = on. */
  mascot?: boolean;
  /** Dark atmospheric background gradient theme (espresso, ocean, forest, amethyst, sunset, obsidian). */
  theme?: ThemeId;
  /** UI language, mirrored from the desktop (Fase 18 §4.4). Used only for content the core writes for the person. */
  locale?: 'es' | 'en';
  /** Reduce 3D GPU load: disables N8AO postprocessing and renders the code city on demand when idle. */
  lowGpu?: boolean;
  /** Optional local credentials for importing tickets from Jira or Linear (Plan 4, Fase 11.4). */
  integrations?: IntegrationSettings;
  /** System-wide quick capture shortcut (Plan 4, Fase 14.1). Undefined = 'CommandOrControl+Alt+N', '' = disabled. */
  quickCaptureShortcut?: string;
  /** Local model server (Fase 19). Global, per machine. */
  local?: LocalSettings;
  /** Model for the app's own work (classifier, flow generation, city organizing); cloud fallback when it fails. */
  internalModel?: string;
  /** Automatic mode: Lumi sends failures to an agent by herself (Fase 22). The core always fills it with defaults. */
  automation?: AutomationSettings;
  /** How much Lumi talks about the current screen (Fase 22). Undefined = 'normal'. */
  lumiChatter?: LumiChatter;
}

export type LumiChatter = 'quiet' | 'normal' | 'chatty';

/** Which kinds of error the automatic mode may send to an agent (Fase 22). */
export interface AutomationKinds {
  ci: boolean;
  taskFailed: boolean;
  testsFailed: boolean;
  conflicts: boolean;
}

/** Automatic mode settings (Fase 22 §5). The agent always stops in review: never push, merge or comment. */
export interface AutomationSettings {
  enabled: boolean;
  kinds: AutomationKinds;
  /** Automatic launches per local day. */
  dailyCap: number;
  /** 'mine' = only PRs authored by the signed-in gh user; tasks always count. */
  scope: 'mine' | 'all';
}

/** A partial automation patch: `settings.update` deep-merges it with the stored value. */
export type AutomationPatch = Partial<Omit<AutomationSettings, 'kinds'>> & { kinds?: Partial<AutomationKinds> };

/** An error that can be sent to an agent with `automation.fix` (Fase 22 §4). */
export type FixRef =
  | { kind: 'ci'; pr: number; runId?: string }
  | { kind: 'taskFailed'; taskId: string }
  | { kind: 'testsFailed'; taskId: string }
  | { kind: 'conflict'; pr: number }
  | { kind: 'conflict'; taskId: string };

/** Why `automation.fix` did not launch an agent (the cap and quota are the automatic mode's, in `AutomationSkipReason`). */
export type FixFailReason = 'duplicate' | 'error';
/** Why the automatic mode did not send an agent for an error (Fase 22 §5). */
export type AutomationSkipReason = 'kind' | 'scope' | 'loop' | 'cap' | 'quota' | 'duplicate' | 'error';

/** Diagnostic check status for Nexo Doctor (Plan 4, Fase 14.3). */
export type DoctorStatus = 'ok' | 'warn' | 'error';

export type DoctorFixAction = 'install-statusline' | 'clean-orphans' | 'refresh-cli' | 'install-browser';

/**
 * Stable codes of the Doctor checks (Fase 18 §4.2). CLI checks use `cli.<toolId>` (e.g. `cli.claude-code`);
 * the desktop titles them with `name` (a proper name), the rest with `doctor.<code>.title`.
 */
export type DoctorCheckCode =
  | 'git'
  | 'claudeQuotaMonitor'
  | 'folderPermissions'
  | 'sqlite'
  | 'repoWorktrees'
  | 'local.server'
  | 'local.opencode'
  | 'local.context'
  | 'routing.staleModels'
  | 'browser'
  | `cli.${string}`;

export interface DoctorCheck {
  id: string;
  category: 'cli' | 'quota' | 'storage' | 'git' | 'ai';
  /** Stable check code (Fase 18): the desktop picks the title by it. */
  code: DoctorCheckCode;
  /** Proper name for checks titled by data (CLI tools: "Claude Code", "GitHub CLI"). */
  name?: string;
  /** Tool version, shown as-is (e.g. "v2.1.0 · <detail>"). */
  version?: string;
  status: DoctorStatus;
  /** Coded status/advice; raw paths, versions and errors travel in its params. */
  detailMsg: Msg;
  /** Optional terminal command the user can run to resolve manually. */
  command?: string;
  /** Built-in 1-click repair action supported by the core; the desktop labels it with `doctor.fix.<fixAction>`. */
  fixAction?: DoctorFixAction;
  /** Values for the fix label (`clean-orphans`: `{ count }`). */
  fixParams?: Record<string, string | number>;
  /** @deprecated Spanish fallback for older desktops; use `code`/`name`. */
  title?: string;
  /** @deprecated Spanish fallback for older desktops; use `detailMsg`. */
  detail?: string;
  /** @deprecated Spanish fallback for older desktops; use `fixAction` + `fixParams`. */
  fixLabel?: string;
}

export interface DoctorReport {
  checkedAt: string;
  repoPath: string;
  checks: DoctorCheck[];
  summary: { ok: number; warn: number; error: number };
  /** The computer the core runs on, for the diagnostic. */
  system?: { os: string; release: string; arch: string; node: string };
}

/** Health of an external CLI tool used by Hub IA (SPEC §12.1 #7). */
export interface CliToolStatus {
  id: string;
  label: string;
  bin: string;
  installed: boolean;
  version?: string;
  /** Where the program was found; shown by Doctor's diagnostic. */
  path?: string;
  authenticated?: boolean;
  /** Coded status note (Fase 18): `cli.*` codes. */
  noteMsg?: Msg;
  /** @deprecated Spanish fallback for older desktops; use `noteMsg`. */
  note?: string;
}

export interface ModelPrice {
  model: string;
  inputPerMtok: number;
  outputPerMtok: number;
}

/** Quota projection message for the popover (SPEC §8.4). */
export interface QuotaForecast {
  provider: Provider;
  window: '5h' | '7d';
  /** English text (`msg.message`). */
  text: string;
  tone: 'ok' | 'warn' | 'danger';
  /** `quota.forecast.*` (Fase 18). */
  msg?: Msg;
}

export interface RepoRef {
  path: string;
  name: string;
  active: boolean;
  /** Number of active agent runs in this repository. */
  runningCount?: number;
  /** Workspace profile assignment (Plan 4, Fase 13.2). */
  profileId?: string;
  profileName?: string;
  profileColor?: string;
}

/** Workspace profile grouping related repos with shared safe commands & favorite flows (Plan 4, Fase 13.2). */
export interface WorkspaceProfile {
  id: string;
  name: string;
  color?: string;
  repos: string[];
  allowedCommands?: string[];
  favoriteFlows?: string[];
}

/** Features a system may lack (Windows, stage 1). */
export type PlatformFeature = 'terminal' | 'browser' | 'claudeQuota';

export interface Snapshot {
  /** 'live' = real orchestrator; 'simulated' = FakeCore. */
  mode: 'live' | 'simulated';
  projectName: string;
  /** Repo path on disk (live core), used to resolve worktree paths when opening in editor/terminal. */
  repoPath?: string;
  /** Open repositories in the Workspace (Plan 2, Fase 9.4). */
  repos?: RepoRef[];
  /** Workspace profiles grouping repositories (Plan 4, Fase 13.2). */
  profiles?: WorkspaceProfile[];
  /** Current checked-out git branch of the active repository. */
  currentBranch?: string;
  /** Available local & remote git branches (most recent first). */
  branches?: string[];
  /** Installed CLI tools and login state (SPEC §12.1 #7). */
  cliTools?: CliToolStatus[];
  /** What this version cannot do on this system; absent or empty when it can do everything. */
  unsupported?: PlatformFeature[];
  /** Suggested project test command detected from package.json / composer.json (Fase 7.3). */
  detectedTestCommand?: string;
  models: ModelRef[];
  /** Every OpenCode model, to choose from in Ajustes (ADR-0014). */
  opencodeCatalog?: ModelRef[];
  runs: Run[];
  defaultModel: ModelRef;
  tasks: Task[];
  buildings: Building[];
  roads?: CityRoad[];
  /** GitHub-style language composition for the entire repository (Plan 4, Fase 10.1). */
  repoLanguages?: LanguageSlice[];
  quotas: QuotaWindow[];
  workflow?: WorkflowView;
  player: PlayerState;
  /** Live core only. */
  settings?: HubSettings;
  prices?: ModelPrice[];
  forecasts?: QuotaForecast[];
  flows?: FlowEntry[];
  /** Flow executions, newest first. */
  workflows?: WorkflowView[];
  game?: GameView;
  arenas?: ArenaView[];
  /** Pending live command approval prompts (Plan 4, Fase 11.1). */
  pendingPermissions?: PermissionRequest[];
  /** Reusable rules & prompts library (Plan 5, Fase 16). */
  rules?: ReusableRule[];
  prompts?: ReusablePrompt[];
  /** Code index of the active project (Plan 5, Fase 17). */
  codeIndex?: CodeIndexStatus;
}

/** Code index state for the current project (Plan 5, Fase 17). */
export interface CodeIndexStatus {
  files: number;
  edges: number;
  indexedAt?: string;
  state: 'idle' | 'indexing' | 'error';
  error?: string;
  /** Control mode: key files are NOT injected (to compare runs). */
  control: boolean;
}

export interface CodeGraphGroupStats {
  runs: number;
  exploreBeforeEdit: number;
  toolTotal: number;
  graphToolCalls: number;
  inputTokens: number;
}

export interface CodeGraphStats {
  withGraph: CodeGraphGroupStats;
  withoutGraph: CodeGraphGroupStats;
}

/** One file in a building plan (Fase 17b). */
export interface PlanRoom {
  path: string;
  /** First folder under the building's common root ('' for files at the root). */
  wing: string;
  /** 0..1, normalised within the building. */
  rank: number;
  loadBearing: boolean;
  symbols: string[];
  /** Only sent for the top 600 rooms (PLAN_DETAIL_ROOMS) to keep the payload small. */
  doc?: string;
  isTest: boolean;
  isEntry: boolean;
}
export interface PlanCorridor {
  from: string;
  to: string;
  weight: number;
}
/** Imports with another building; dx/dy point toward it in the city (0,0 when unknown). */
export interface PlanDoor {
  module: string;
  out: number;
  in: number;
  edits?: number;
  dx: number;
  dy: number;
  /** Sent rooms of this building that import that neighbour (out) or are imported by it (in), summed weights, heaviest first (≤ 40). */
  links?: { path: string; out: number; in: number }[];
}
export interface BuildingPlan {
  module: string;
  totalFiles: number;
  rooms: PlanRoom[];
  corridors: PlanCorridor[];
  doors: PlanDoor[];
  indexedAt?: string;
  task?: { id: string; title: string; delivered?: string[]; edited: string[] };
}

export type LibraryScope = 'global' | 'profile' | 'repo';

export interface ReusableRule {
  id: string;
  slug: string;
  title: string;
  description?: string;
  body: string;
  scope: LibraryScope;
  /** Empty string for global, profileId for profile, resolved repo path for repo. */
  scopeId: string;
  autoApply: boolean;
  /** Optional role filter (e.g. ['implementer', 'reviewer']). Empty = applies to all roles. */
  roles: string[];
  tags: string[];
  updatedAt: string;
}

export interface ReusablePrompt {
  id: string;
  slug: string;
  title: string;
  description?: string;
  body: string;
  scope: LibraryScope;
  scopeId: string;
  /** Slugs of ReusableRule linked to this prompt (N:M). */
  ruleSlugs: string[];
  tags: string[];
  usageCount: number;
  updatedAt: string;
}

/** One of Hub IA's worktrees, for the Worktrees screen (ADR-0016). */
export interface WorktreeView {
  key: string;
  path: string;
  branch?: string;
  /** task: a task's worktree; arena: one Arena contender; orphan: its task no longer exists. */
  kind: 'task' | 'arena' | 'orphan';
  taskId?: string;
  taskTitle?: string;
  taskStatus?: TaskStatus;
  /** Model of the task's last run. */
  model?: ModelRef;
  lastRunAt?: string;
  ahead: number;
  files: number;
  additions: number;
  deletions: number;
  untracked: number;
  dirty: boolean;
  sizeKb?: number;
  modifiedAt: string;
}

/** A previous task that looks like this one (Plan 2, Fase 5.3). */
export interface SimilarWork {
  taskId: string;
  title: string;
  status: TaskStatus;
  /** 0–1. */
  score: number;
  why: 'palabras' | 'significado';
  /** Its latest handoff, to start from it. */
  handoffId?: string;
  summary?: string;
}

/** How one model did in one role (Plan 2, Fase 5.5 + Plan 4, Fase 13.1). */
export interface RoleStat {
  role: string;
  model: ModelRef;
  runs: number;
  /** Finished runs / (finished + failed). */
  okPct: number;
  /** Share of tasks/steps resolved cleanly on the first attempt without retry (Fase 13.1). */
  firstTryPct?: number;
  avgTokens: number;
  /** Equivalent API cost per finished run, when prices are known. */
  avgUsd?: number;
}

export interface DailyUsagePoint {
  /** YYYY-MM-DD (UTC). */
  date: string;
  claude: number;
  gemini: number;
  opencode: number;
  /** Local models: no quota, but their tokens still count as activity. */
  local: number;
  equivUsd: number;
}

export interface ProjectUsageRow {
  /** Repository name; absent for an unnamed source, which carries `projectIndex` instead. */
  name?: string;
  /** 1-based position of an unnamed source ("Project N" is the desktop's wording). */
  projectIndex?: number;
  tokens: number;
  equivUsd: number;
  runs: number;
}

/** Savings & quality-vs-cost report (Plan 2, Fase 5.4 + Plan 4, Fase 13.1). */
export interface WeeklyReport {
  from: string;
  to: string;
  /** Selected historical window: 7 or 30 days (Fase 13.1). */
  days?: 7 | 30;
  providers: { provider: Provider; tokens: number; runs: number; equivUsd: number; prevTokens: number }[];
  equivUsd: number;
  prevEquivUsd: number;
  merged: number;
  tokensPerMerged?: number;
  /** Overall first-try success rate across tasks in the window (Fase 13.1). */
  firstTryPct?: number;
  waste: { tokens: number; failed: number; cancelled: number };
  /** Daily token & equivalent USD time series over the selected window (Fase 13.1). */
  daily?: DailyUsagePoint[];
  /** Usage breakdown by project across open repos in the Workspace (Fase 13.1). */
  projects?: ProjectUsageRow[];
  /** Last 30 days, by role then cheapest first. */
  roles: RoleStat[];
  /** Structured savings tips (Fase 18): the desktop words them. */
  tipItems: ReportTip[];
  /** @deprecated Spanish fallback for older desktops; use `tipItems`. */
  tips: string[];
}

/**
 * A savings tip as data. `role` is a role id (`investigator`, never `'Investigador'`).
 * `costPct` is the cheaper model's cost as a % of the base model's (under 20: "less than 1/5").
 */
export type ReportTip =
  | { kind: 'cheaperModel'; role: string; model: ModelRef; okPct: number; costPct: number; baseModel: ModelRef; baseOkPct: number }
  | { kind: 'waste'; pct: number; days: 7 | 30 };

export type PrStateFilter = 'open' | 'closed' | 'all';
export type PrCheckStatus = 'queued' | 'in_progress' | 'completed';
export type PrCheckConclusion =
  | 'success'
  | 'failure'
  | 'neutral'
  | 'cancelled'
  | 'skipped'
  | 'timed_out'
  | 'action_required'
  | 'pending';

export interface PrCheckRun {
  id: string;
  name: string;
  workflowName?: string;
  status: PrCheckStatus;
  conclusion: PrCheckConclusion;
  startedAt?: string;
  completedAt?: string;
  detailsUrl?: string;
  runId?: string;
}

export interface PrSummary {
  number: number;
  title: string;
  url: string;
  state: 'OPEN' | 'CLOSED' | 'MERGED';
  isDraft: boolean;
  author: string;
  /** From gh's `author.is_bot` (or a `[bot]` login when gh omits it). */
  authorIsBot?: boolean;
  headRefName: string;
  baseRefName: string;
  headRefOid: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  reviewDecision?: 'APPROVED' | 'CHANGES_REQUESTED' | 'REVIEW_REQUIRED' | '';
  mergeable?: 'MERGEABLE' | 'CONFLICTING' | 'UNKNOWN';
  mergeStateStatus?: string;
  labels: { name: string; color?: string }[];
  reviewRequests: string[];
  /** The entries of `reviewRequests` that are teams (`org/slug`), not users; set only when there are any. */
  reviewRequestTeams?: string[];
  updatedAt: string;
  checks: PrCheckRun[];
  linkedTaskId?: string;
}

/** Contribution intensity of one day: GitHub's NONE…FOURTH_QUARTILE as 0…4. */
export type GhContributionLevel = 0 | 1 | 2 | 3 | 4;

/** A GitHub user's public profile, contribution calendar and activity in the current repo (Fase 23). */
export interface GhProfile {
  login: string;
  name?: string;
  bio?: string;
  company?: string;
  location?: string;
  avatarUrl: string;
  followers: number;
  publicRepos: number;
  isBot: boolean;
  url: string;
  contributions?: { total: number; weeks: { days: { date: string; count: number; level: GhContributionLevel }[] }[] };
  /**
   * PR activity in the current repo. `medianMergeHours` is the median of mergedAt - createdAt over the merged sample;
   * `ciGreenRate` is the 0–100 percentage of sampled PRs whose last commit rollup is SUCCESS (only PRs with a rollup
   * count); `sample` is how many merged PRs were sampled (at most 30).
   */
  activity?: { opened: number; merged: number; reviewed: number; medianMergeHours?: number; ciGreenRate?: number; sample: number };
  /**
   * Fallback calendar built from searches the viewer can run (they see private repos the viewer can access), only
   * when the official calendar total is 0 and the login is not a bot. Counts authored PRs, the login's commits in
   * them and its reviews over the calendar's window. `truncated` means some pages or connections were not read, so
   * `total` is a lower bound.
   */
  visibleActivity?: {
    total: number;
    weeks: { days: { date: string; count: number; level: GhContributionLevel }[] }[];
    sources: { prs: number; commits: number; reviews: number };
    truncated?: true;
  };
}

export interface PrReviewComment {
  id: number;
  author: string;
  body: string;
  path?: string;
  line?: number;
  diffHunk?: string;
  inReplyToId?: number;
  createdAt: string;
  url?: string;
}

export interface PrReviewEntry {
  id: string;
  author: string;
  state: 'APPROVED' | 'CHANGES_REQUESTED' | 'COMMENTED' | 'DISMISSED' | 'PENDING';
  body: string;
  submittedAt: string;
}

export interface PrCommitEntry {
  oid: string;
  messageHeadline: string;
  /** GitHub login when known, else the git author name. */
  author: string;
  /** Set only when gh gives a real GitHub login for the commit author. */
  authorLogin?: string;
  committedDate: string;
}

export interface PrFileEntry {
  path: string;
  additions: number;
  deletions: number;
  status?: string;
}

export interface PrDetail extends PrSummary {
  body: string;
  reviews: PrReviewEntry[];
  comments: PrReviewComment[];
  reviewThreads: PrReviewComment[][];
  commits: PrCommitEntry[];
  files: PrFileEntry[];
}

export interface PrPanelError {
  code: 'no-gh' | 'no-auth' | 'no-remote' | 'error';
  /** English text (`msg.message`), or gh's own output. */
  message: string;
  /** `pr.noGh`, `pr.noAuth`, `pr.noRemote`, `pr.ghFailed`, … or `error.raw` with gh's output (Fase 18). */
  msg?: Msg;
}

/** This computer, as far as local AI is concerned. */
export type MachineFormFactor = 'laptop' | 'desktop' | 'mini' | 'tower' | 'unknown';
export interface MachineInfo {
  totalRamGb: number;
  /** Memory the OS can hand out now, reclaimable cache included (not just `os.freemem()`). */
  freeRamGb: number;
  chip: string;
  unifiedMemory: boolean;
  diskFreeGb?: number;
  diskTotalGb?: number;
  /** Hardware maker, e.g. "Apple" or "Lenovo". Omitted when it cannot be read. */
  vendor?: string;
  /** Marketing model name, e.g. "MacBook Air". Omitted when it cannot be read. */
  model?: string;
  formFactor: MachineFormFactor;
}
export interface LocalModelDetails {
  id: string;
  sizeGb?: number;
  paramsB?: number;
  loadedContext?: number;
  /**
   * Context the server will use when it loads this model: the model's `num_ctx`, or else the context seen on
   * a model loaded by this server, capped at `maxContext`. Only used while the model is not loaded.
   */
  configuredContext?: number;
  /** The model's trained maximum context (`<arch>.context_length` in `/api/show`). */
  maxContext?: number;
  tools?: boolean;
  cloud: boolean;
}
export type FitVerdict = 'good' | 'tight' | 'no' | 'unknown';
export interface LocalModelFit extends LocalModelDetails {
  fit: FitVerdict;
  needGb?: number;
  agent: 'yes' | 'internalOnly' | 'unknown';
  notes: Msg[];
}
export interface LocalRecommendation {
  id: string;
  label: string;
  pull: string;
  sizeGb: number;
  paramsB: number;
  fit: FitVerdict;
  fitsDisk: boolean;
}
