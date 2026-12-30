import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { newId, now, type GlobalDb, type HubDb } from '@hub/db';
import { ContextStore, Memory, buildHandoffPrompt, syncInstructionFiles, type Embedder, type Handoff } from '@hub/context-hub';
import type {
  DoctorFixAction,
  WorktreeView,
  AdapterEvent,
  Building,
  CityImpact,
  CliToolStatus,
  PlatformFeature,
  CommandApprovalDecision,
  CommandApprovalRequest,
  FixFailReason,
  FixRef,
  HubCommand,
  HubEvent,
  LocalSettings,
  ModelRef,
  Msg,
  PermissionRequest,
  PrDetail,
  HubSettings,
  PrPanelError,
  PrStateFilter,
  PrSummary,
  Provider,
  ProviderAdapter,
  QuotaWindow,
  Run,
  Snapshot,
  Task,
} from '@hub/shared';
import {
  CITY_ORGANIZE_SCHEMA,
  fileMatchesPaths,
  moduleForSpecPath,
  organizeCityPrompt,
  organizeSubCityPrompt,
  parseOrganizedCity,
  resolveScopeNode,
  saveCityConfig,
  saveSubCityConfig,
  summarizeRepoTree,
  summarizeSubtree,
  type SubCityModel,
} from '@hub/city';
import { budgetLevel, type FlowStep } from '@hub/workflows';
import { HubError, LOCAL_API_KEY_MASK, errorEvent, msg, nestMsg, noticeEvent, previewKind, renderPromptTemplate, toErrorMsg, type MsgParams, type RunningCommand } from '@hub/shared';
import { LocalClient, RUN_CANCELLED, type LocalAdapter } from '@hub/adapters';
import { SLOW_FIRST_TOKEN_MS, fitModel, recommend, rowKey, withServerContext } from '@hub/router';
import { readMachine } from './machine';
import { FlowLibrary } from './flow-library';
import { MAX_RULES_BLOCK_CHARS, PromptLibrary, applyLibraryCommand, type LibraryCommand } from './prompt-library';
import { Arenas } from './arena';
import { PullRequestWatcher, prTaskDescription } from './pull-requests';
import { PrPanelService, hasRunningChecks, stripAnsi, type GhProbe } from './pr-panel';
import { PublishService } from './publish';
import { TASK_CONFLICT_KEY_PREFIX, errorKey } from './fix-key';
import { AutomationService, isFailedCheck } from './automation';
import { TriggerWatcher } from './triggers';
import { detectTestCommand, runProjectTests } from './tests-runner';
import { CityService } from './city';
import { buildingPlan } from './building-plan';
import { CodeIndexService } from './code-index-service';
import { RunMetricsTracker, codeGraphStats, writeRunMetrics } from './run-metrics';
import { Game } from './game';
import { findSimilarWork, reusePrompt } from './similar';
import { importDocuments, listDocCandidates, listMemoryEntries, searchMemoryEntries } from './memory-explorer';
import { weeklyReport } from './report';
import { readCatalog, type CatalogData } from './catalog';
import { probeCliTools } from './cli-status';
import { installClaudeStatusLine, runDoctor, type DoctorOptions } from './doctor';
import { gatherRepoFlowContext } from './repo-flow-assistant';
import { ShellManager } from './shell';
import { importTicket } from './ticket-import';
import {
  MergeConflictError,
  changedFilesForBranch,
  changedFilesForTask,
  diffReason,
  ensureArenaWorktree,
  ensureTaskWorktree,
  excludeHubDirs,
  fetchPullRequest,
  finalizeConflictWorktree,
  git,
  listBranches,
  listHubWorktrees,
  listRepoFiles,
  isGitRepo,
  mergeParallelWorktrees,
  mergeTask,
  prBaseRef,
  prepareConflictWorktree,
  syncWorktreeToHead,
  remainingConflicts,
  removeTaskWorktree,
  resolveStartRef,
  snapshotTree,
  taskDiff,
  taskWorktreePath,
  treeDiff,
} from './git';
import { WorkflowEngine, type StepContext } from './workflow-engine';
import { browserVerdict } from './browser-report';
import { browserMcpServer, findBrowser, installChromium, type BrowserWindows } from './browser-session';
import { unsupportedFeatures } from './platform-features';
import { checkAddress, cleanHosts, parseTestUrl } from './browser-target';
import { CoreRepo, parseRuleSlugs } from './repo';
import { Routing } from './routing';
import { AGENT, RUN_LINES } from './agent-text';
import { shellCommand, toolLine } from './tool-line';
import { inferTaskModule } from './task-module';

export interface OrchestratorConfig {
  repoPath: string;
  db: HubDb;
  /** Shared global DB (~/.hub-ia/global.sqlite) for quotas, prices and shared settings (ADR-0022). */
  globalDb?: GlobalDb;
  /** Aggregated tokensSince across all open repos in a Workspace (ADR-0022). */
  tokensSince?: (provider: string, since: number) => number;
  /** Inherited safe command prefixes from the repo's Workspace profile (Plan 4, Fase 13.2). */
  profileAllowedCommands?: () => string[];
  /** Shared reusable prompts & rules library (Plan 5, Fase 16). Defaults to one over globalDb. */
  promptLibrary?: PromptLibrary;
  /** Workspace profile ids the repo belongs to, for profile-scoped rules and prompts. */
  profileIdsForRepo?: () => string[];
  /** A catalog already known by the Workspace: init() uses it instead of asking the CLIs. */
  startCatalog?: () => CatalogData | undefined;
  /** Every catalog this repo reads from the CLIs, for the Workspace to share and remember. */
  onCatalog?: (data: CatalogData) => void;
  /** Set while the start-up catalog is last session's: agent runs wait for the real one. Never rejects. */
  catalogReady?: () => Promise<void> | undefined;
  /** Bundled Context Hub MCP server (packages/context-hub/dist/context-hub.mjs). */
  contextHubEntry: string;
  dbPath: string;
  modelsDir?: string;
  adapters: ProviderAdapter[];
  embedder?: Embedder;
  /** Disable worktrees (tests or non-git folders). Defaults to true when the repo is git. */
  worktrees?: boolean;
  /** Recalculate the city on file changes (default true; tests turn it off). */
  watchCity?: boolean;
  /** Countdown before an unanswered provider switch happens (SPEC §7.4). Default 6 s. */
  switchCountdownMs?: number;
  /** How often to read quotas outside of runs (agy /usage). 0 disables. Default 5 min. */
  quotaPollMs?: number;
  /** How often to look for new pull requests and CI failures (ADR-0015, Fase 6.6); 0 = never. Default 2 min. */
  prPollMs?: number;
  /** How often to check local branches for new commits (Fase 6.6); 0 = never. Default 60 s. */
  commitPollMs?: number;
  /** GitHub CLI binary (tests use a fake). */
  ghBin?: string;
  /** Optional custom `gh` probe (tests inject a mock for PR panel operations). */
  ghProbe?: GhProbe;
  /** Live interactive command permission timeout in ms (Plan 4, Fase 11.1). Default 5 min. */
  permissionTimeoutMs?: number;
  /** Optional custom fetch implementation (tests mock Jira/Linear API). */
  fetchFn?: typeof fetch;
  /** Windows for browser steps, shared by every repository; without it those steps pause (Fase 27). */
  browser?: BrowserWindows;
  /** Features the system lacks; tests replace it. */
  unsupported?: PlatformFeature[];
  /** Downloads the browser Doctor offers when there is none; tests replace it. */
  installBrowser?: () => Promise<void>;
}

interface PendingSwitch {
  from: ModelRef;
  to: ModelRef;
  runId?: string;
  /** Absent when "avisar antes de cambiar" is off. */
  timer?: ReturnType<typeof setTimeout>;
}

const PR_POLL_ACTIVE_MS = 15_000;
const PR_POLL_IDLE_MS = 60_000;
const PR_LIST_FRESH_MS = 15_000;
const PR_DETAIL_FRESH_MS = 10_000;
const MERGE_STATE_RETRIES = 3;
const MERGE_STATE_RETRY_MS = 3_000;

const AGENT_GUIDE = AGENT.guide;

interface ActiveRun {
  run: Run;
  adapter: ProviderAdapter;
  module?: string;
  lastFile?: string;
  metrics?: RunMetricsTracker;
  /** Shell commands running now, by tool id. */
  commands?: Map<string, RunningCommand>;
  /** Building of the task at start; run_metrics must not follow later edits. */
  metricsModule?: string;
  finished: Promise<void>;
}


/** What `runFix` did (Fase 22): `runId` is set when an agent started; `ok` without it means nothing needed fixing. */
export interface RunFixResult {
  ok: boolean;
  taskId?: string;
  runId?: string;
  reason?: FixFailReason;
  message?: Msg;
}

/** Characters of previous output given to a fix agent. */
const FIX_OUTPUT_TAIL = 8000;

/** One Chromium download at a time, shared by every open repository. */
let chromiumDownload: Promise<unknown> | undefined;

/** The end of what the installer printed: execFile's message also carries the command line and all of stderr. */
function installerError(err: unknown): MsgParams {
  const lines = (err instanceof Error ? err.message : String(err)).split(/[\r\n]+/).filter((l) => l.trim() && !l.startsWith('Command failed:'));
  const detail = lines.slice(-3).join(' ').slice(-300);
  return detail ? { detail } : nestMsg('detail', msg('doctor.browser.stopped'));
}

/**
 * Real orchestrator (Fase 1): tasks, runs through the official CLIs, usage and
 * quota tracking, the Context Hub and "Pasar la posta". Speaks the same HubEvent
 * protocol as FakeCore.
 */
export class Orchestrator {
  private readonly repo: CoreRepo;
  /** Timeout of the `local.test` schema probe; above SLOW_FIRST_TOKEN_MS so a slow model is diagnosable. */
  localProbeTimeoutMs = 90_000;
  /** Reads RAM, chip and disk for `local.test`; tests inject a fixed machine. */
  machineReader: typeof readMachine = readMachine;
  readonly store: ContextStore;
  private readonly memory: Memory;
  private readonly listeners = new Set<(e: HubEvent) => void>();
  private readonly active = new Map<string, ActiveRun>();
  private readonly projectId: string;
  private catalog = new Map<string, ModelRef>();
  readonly city: CityService;
  readonly codeIndex: CodeIndexService;
  readonly game: Game;
  readonly arenas: Arenas;
  readonly pullRequests: PullRequestWatcher;
  readonly triggers: TriggerWatcher;
  private readonly prPanel: PrPanelService;
  private readonly publish: PublishService;
  /** The automatic mode (Fase 22 §5): sends errors to an agent on its own. */
  readonly automation: AutomationService;
  private prWatch: {
    active: boolean;
    state: PrStateFilter;
    number?: number;
    timer?: ReturnType<typeof setTimeout>;
    busy: boolean;
  } = { active: false, state: 'open', busy: false };
  private prCache = new Map<PrStateFilter, { prs: PrSummary[]; viewerLogin?: string; updatedAt: string; error?: PrPanelError }>();
  private prDetailCache = new Map<number, { detail: PrDetail; updatedAt: string }>();
  /** Bounded re-fetch of the opened PR while GitHub still computes its mergeStateStatus (Fase 24). */
  private mergeStateRetry?: { number: number; tries: number; timer?: ReturnType<typeof setTimeout> };
  /** PR head commits seen by the automatic mode's poll (Fase 22), which does not write the panel caches. */
  private autoPrHeads = new Map<number, { sha: string; updatedAt: string }>();
  private prTaskPending = new Map<number, Promise<{ taskId: string; detail: PrDetail; created: boolean }>>();
  private readonly shells: ShellManager;
  private prTimer?: ReturnType<typeof setInterval>;
  private commitTimer?: ReturnType<typeof setInterval>;
  private useWorktrees = false;
  /** Set by `close()`: a window still being prepared must not open or stay open (Fase 27). */
  private closed = false;
  readonly routing: Routing;
  private readonly proposals = new Map<string, PendingSwitch>();
  /** Last confirmed switch per task, for "Deshacer". */
  private readonly lastSwitch = new Map<string, { from: ModelRef; to: ModelRef }>();
  /** Runs whose switch the user declined: don't ask again. */
  private readonly declined = new Set<string>();
  private readonly background = new Set<Promise<unknown>>();
  private pollTimer?: ReturnType<typeof setInterval>;
  readonly library: FlowLibrary;
  private installingBrowser = false;
  readonly workflows: WorkflowEngine;
  /** Undefined without a global DB (single-repo tests without globalDb). */
  readonly promptLibrary?: PromptLibrary;
  /** Tasks whose triggers must not fire (created by a schedule). */
  private readonly noTriggers = new Set<string>();
  /** Run-budget alerts already shown. */
  private readonly runAlerts = new Set<string>();
  /** Active conflict-resolution agent runs (Fase 7.4), keyed by runId. */
  private readonly conflictRuns = new Map<string, { taskId: string; target: string; files: string[]; /** false = stop in review instead of merging (Fase 22). */ autoMerge: boolean }>();
  /** Error keys whose fix is being launched right now, so two clicks never launch two agents (Fase 22). */
  private readonly fixPending = new Set<string>();
  /** Pending live command permission approvals (Plan 4, Fase 11.1), keyed by requestId. */
  private readonly pendingPermissions = new Map<
    string,
    {
      request: PermissionRequest;
      resolve: (d: CommandApprovalDecision) => void;
      timer: ReturnType<typeof setTimeout>;
      liveAllowed: string[];
    }
  >();
  /** Current drill-down scope in the code city (Plan 3); [] = root city. */
  private cityScope: string[] = [];
  private currentCityView?: SubCityModel;
  /** Active Impact X-Ray target (Plan 4, Fase 10.2), re-projected when entering/leaving sub-cities. */
  private activeImpact?: { kind: 'task' | 'branch'; id: string; label: string; baseBranch: string; files: string[] };
  private cachedBranches: { current?: string; branches: string[] } = { branches: [] };
  private cachedCliTools: CliToolStatus[] = [];
  private readonly unsupported: PlatformFeature[];

  constructor(private readonly cfg: OrchestratorConfig) {
    this.unsupported = cfg.unsupported ?? unsupportedFeatures();
    this.memory = new Memory(cfg.db, cfg.embedder);
    this.store = new ContextStore(cfg.db, this.memory, cfg.repoPath);
    this.repo = new CoreRepo(cfg.db, (id) => this.modelRef(id), cfg.globalDb, cfg.tokensSince);
    this.promptLibrary = cfg.promptLibrary ?? (cfg.globalDb ? new PromptLibrary(cfg.globalDb) : undefined);
    this.repo.migrateToGlobal();
    this.shells = new ShellManager({
      onOpened: (info) => this.emit({ t: 'shell.opened', ...info }),
      onOutput: (taskId, data) => this.emit({ t: 'shell.output', taskId, data }),
      onClosed: (taskId, code) => this.emit({ t: 'shell.closed', taskId, code }),
    });
    this.projectId = basename(cfg.repoPath);
    this.repo.ensureProject(this.projectId, this.projectId, cfg.repoPath);
    this.routing = new Routing({
      repo: this.repo,
      catalog: () => this.catalog,
      adapterFor: (p) => this.cfg.adapters.find((a) => a.provider === p && this.installed.has(a)),
      hasAdapter: (p) => this.cfg.adapters.some((a) => a.provider === p),
      repoPath: cfg.repoPath,
      localOnline: () => (this.cfg.adapters.find((a) => a.provider === 'local') as LocalAdapter | undefined)?.online() ?? false,
      notify: (m) => this.emit(noticeEvent('info', m)),
    });
    this.city = new CityService(cfg.db, cfg.repoPath, () => {
      if (this.cityScope.length) {
        this.track(this.enterCityScope(this.cityScope));
      } else {
        this.emitCity();
      }
      this.game.check();
    });
    this.codeIndex = new CodeIndexService(cfg.db, cfg.repoPath, (status) => this.emit({ t: 'codeIndex.updated', status }));
    this.city.onComputed = () => {
      this.track(
        this.codeIndex
          .sync({ files: this.city.lastFiles, churn: this.city.churn, roots: this.city.roots, moduleFor: (p) => this.city.moduleFor(p) })
          .then(() => undefined),
      );
    };
    this.game = new Game(cfg.db, {
      emit: (e) => this.emit(e),
      savedFlows: () => this.library.entries().filter((f) => f.source === 'saved' && !f.error).length,
      maxFloors: () => this.city.maxFloors(),
    });
    this.library = new FlowLibrary(cfg.repoPath, {
      knownModels: () => new Set(this.catalog.keys()),
      exclusive: () => this.game.isEquipped('exclusive_template'),
      locale: () => this.locale(),
      onChange: () => {
        this.emit({ t: 'flows.updated', flows: this.library.entries() });
        this.game.check();
      },
      onSchedule: (entry) => this.workflows.onSchedule(entry),
    });
    this.workflows = new WorkflowEngine({
      repo: this.repo,
      routing: this.routing,
      library: this.library,
      emit: (e) => this.emit(e),
      track: (p) => this.track(p),
      modelRef: (id) => this.modelRef(id),
      hasModel: (id) => this.catalog.has(id),
      isRunning: (taskId) => !!this.runningFor(taskId),
      activeRunId: (taskId) => this.runningFor(taskId)?.run.id,
      activeRunIds: (taskId) => [...this.active.values()].filter((a) => a.run.taskId === taskId).map((a) => a.run.id),
      stopRun: (runId) => this.cancelRun(runId),
      startRun: (taskId, opts) => this.startRun(taskId, opts),
      mergeParallel: (taskId, keys) => mergeParallelWorktrees(cfg.repoPath, taskId, keys),
      cleanupWorktrees: async (keys) => {
        for (const k of keys) await removeTaskWorktree(cfg.repoPath, k).catch(() => undefined);
      },
      handoffFor: (taskId) => this.handoffFor(taskId),
      handoffPrompt: async (taskId, handoff, note) =>
        buildHandoffPrompt(handoff, await this.store.getProjectContext(this.repo.taskRow(taskId)?.title), note),
      createTask: (title, description, opts) => this.createTask(title, description, undefined, opts),
      startArena: (taskId, models, opts) => this.arenas.start(taskId, models, opts),
      resolveStepPrompt: (taskId, step) => this.resolveStepPrompt(taskId, step),
      locale: () => this.locale(),
      snapshotWorktree: (taskId) => this.snapshotWorktree(taskId),
      stepDiff: async (taskId, from) => {
        const p = taskWorktreePath(cfg.repoPath, taskId);
        if (!existsSync(p)) return undefined;
        try {
          return await treeDiff(p, from, await snapshotTree(p));
        } catch {
          return undefined;
        }
      },
      browser: {
        open: (taskId) => this.openBrowser(taskId),
        isOpen: async (taskId) => (await cfg.browser?.isOpen(taskId)) ?? false,
        close: async (taskId) => cfg.browser?.close(taskId),
      },
      browserUnsupported: this.unsupported.includes('browser'),
    });
    this.arenas = new Arenas({
      db: cfg.db,
      repo: this.repo,
      repoPath: cfg.repoPath,
      emit: (e) => this.emit(e),
      modelRef: (id) => this.modelRef(id),
      hasQuota: (model) => this.routing.hasQuota(this.modelRef(model).provider),
      startRun: (taskId, opts) => this.startRun(taskId, opts),
      cancelRun: (runId) => this.cancelRun(runId),
      isRunning: (taskId) => !!this.runningFor(taskId),
      onPicked: (a) => {
        if (a.workflowRunId !== undefined && a.step !== undefined) this.workflows.arenaPicked(a.workflowRunId, a.step);
      },
      keyFor: (taskId, n) => `${taskId}--${n}`,
    });
    this.pullRequests = new PullRequestWatcher({
      db: cfg.db,
      repoPath: cfg.repoPath,
      gh: cfg.ghBin ?? 'gh',
      emit: (e) => this.emit(e),
      flows: () => this.library.valid(),
      createTask: (title, description) => this.createTask(title, description, undefined, { skipTriggers: true }),
      apply: async (taskId, slug) => void (await this.workflows.apply(taskId, slug, { auto: true })),
      setting: (k) => this.repo.setting(k),
      setSetting: (k, v) => this.repo.setSetting(k, v),
      locale: () => this.locale(),
    });
    this.prPanel = new PrPanelService(cfg.repoPath, cfg.ghBin ?? 'gh', cfg.ghProbe);
    this.publish = new PublishService({
      repoPath: cfg.repoPath,
      repo: this.repo,
      gh: this.prPanel,
      emit: (e) => this.emit(e),
      worktrees: () => this.useWorktrees,
      // The status covers an agent that is still being prepared.
      taskBusy: (taskId) => !!this.runningFor(taskId) || !!this.arenas.openFor(taskId) || this.repo.taskRow(taskId)?.status === 'running',
      doneList: (taskId) => this.store.getHandoff(taskId)?.payload.done ?? [],
      flowState: (taskId) => this.workflows.publishState(taskId),
      cancelFlow: async (taskId) => {
        await this.workflows.cancel(taskId);
        // Not publishing is not undoing: the work stays for review.
        this.repo.updateTask(taskId, { status: 'review' });
        this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
      },
      startFix: async (taskId, output) => {
        if (this.workflows.publishState(taskId) === 'waiting') return this.workflows.fixPublish(taskId, output);
        await this.startRun(taskId, { prompt: AGENT.publishFixTask(this.repo.taskRow(taskId)!.title, output) });
      },
      onPublished: (taskId, pr) => this.onPublished(taskId, pr),
    });
    this.triggers = new TriggerWatcher({
      db: cfg.db,
      repoPath: cfg.repoPath,
      gh: cfg.ghBin ?? 'gh',
      emit: (e) => this.emit(e),
      flows: () => this.library.valid(),
      createTask: (title, description) => this.createTask(title, description, undefined, { skipTriggers: true }),
      apply: async (taskId, slug) => void (await this.workflows.apply(taskId, slug, { auto: true })),
      setting: (k) => this.repo.setting(k),
      setSetting: (k, v) => this.repo.setSetting(k, v),
      locale: () => this.locale(),
    });
    this.automation = new AutomationService({
      now: () => new Date(),
      settings: () => this.routing.settings().automation!,
      store: {
        setting: (k) => this.repo.setting(k),
        setSetting: (k, v) => this.repo.setSetting(k, v),
        automationJobsForTask: (taskId) => this.repo.automationJobsForTask(taskId),
        taskStatus: (taskId) => this.repo.task(taskId)?.status,
      },
      isDuplicate: (fix) => this.isDuplicateFix(fix),
      runFix: (fix, opts) => this.runFix(fix, opts),
      hasQuota: (fix) => this.fixHasAutoQuota(fix),
      listPrs: () => this.automationPrList(),
      emit: (e) => this.emit(e),
      // Same rule as the PR/CI watchers: only in a git repo with worktrees, where PR fixes can run.
      pollMs: () => (this.useWorktrees ? (this.cfg.prPollMs ?? 120_000) : 0),
      repoPath: cfg.repoPath,
      track: (p) => this.track(p),
    });
  }

  private readonly installed = new Set<ProviderAdapter>();

  /**
   * Re-reads which providers are installed and their model lists (local servers come and go),
   * then pushes the result through `settings.updated`, which already carries `models`.
   */
  async refreshCatalog(): Promise<void> {
    await this.loadCatalog();
    this.emitSettings();
  }

  /**
   * Same reload without emitting anything. The Workspace uses it for inactive repos: the adapters are
   * shared, so their catalog must follow the active repo's, but only the active repo talks to the UI.
   */
  async reloadCatalog(): Promise<void> {
    await this.loadCatalog();
  }

  /** Bumped by every load; a load that finishes after a newer one started keeps its result to itself. */
  private catalogGen = 0;

  private async loadCatalog(): Promise<void> {
    const gen = ++this.catalogGen;
    const data = await readCatalog(this.cfg.adapters);
    if (gen !== this.catalogGen) return;
    this.setCatalog(data);
    this.cfg.onCatalog?.(data);
  }

  /** Takes a catalog another repo just read, without asking the CLIs again or emitting anything. */
  adoptCatalog(data: CatalogData): void {
    this.catalogGen++;
    this.setCatalog(data);
  }

  /** Swapped at once so readers never see a half-filled catalog. */
  private setCatalog(data: CatalogData): void {
    this.installed.clear();
    for (const a of data.installed) this.installed.add(a);
    this.catalog = new Map(data.models);
  }

  async init(): Promise<void> {
    const known = this.cfg.startCatalog?.();
    if (known) this.setCatalog(known);
    else await this.loadCatalog();
    const git = await isGitRepo(this.cfg.repoPath);
    this.useWorktrees = (this.cfg.worktrees ?? true) && git;
    if (git) {
      await excludeHubDirs(this.cfg.repoPath);
      this.cachedBranches = await listBranches(this.cfg.repoPath);
    }
    syncInstructionFiles(this.cfg.repoPath);
    this.library.start();
    await this.refreshCity();
    if (this.cfg.watchCity !== false) this.city.watch();
    this.game.check();
    const pollMs = this.cfg.quotaPollMs ?? 300_000;
    if (pollMs > 0) {
      this.track(this.refreshCliTools());
      this.track(this.pollQuotas());
      this.pollTimer = setInterval(() => this.track(this.pollQuotas()), pollMs);
      this.pollTimer.unref?.();
      // Cheap check every minute: a window that resets shows up at zero right away.
      this.resetTimer = setInterval(() => this.track(this.checkQuotaResets()), 60_000);
      this.resetTimer.unref?.();
    }
    const prMs = this.cfg.prPollMs ?? 120_000;
    if (prMs > 0 && this.useWorktrees) {
      const pollRemote = () => {
        this.track(this.pullRequests.poll());
        this.track(this.triggers.pollCi());
      };
      this.prTimer = setInterval(pollRemote, prMs);
      this.prTimer.unref?.();
      pollRemote();
    }
    const commitMs = this.cfg.commitPollMs ?? (this.cfg.prPollMs === 0 ? 0 : 60_000);
    if (commitMs > 0 && this.useWorktrees) {
      this.commitTimer = setInterval(() => this.track(this.triggers.pollCommits()), commitMs);
      this.commitTimer.unref?.();
      this.track(this.triggers.pollCommits());
    }
    this.automation.sync();
  }

  /** Starts or stops the automatic mode's open-PR poll after the global settings changed (Workspace, inactive repos). */
  syncAutomation(): void {
    this.automation.sync();
  }

  /** Stops timers (tests and shutdown). */
  close(): void {
    this.closed = true;
    this.shells.closeAll();
    for (const id of [...this.pendingPermissions.keys()]) this.respondPermission(id, 'deny');
    this.library.close();
    this.city.close();
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.resetTimer) clearInterval(this.resetTimer);
    if (this.prTimer) clearInterval(this.prTimer);
    if (this.commitTimer) clearInterval(this.commitTimer);
    this.automation.close();
    this.stopPrWatch();
    for (const p of this.proposals.values()) clearTimeout(p.timer);
    this.proposals.clear();
    // A removed repository must not leave its windows open.
    if (this.cfg.browser) for (const t of this.repo.taskRows()) void this.cfg.browser.close(t.id).catch(() => undefined);
  }

  /** Background work: awaited by idle(); failures surface as an error event, never silently. */
  private track<T>(p: Promise<T>): Promise<T> {
    this.background.add(p);
    void p
      .catch((err: unknown) => this.emit(errorEvent(err)))
      .finally(() => this.background.delete(p));
    return p;
  }

  /** Reads quotas that adapters can report outside of a run (agy /usage). */
  private lastQuotaCheck = Date.now();
  private resetTimer?: ReturnType<typeof setInterval>;

  get repoPath(): string {
    return this.cfg.repoPath;
  }

  get db(): HubDb {
    return this.cfg.db;
  }

  get activeCount(): number {
    return this.active.size;
  }

  localTokensSince(provider: string, since: number): number {
    return this.repo.localTokensSince(provider, since);
  }

  async checkQuotaResets(): Promise<void> {
    const at = Date.now();
    const expired = this.repo.expiredQuotas(this.lastQuotaCheck, at);
    for (const window of expired) this.emit({ t: 'quota.updated', window });
    if (expired.length) this.emitRoutePreview();
    this.lastQuotaCheck = at;
    // Local quota sources (the Claude status line file) are free to read.
    for (const a of this.installed) {
      if (!a.localQuota || !a.readQuota) continue;
      for (const ev of await a.readQuota(this.cfg.repoPath).catch(() => [])) if (ev.type === 'quota_hint') this.recordQuota(a.provider, ev);
    }
    await this.startWaiting();
  }

  private reusePromptFor(taskId: string, fromId: string): string {
    const row = this.repo.taskRow(taskId);
    const from = this.repo.taskRow(fromId);
    const handoff = this.store.getHandoff(fromId);
    if (!row || !from || !handoff) throw new HubError(msg('task.noHandoff'));
    return reusePrompt(row.title, row.description ?? undefined, from as any, handoff);
  }

  /** Flows and tasks waiting for quota start once there is quota (ADR-0017). */
  async startWaiting(): Promise<void> {
    await this.workflows.resumeWaiting();
    for (const row of this.repo.queuedTasks()) {
      if (this.runningFor(row.id) || this.repo.openWorkflowFor(row.id) || row.status === 'done') {
        this.repo.setQueued(row.id, false);
        continue;
      }
      const model = this.queuedModel(row);
      if (!model) continue;
      this.repo.setQueued(row.id, false);
      this.emit(noticeEvent('info', msg('task.quotaBack', { title: row.title, model: this.modelRef(model).label })));
      await this.startRun(row.id, { model }).catch((err) => {
        this.emit(errorEvent(err));
        this.emit({ t: 'task.updated', task: this.repo.task(row.id)! });
      });
    }
  }

  /** The model a queued task would run on now, if it has quota: its own if chosen by hand, else the router's. */
  private queuedModel(row: Record<string, any>): string | undefined {
    if (row.manual_override) return this.routing.hasQuota(this.modelRef(row.assigned_model).provider) ? row.assigned_model : undefined;
    return this.routing.route(row.level ?? 3, { estimatedTokens: row.estimated_tokens ?? undefined }).chosen?.model;
  }

  private queueRun(taskId: string, queued: boolean): void {
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    if (queued && (this.runningFor(taskId) || this.repo.openWorkflowFor(taskId))) throw new HubError(msg('task.busyOrFlow'));
    if (queued && row.status === 'done') throw new HubError(msg('task.alreadyDone'));
    this.repo.setQueued(taskId, queued);
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    if (queued) this.track(this.startWaiting());
  }

  async pollQuotas(): Promise<void> {
    for (const a of this.installed) {
      if (!a.readQuota) continue;
      try {
        for (const ev of await a.readQuota(this.cfg.repoPath)) {
          if (ev.type === 'quota_hint') this.recordQuota(a.provider, ev);
        }
      } catch {
        // Best effort.
      }
    }
  }

  subscribe(listener: (e: HubEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(e: HubEvent): void {
    for (const l of this.listeners) l(e);
    // Flow progress changes what the buildings show.
    if (e.t === 'workflow.updated') this.emitCity();
    if (e.t === 'workflow.finished') this.track(this.onFlowDone(e.id, e.taskId, e.module));
    // Arquitecto unlocks an exclusive template in the library.
    if (e.t === 'game.reward' && e.achievement?.cosmetic === 'exclusive_template') this.emit({ t: 'flows.updated', flows: this.library.entries() });
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  async handle(cmd: HubCommand): Promise<void> {
    try {
      switch (cmd.c) {
        case 'hello':
          this.emit({ t: 'snapshot', snapshot: this.snapshot() });
          break;
        case 'task.create':
          this.createTask(cmd.title, cmd.description, cmd.model, { baseBranch: cmd.baseBranch, ruleSlugs: cmd.ruleSlugs, module: cmd.module });
          break;
        case 'run.start':
          await this.startRun(cmd.taskId, { model: cmd.model, prompt: cmd.prompt ?? (cmd.reuseFrom ? this.reusePromptFor(cmd.taskId, cmd.reuseFrom) : undefined) });
          break;
        case 'report.get':
          this.emit({
            t: 'report.ready',
            report: weeklyReport(this.cfg.db, (id) => this.modelRef(id), Date.now(), cmd.days ?? 7, this.projectId),
          });
          break;
        case 'task.similar': {
          const row = this.repo.taskRow(cmd.taskId);
          if (!row) break;
          const others = this.repo.taskRows();
          this.emit({ t: 'task.similar', taskId: cmd.taskId, matches: await findSimilarWork(row as any, others as any, this.memory, this.store) });
          break;
        }
        case 'run.queue':
          this.queueRun(cmd.taskId, cmd.queued);
          break;
        case 'run.cancel':
          await this.userStop(cmd.runId);
          break;
        case 'run.backlog':
          this.emit({ t: 'run.backlog', runId: cmd.runId, chunks: this.repo.output(cmd.runId) });
          this.emitCommands(cmd.runId, this.active.get(cmd.runId)?.commands);
          break;
        case 'handoff.pass':
          await this.passBaton(cmd.taskId, cmd.toModel, cmd.note);
          break;
        case 'task.update':
          this.updateTask(cmd.taskId, cmd.status, cmd.model, cmd.title, cmd.description, cmd.baseBranch, cmd.ruleSlugs, cmd.testUrl);
          break;
        case 'library.list':
        case 'library.seedDefaults':
        case 'rule.save':
        case 'rule.delete':
        case 'rule.toggleAutoApply':
        case 'prompt.save':
        case 'prompt.delete':
        case 'prompt.markUsed':
          this.handleLibrary(cmd);
          break;
        case 'codeGraph.reindex':
          this.cfg.db.exec('BEGIN');
          try {
            this.cfg.db.prepare('DELETE FROM code_edges').run();
            this.cfg.db.prepare('DELETE FROM code_files').run();
            this.cfg.db.exec('COMMIT');
          } catch (err) {
            this.cfg.db.exec('ROLLBACK');
            throw err;
          }
          this.emit({ t: 'codeIndex.updated', status: this.codeIndex.status() });
          await this.refreshCity();
          break;
        case 'codeGraph.setControl':
          this.codeIndex.setControl(cmd.enabled);
          break;
        case 'codeGraph.plan':
          try {
            this.emit({ t: 'codeGraph.plan', plan: buildingPlan(this.cfg.db, this.codeIndex.index, cmd.module, this.city.buildings, cmd.taskId) });
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            console.warn(`[code-index] plan: ${error}`);
            this.emit({ t: 'codeGraph.planError', module: cmd.module, error });
          }
          break;
        case 'codeGraph.stats':
          this.emit({ t: 'codeGraph.stats', stats: codeGraphStats(this.cfg.db) });
          break;
        case 'settings.update':
          this.routing.updateSettings(cmd.patch);
          if (cmd.patch.automation !== undefined) this.automation.sync();
          if (cmd.patch.local !== undefined) {
            // Probe errors must never reject the command; refreshCatalog emits the settings once.
            await this.refreshCatalog().catch((err) => console.warn(`[local] ${err instanceof Error ? err.message : String(err)}`));
          } else this.emitSettings();
          // Built-in templates are listed in the UI language (Fase 18 §4.3).
          if (cmd.patch.locale !== undefined) this.emit({ t: 'flows.updated', flows: this.library.entries() });
          break;
        case 'models.refresh':
          for (const a of this.cfg.adapters) a.clearModelCache?.();
          await this.refreshCatalog();
          break;
        case 'local.test':
          await this.testLocal(cmd.baseUrl, this.localTestKey(cmd.baseUrl, cmd.apiKey));
          break;
        case 'machine.info':
          this.emit({ t: 'machine.info', machine: await this.machineReader() });
          break;
        case 'price.update':
          this.repo.setPrice(cmd.price);
          this.emitSettings();
          break;
        case 'switch.confirm':
          await this.confirmSwitch(cmd.taskId);
          break;
        case 'switch.cancel':
          this.cancelSwitch(cmd.taskId);
          break;
        case 'switch.undo':
          await this.undoSwitch(cmd.taskId);
          break;
        case 'dev.simulateQuota':
          this.simulateQuota(cmd.provider, cmd.pct);
          break;
        case 'flow.save': {
          const { warnings } = this.library.save(cmd.yaml, cmd.previousSlug);
          this.emit({ t: 'flows.updated', flows: this.library.entries() });
          this.game.check();
          if (warnings.length) this.emit(noticeEvent('warn', msg('flow.savedWithWarnings', { warnings: warnings.join('; ') })));
          break;
        }
        case 'flow.delete':
          this.library.remove(cmd.slug);
          this.emit({ t: 'flows.updated', flows: this.library.entries() });
          break;
        case 'flow.generate':
          await this.workflows.generate(cmd.description, [...this.catalog.values()].map((m) => ({ id: m.model, label: m.label })));
          break;
        case 'flow.generateFromRepo': {
          const ctx = gatherRepoFlowContext(this.cfg.repoPath, this.routing.settings().allowedCommands);
          const sourceLabel = ctx.sources.length ? ctx.sources.join(', ') : ctx.repoName;
          await this.workflows.generate(
            ctx.promptDescription,
            [...this.catalog.values()].map((m) => ({ id: m.model, label: m.label })),
            { suggestedCommands: ctx.suggestedCommands, source: sourceLabel },
          );
          break;
        }
        case 'permission.respond':
          this.respondPermission(cmd.requestId, cmd.decision);
          break;
        case 'ticket.import':
          await this.handleTicketImport(cmd.input);
          break;
        case 'shell.open': {
          if (this.unsupported.includes('terminal')) throw new HubError(msg('platform.unavailable'));
          const wt = taskWorktreePath(this.cfg.repoPath, cmd.taskId);
          const cwd = existsSync(wt) ? wt : this.cfg.repoPath;
          this.shells.open(cmd.taskId, cwd, cmd.cols, cmd.rows);
          break;
        }
        case 'shell.input':
          this.shells.write(cmd.taskId, cmd.data);
          break;
        case 'shell.resize':
          this.shells.resize(cmd.taskId, cmd.cols, cmd.rows);
          break;
        case 'shell.close':
          this.shells.close(cmd.taskId);
          break;
        case 'flow.apply':
          await this.workflows.apply(cmd.taskId, cmd.slug, { supervised: cmd.supervised });
          break;
        case 'workflow.pause':
          await this.workflows.pause(cmd.taskId);
          break;
        case 'workflow.resume':
          await this.workflows.resume(cmd.taskId);
          break;
        case 'workflow.cancel': {
          const arena = this.arenas.openFor(cmd.taskId);
          if (arena) await this.arenas.cancel(arena.id);
          await this.workflows.cancel(cmd.taskId);
          break;
        }
        case 'workflow.approve':
          await this.workflows.approve(cmd.workflowRunId, cmd.note, { nextInstructions: cmd.nextInstructions, skipNext: cmd.skipNext });
          break;
        case 'workflow.checkpointDiff':
          this.emit({ t: 'task.diff', diff: await this.workflows.checkpointDiff(cmd.workflowRunId) });
          break;
        case 'workflow.reject':
          await this.workflows.reject(cmd.workflowRunId, cmd.note);
          break;
        case 'workflow.browserReady':
          await this.workflows.browserReady(cmd.workflowRunId);
          break;
        case 'workflow.browserOpen':
          await this.workflows.browserOpen(cmd.workflowRunId);
          break;
        case 'browser.shot':
          this.browserShot(cmd.runId, cmd.file);
          break;
        case 'task.file':
          this.taskFile(cmd.taskId, cmd.file);
          break;
        case 'publish.open':
          await this.publish.open(cmd.taskId, cmd.base);
          break;
        case 'publish.send':
          await this.publish.send(cmd.taskId, cmd.input);
          break;
        case 'publish.discard':
          await this.publish.discard(cmd.taskId);
          break;
        case 'publish.fix':
          await this.publish.fix(cmd.taskId);
          break;
        case 'task.diff':
          this.emit({ t: 'task.diff', diff: await this.diff(cmd.taskId) });
          break;
        case 'task.merge':
          await this.merge(cmd.taskId);
          break;
        case 'task.resolveConflicts':
          await this.resolveConflicts(cmd.taskId, cmd.model, { autoMerge: cmd.autoMerge });
          break;
        case 'task.discard':
          await this.discard(cmd.taskId);
          break;
        case 'game.claim':
          this.game.claim(cmd.goalId, cmd.week);
          break;
        case 'cosmetic.equip':
          this.game.equip(cmd.id, cmd.equipped);
          if (cmd.id === 'exclusive_template') this.emit({ t: 'flows.updated', flows: this.library.entries() });
          break;
        case 'workflow.removeStep':
          this.workflows.removeStep(cmd.workflowRunId, cmd.index);
          break;
        case 'workflow.addStep':
          await this.workflows.addStep(cmd.workflowRunId, cmd.step, cmd.at);
          break;
        case 'worktrees.list':
          this.emit({ t: 'worktrees.listed', worktrees: await this.worktrees() });
          break;
        case 'worktrees.remove':
          await this.removeWorktrees(cmd.keys);
          break;
        case 'memory.list':
          this.emit({
            t: 'memory.listed',
            entries: listMemoryEntries(this.cfg.db, this.store, (p) => this.city.moduleFor(p), cmd),
            contextMd: this.store.readMasterContext(),
          });
          break;
        case 'memory.search':
          this.emit({
            t: 'memory.listed',
            entries: await searchMemoryEntries(this.cfg.db, this.store, this.memory, (p) => this.city.moduleFor(p), cmd.query, cmd),
            contextMd: this.store.readMasterContext(),
            query: cmd.query,
          });
          break;
        case 'memory.update': {
          if (cmd.source === 'context') {
            await this.store.writeMasterContext(cmd.body);
            this.emit(noticeEvent('info', msg('memory.contextSaved')));
          } else if (cmd.source === 'decision') {
            const ok = await this.store.updateDecision(cmd.ref, cmd.title ?? '', cmd.body);
            if (!ok) throw new HubError(msg('memory.decisionGone'));
            this.emit(noticeEvent('info', msg('memory.decisionUpdated')));
          } else if (cmd.source === 'note') {
            await this.store.saveNote(cmd.ref, cmd.title ?? '', cmd.body);
            this.emit(noticeEvent('info', msg('memory.noteUpdated')));
          }
          this.emit({
            t: 'memory.listed',
            entries: listMemoryEntries(this.cfg.db, this.store, (p) => this.city.moduleFor(p)),
            contextMd: this.store.readMasterContext(),
          });
          break;
        }
        case 'memory.createNote':
          await this.store.saveNote(undefined, cmd.title, cmd.body, cmd.module);
          this.emit(noticeEvent('info', msg('memory.noteSaved')));
          this.emit({
            t: 'memory.listed',
            entries: listMemoryEntries(this.cfg.db, this.store, (p) => this.city.moduleFor(p)),
            contextMd: this.store.readMasterContext(),
          });
          break;
        case 'memory.delete':
          if (cmd.source === 'decision') this.store.deleteDecision(cmd.ref);
          else if (cmd.source === 'handoff') this.store.deleteHandoff(cmd.ref);
          else if (cmd.source === 'note') this.store.deleteNote(cmd.ref);
          else if (cmd.source === 'doc') this.store.deleteDoc(cmd.ref);
          else throw new HubError(msg('memory.contextNotDeletable'));
          this.emit(noticeEvent('info', msg('memory.entryDeleted')));
          this.emit({
            t: 'memory.listed',
            entries: listMemoryEntries(this.cfg.db, this.store, (p) => this.city.moduleFor(p)),
            contextMd: this.store.readMasterContext(),
          });
          break;
        case 'memory.listDocs': {
          const files = (await isGitRepo(this.cfg.repoPath)) ? await listRepoFiles(this.cfg.repoPath) : [];
          this.emit({ t: 'memory.docs', candidates: listDocCandidates(this.cfg.repoPath, files, this.cfg.db) });
          break;
        }
        case 'memory.importDocs': {
          const res = await importDocuments(this.cfg.repoPath, this.memory, cmd.paths);
          const files = (await isGitRepo(this.cfg.repoPath)) ? await listRepoFiles(this.cfg.repoPath) : [];
          this.emit({ t: 'memory.docs', candidates: listDocCandidates(this.cfg.repoPath, files, this.cfg.db) });
          this.emit({
            t: 'memory.listed',
            entries: listMemoryEntries(this.cfg.db, this.store, (p) => this.city.moduleFor(p)),
            contextMd: this.store.readMasterContext(),
          });
          this.emit(noticeEvent('info', msg('memory.imported', { files: res.files, chunks: res.chunks })));
          break;
        }
        case 'arena.start':
          await this.arenas.start(cmd.taskId, cmd.models);
          break;
        case 'arena.pick':
          await this.arenas.pick(cmd.arenaId, cmd.runId);
          break;
        case 'arena.cancel':
          await this.arenas.cancel(cmd.arenaId);
          break;
        case 'arena.diff':
          this.emit({ t: 'arena.diff', arenaId: cmd.arenaId, runId: cmd.runId, diff: await this.arenas.diff(cmd.arenaId, cmd.runId) });
          break;
        case 'city.enter':
          await this.enterCityScope(cmd.scope);
          break;
        case 'city.relayout': {
          const targetScope = cmd.scope ?? this.cityScope;
          await this.city.relayout(targetScope);
          if (targetScope.length) await this.enterCityScope(targetScope);
          else this.emitCity();
          break;
        }
        case 'city.organize':
          await this.organizeCity(cmd.scope);
          break;
        case 'city.resetScope':
          await this.resetCityScope(cmd.scope);
          break;
        case 'city.impact':
          await this.computeCityImpact(cmd.taskId, cmd.branch);
          break;
        case 'git.branches':
          await this.refreshBranches();
          break;
        case 'cli.refresh':
          await this.refreshCliTools();
          break;
        case 'doctor.run':
          await this.runDoctorDiagnostics(true);
          break;
        case 'doctor.fix':
          await this.applyDoctorFix(cmd.action);
          break;
        case 'pr.list':
          await this.refreshPrList(cmd.state ?? 'open', !!cmd.force);
          break;
        case 'pr.detail':
          await this.handlePrDetail(cmd.number, !!cmd.force);
          break;
        case 'pr.diff':
          await this.handlePrDiff(cmd.number);
          break;
        case 'pr.checkLog':
          await this.handlePrCheckLog(cmd.number, cmd.runId);
          break;
        case 'gh.profile':
          await this.handleGhProfile(cmd.login, !!cmd.isBot);
          break;
        case 'pr.watch':
          this.handlePrWatch(cmd.active, cmd.state, cmd.number);
          break;
        case 'pr.comment':
          await this.handlePrComment(cmd.number, cmd.body);
          break;
        case 'pr.review':
          await this.handlePrReview(cmd.number, cmd.event, cmd.body);
          break;
        case 'pr.merge':
          await this.handlePrMerge(cmd.number, cmd.method, cmd.deleteBranch);
          break;
        case 'pr.ready':
          await this.handlePrReady(cmd.number, !!cmd.undo);
          break;
        case 'pr.updateBranch':
          await this.handlePrUpdateBranch(cmd.number, !!cmd.rebase);
          break;
        case 'pr.rerunCheck':
          await this.handlePrRerunCheck(cmd.number, cmd.runId, cmd.failedOnly ?? true);
          break;
        case 'pr.create':
          await this.handlePrCreate(cmd);
          break;
        case 'pr.checkoutTask':
          await this.handlePrCheckoutTask(cmd.number);
          break;
        case 'pr.fixCi':
          await this.handlePrFixCi(cmd);
          break;
        case 'automation.fix':
          await this.runFix(cmd.fix, { auto: false });
          break;
        case 'pr.addressReview':
          await this.handlePrAddressReview(cmd);
          break;
      }
    } catch (err) {
      this.emit(errorEvent(err));
    }
  }

  snapshot(): Snapshot {
    const game = this.game.view();
    return {
      mode: 'live',
      projectName: this.projectId,
      repoPath: this.cfg.repoPath,
      currentBranch: this.cachedBranches.current,
      branches: this.cachedBranches.branches,
      cliTools: this.cachedCliTools,
      unsupported: this.unsupported,
      detectedTestCommand: detectTestCommand(this.cfg.repoPath),
      models: this.offeredModels(),
      opencodeCatalog: [...this.catalog.values()].filter((m) => m.provider === 'opencode'),
      runs: this.repo.runs(),
      defaultModel: this.defaultModel(),
      tasks: this.repo.tasks(),
      buildings: this.buildingsWithAgents(),
      roads: this.city.roads,
      repoLanguages: this.city.languages,
      quotas: this.repo.quotas(),
      player: game.player,
      game,
      arenas: this.arenas.views(),
      pendingPermissions: [...this.pendingPermissions.values()].map((p) => p.request),
      settings: this.uiSettings(),
      prices: this.repo.prices(),
      forecasts: this.routing.forecasts(),
      flows: this.library.entries(),
      workflows: this.workflows.views(),
      workflow: this.workflows.views().find((w) => w.status === 'running' || w.status === 'paused'),
      rules: this.promptLibrary?.listRules() ?? [],
      prompts: this.promptLibrary?.listPrompts() ?? [],
      codeIndex: this.codeIndex.status(),
    };
  }

  /** library.* / rule.* / prompt.* commands; every change re-broadcasts the whole library. */
  private handleLibrary(cmd: LibraryCommand): void {
    const lib = this.promptLibrary;
    if (!lib) throw new HubError(msg('library.unavailable'));
    const res = applyLibraryCommand(lib, cmd);
    if (res.notice) this.emit(noticeEvent('info', res.notice));
    this.emit({ t: 'library.updated', rules: lib.listRules(), prompts: lib.listPrompts() });
  }

  /** UI language mirrored from the desktop (Fase 18 §4.4); Spanish until the desktop says otherwise. */
  locale(): 'es' | 'en' {
    return this.routing.settings().locale ?? 'es';
  }

  private libraryContext() {
    return { repoPath: this.cfg.repoPath, profileIds: this.cfg.profileIdsForRepo?.() ?? [] };
  }

  /** Renders a flow step's library prompt with the task's builtin variables (Plan 5, Fase 16). */
  private async resolveStepPrompt(taskId: string, step: FlowStep): Promise<{ text?: string; missingSlug?: string }> {
    if (!step.prompt) return {};
    const prompt = this.promptLibrary?.resolvePrompt(step.prompt, this.libraryContext());
    if (!prompt) return { missingSlug: step.prompt };
    this.promptLibrary!.markPromptUsed(prompt.id);
    const row = this.repo.taskRow(taskId);
    let archivos = '';
    if (this.useWorktrees && existsSync(taskWorktreePath(this.cfg.repoPath, taskId))) {
      archivos = await changedFilesForTask(this.cfg.repoPath, taskId, row?.base_branch ?? undefined)
        .then((r) => r.files.join('\n'))
        .catch(() => '');
    }
    const text = renderPromptTemplate(prompt.body, {
      tarea: row?.title,
      descripcion: row?.description ?? undefined,
      rama: `hub/${taskId}`,
      repo: this.projectId,
      modulo: row?.module ?? undefined,
      archivos,
    });
    return { text };
  }

  /** Probes a server without saving anything; the api key comes from the command and is never logged. */
  /**
   * Key for `local.test`. No key (or the mask) from the UI means "use the stored one", but only for the
   * stored server: the saved key is never sent to a different host.
   */
  private localTestKey(baseUrl: string, sent?: string): string | undefined {
    if (sent && sent !== LOCAL_API_KEY_MASK) return sent;
    const stored = this.routing.settings().local;
    return stored?.baseUrl && sameUrl(stored.baseUrl, baseUrl) ? stored.apiKey : undefined;
  }

  private async testLocal(baseUrl: string, apiKey?: string): Promise<void> {
    const client = new LocalClient({ baseUrl, apiKey });
    const t0 = Date.now();
    let ids: string[] = [];
    try {
      ids = (await client.listModels()).map((m) => m.id);
    } catch {
      // Reported below as unreachable.
    }
    const ms = Date.now() - t0;
    if (!ids.length) {
      this.emit({ t: 'local.testResult', ok: false, ids: [], ms, msg: msg('local.unreachable', { url: baseUrl }) });
      return;
    }
    const details = await client.ollamaDetails();
    // The probe runs on the first model that really runs here (not Ollama cloud); it also times the first answer.
    const probeModel = details ? details.find((d) => !d.cloud)?.id : ids[0];
    let jsonSchema: boolean | undefined = false;
    let firstMs: number | undefined;
    if (probeModel) {
      const p0 = Date.now();
      try {
        const r = await client.chatJson({
          model: probeModel,
          prompt: 'Reply with {"ok": true}.',
          schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
          timeoutMs: this.localProbeTimeoutMs,
        });
        jsonSchema = r.schemaUsed;
        // Includes the plain-JSON retry when the server rejected json_schema (chatJson cannot split the two).
        firstMs = Date.now() - p0;
      } catch (e) {
        if (e instanceof Error && e.name === 'TimeoutError') {
          // The model never answered in time: slow-first-token, and json_schema support is unknown.
          // max() keeps the verdict independent of a lowered test timeout.
          firstMs = Math.max(Date.now() - p0, SLOW_FIRST_TOKEN_MS);
          jsonSchema = undefined;
        } else {
          jsonSchema = false;
        }
      }
    }
    const machine = await this.machineReader();
    // The probe loaded its model, so /api/ps now shows the context it really runs with. That is the server
    // default (OLLAMA_CONTEXT_LENGTH, not visible remotely) only when the probe has no num_ctx of its own and
    // was not capped by its trained maximum; otherwise models that are not loaded stay 'unknown'.
    let resolved = details;
    if (details && probeModel) {
      const probe = details.find((d) => d.id === probeModel);
      const observed = (await client.loadedContexts()).get(probeModel) ?? probe?.loadedContext;
      const withProbe = details.map((d) => (d.id === probeModel && d.loadedContext === undefined && observed !== undefined ? { ...d, loadedContext: observed } : d));
      const serverDefault =
        observed !== undefined && probe?.configuredContext === undefined && probe?.maxContext !== undefined && observed < probe.maxContext ? observed : undefined;
      resolved = withServerContext(withProbe, serverDefault);
    }
    const fits = (resolved ?? ids.map((id) => ({ id, cloud: false }))).map((d) => fitModel(d, machine, d.id === probeModel ? firstMs : undefined));
    this.emit({ t: 'local.testResult', ok: true, ids, fits, machine, recommendations: recommend(machine), ms, ...(jsonSchema !== undefined ? { jsonSchema } : {}) });
  }

  /** Settings as the UI may see them: the local api key is replaced by a mask and never leaves the core. */
  private uiSettings(): HubSettings {
    const s = this.routing.settings();
    return s.local?.apiKey ? { ...s, local: { ...s.local, apiKey: LOCAL_API_KEY_MASK } } : s;
  }

  private emitSettings(): void {
    this.emit({ t: 'settings.updated', settings: this.uiSettings(), prices: this.repo.prices(), models: this.offeredModels() });
    this.emit({ t: 'forecast.updated', forecasts: this.routing.forecasts() });
    this.emitRoutePreview(true);
  }

  private lastPreviewJson = '';

  /**
   * Small dedicated event: quota changes re-emit only this, not the whole settings. Quota paths dedupe against the
   * last emission (a quota_hint that changes no choice sends nothing); settings and catalog changes force it.
   */
  private emitRoutePreview(force = false): void {
    const preview = this.routing.routePreview();
    const json = JSON.stringify(preview);
    if (!force && json === this.lastPreviewJson) return;
    this.lastPreviewJson = json;
    this.emit({ t: 'routing.preview', preview });
  }

  /**
   * New task: heuristic level and route right away, then (in the background)
   * the cheap-LLM classifier refines the level and re-routes (SPEC §7.1).
   */
  createTask(title: string, description?: string, model?: string, opts: { skipTriggers?: boolean; baseBranch?: string; ruleSlugs?: string[]; module?: string } = {}) {
    const id = newId('task');
    const h = this.routing.heuristic(title, description, this.moduleNames());
    const routed = model ? undefined : this.routing.route(h.level, { estimatedTokens: h.estimatedTokens });
    const chosen = model ?? routed?.chosen?.model ?? this.defaultModel().model;
    const baseBranch = opts.baseBranch?.trim() || undefined;
    this.repo.insertTask({ id, projectId: this.projectId, title, description, baseBranch, model: chosen, manual: !!model, ruleSlugs: opts.ruleSlugs });
    this.repo.updateTask(id, { level: h.level, reasons: h.reasons, reasonMsgs: h.reasonMsgs, estimatedTokens: h.estimatedTokens, routeSteps: routed ? routed.steps : [{ model: chosen }] });
    const explicit = opts.module?.trim();
    const module = (explicit && this.moduleNames().includes(explicit) ? explicit : undefined) ?? inferTaskModule([title, description].filter(Boolean).join('\n'), this.moduleNames(), (p) => this.city.moduleFor(p));
    if (module) this.repo.updateTask(id, { module });
    const task = this.repo.task(id)!;
    this.emit({ t: 'task.created', task });
    if (opts.skipTriggers || model) this.noTriggers.add(id);
    if (this.routing.settings().llmClassifier) this.track(this.refineClassification(id));
    else if (!this.noTriggers.has(id)) this.workflows.autoApply(id, h.level);
    return task;
  }

  private async refineClassification(taskId: string): Promise<void> {
    const row = this.repo.taskRow(taskId);
    if (!row) return;
    const { result, usage, model } = await this.routing.classify(row.title, row.description ?? undefined, this.moduleNames());
    if (usage && model) this.repo.insertUsage({ runId: '', taskId, model, ...usage });
    const now = this.repo.taskRow(taskId)!;
    const patch: Parameters<CoreRepo['updateTask']>[1] = {
      level: result.level,
      reasons: result.reasons,
      reasonMsgs: result.reasonMsgs,
      estimatedTokens: result.estimatedTokens,
    };
    // Re-route only if nobody picked a model and it hasn't started.
    if (!now.manual_override && now.status === 'todo') {
      const r = this.routing.route(result.level, { estimatedTokens: result.estimatedTokens });
      if (r.chosen) patch.model = r.chosen.model;
      patch.routeSteps = r.steps;
    }
    this.repo.updateTask(taskId, patch);
    this.emit({ t: 'task.classified', taskId, level: result.level, reasons: result.reasons, ...(result.reasonMsgs ? { reasonMsgs: result.reasonMsgs } : {}) });
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    if (!this.noTriggers.has(taskId)) this.workflows.autoApply(taskId, result.level);
  }

  /** Kanban moves, title/description/baseBranch/testUrl edits and manual model choice; model null hands the task back to the router. */
  private updateTask(
    taskId: string,
    status?: Task['status'],
    model?: string | null,
    title?: string,
    description?: string | null,
    baseBranch?: string | null,
    ruleSlugs?: string[] | null,
    testUrl?: string | null,
  ): void {
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    const textPatch: { title?: string; description?: string | null; baseBranch?: string | null; ruleSlugs?: string[] | null; testUrl?: string | null } = {};
    if (testUrl !== undefined) textPatch.testUrl = testUrl?.trim() || null;
    if (ruleSlugs !== undefined) textPatch.ruleSlugs = ruleSlugs;
    if (title !== undefined && title.trim()) textPatch.title = title.trim();
    if (description !== undefined) textPatch.description = description ? description.trim() || null : null;
    if (baseBranch !== undefined && !this.repo.lastRun(taskId)) {
      textPatch.baseBranch = baseBranch ? baseBranch.trim() || null : null;
    }
    if (Object.keys(textPatch).length) {
      this.repo.updateTask(taskId, textPatch);
    }
    if (status && status !== 'running' && !this.runningFor(taskId)) {
      this.repo.updateTask(taskId, { status });
      if (status === 'done') {
        this.onTaskDone(taskId);
        this.workflows.closeWaitingWindow(taskId);
      }
    }
    if (model === null) {
      const r = this.routing.route(row.level ?? 3, { estimatedTokens: row.estimated_tokens ?? undefined });
      this.repo.updateTask(taskId, { manual: false, model: r.chosen?.model, routeSteps: r.steps });
    } else if (model) {
      const id = this.modelRef(model).model;
      this.repo.updateTask(taskId, { manual: true, model: id, routeSteps: [{ model: id }] });
    }
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
  }

  private moduleNames(): string[] {
    return this.city.buildings.map((b) => b.module);
  }

  /** Starts a run of the task on a model; resolves once the run is launched (not finished). */
  async startRun(
    taskId: string,
    opts: { model?: string; prompt?: string; handoff?: Handoff; step?: StepContext; role?: Run['role']; arena?: { id: string; key: string }; worktreeKey?: string } = {},
  ): Promise<Run> {
    // Just after start-up the models may be last session's: wait for the CLIs to answer.
    const pending = this.cfg.catalogReady?.();
    if (pending) await pending;
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    this.refusePublishing(taskId);
    // Arena contenders and parallel workflow branches run side by side; anything else waits for the task's run.
    if (!opts.arena && !opts.worktreeKey && this.runningFor(taskId)) throw new HubError(msg('flow.taskAlreadyRunning'));
    if (!opts.arena && this.arenas.openFor(taskId)) throw new HubError(msg('task.arenaOpen'));
    // A run started on a task with a flow in progress (provider switch, undo) belongs to its current step.
    const step = opts.step ?? this.workflows.stepContext(taskId);
    if (!step && this.repo.openWorkflowFor(taskId)) {
      throw new HubError(msg('task.flowPaused'));
    }
    this.browserEndpoint(taskId, step);

    // Without an explicit model, the router decides again: quotas may have moved.
    const r =
      !opts.model && !row.manual_override
        ? this.routing.route(row.level ?? 3, { estimatedTokens: row.estimated_tokens ?? undefined })
        : undefined;
    const model = this.modelRef(opts.model ?? r?.chosen?.model ?? row.assigned_model);
    const adapter = this.adapterFor(model.provider);
    const worktree = this.useWorktrees && step?.worktree !== false;
    if ((opts.arena || opts.worktreeKey) && !this.useWorktrees) throw new HubError(msg('task.parallelNeedsWorktrees'));
    const startRef = worktree && row.base_branch ? await resolveStartRef(this.cfg.repoPath, row.base_branch) : undefined;
    const cwd = opts.arena
      ? await ensureArenaWorktree(this.cfg.repoPath, taskId, opts.arena.key)
      : opts.worktreeKey
        ? await ensureArenaWorktree(this.cfg.repoPath, taskId, opts.worktreeKey)
        : worktree
          ? await ensureTaskWorktree(this.cfg.repoPath, taskId, startRef)
          : this.cfg.repoPath;
    // Asked to the browser itself: on macOS it outlives its last window, and the endpoint with it.
    if (step?.browser && !(await this.cfg.browser?.isOpen(taskId))) throw new HubError(msg('flow.browserWindowClosed'));
    // Paused, cancelled or launched again while all that was awaited. A browser step awaits nothing from here to its agent.
    const browserEndpoint = this.browserEndpoint(taskId, step);
    // The worktree took a while to create, and the person may have published meanwhile.
    this.refusePublishing(taskId);

    const runId = newId('run');
    this.repo.insertRun({
      id: runId,
      taskId,
      model,
      worktree: cwd,
      handoffFrom: opts.handoff?.id,
      role: step?.role ?? opts.role,
      workflow: step?.workflow,
      budgetTokens: step ? step.maxTokens : this.routing.settings().runBudgetTokens || undefined,
      arenaId: opts.arena?.id,
    });
    const login = step?.browser ? step.browserReady : undefined;
    if (login) this.repo.insertBrowserReport({ runId, url: login.url, fromRepo: login.fromRepo });
    this.repo.updateTask(taskId, { status: 'running', model: model.model, ...(r ? { routeSteps: r.steps } : {}) });
    const run = this.repo.run(runId)!;

    const prompt =
      opts.prompt ??
      (opts.handoff
        ? buildHandoffPrompt(opts.handoff, await this.store.getProjectContext(row.title))
        : [row.title, row.description].filter(Boolean).join('\n\n'));

    const entry: ActiveRun = { run, adapter, module: row.module ?? undefined, finished: Promise.resolve() };
    this.active.set(runId, entry);
    this.emit({ t: 'run.started', run });
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    this.emitCity();

    const prReview = step?.role === 'reviewer' && !!this.repo.prForTask(taskId);
    const prGuide = prReview
      ? AGENT.prReviewInstruction
      : '';
    const inherited = this.cfg.profileAllowedCommands?.() ?? [];
    const baseSystem = step ? `${AGENT_GUIDE}\n\n${step.system}${prGuide}` : AGENT_GUIDE;
    const rulesBlock = this.activeRulesBlock(row, step, opts.role);
    const graph = prReview ? { block: undefined, eligible: false } : this.codeIndex.blockFor(row.module ?? undefined, taskId);
    const graphBlock = graph.block;
    entry.metricsModule = graph.eligible ? (row.module ?? undefined) : undefined;
    entry.metrics = new RunMetricsTracker({ graphInjected: !!graphBlock, graphFiles: graphBlock?.count ?? 0, graphPaths: graphBlock?.paths });
    const liveAllowed = [...new Set([...(this.routing.settings().allowedCommands ?? []), ...inherited])];
    entry.finished = this.consume(entry, {
      runId,
      prompt,
      model: model.model,
      cwd,
      mcpConfigPath: step?.contextHub === false ? undefined : this.writeMcpConfig(runId, taskId, model.model, step?.workflow?.runId, prReview, browserEndpoint, step?.role === 'publish'),
      systemAppend: [baseSystem, AGENT.replyLanguage(this.locale()), login && AGENT.browserTarget(login.url), graphBlock?.text, rulesBlock].filter(Boolean).join('\n\n'),
      effort: this.routing.settings().effort,
      browser: !!browserEndpoint,
      allowedCommands: liveAllowed,
      approveCommand: (req) => this.requestCommandApproval(runId, taskId, row.title, req, liveAllowed),
    });
    return run;
  }

  // ── Browser steps (Fase 27) ───────────────────────────────────────────────

  /**
   * The window a browser step drives; undefined for any other run. Last line of defence: it throws unless the
   * person confirmed the login for this very launch (only WorkflowEngine.browserReady does) and its browser is running.
   */
  private browserEndpoint(taskId: string, step?: StepContext): string | undefined {
    if (!step?.browser) return undefined;
    if (!step.browserReady?.current()) throw new HubError(msg('flow.browserLoginFirst'));
    const endpoint = this.cfg.browser?.endpoint(taskId);
    if (!endpoint) throw new HubError(msg('flow.browserWindowClosed'));
    return endpoint;
  }

  /** Opens the task's window on the address to test: the task's own, else the repository's. */
  private async openBrowser(taskId: string): Promise<{ url: string; fromRepo: boolean; hints?: string }> {
    if (!this.cfg.browser) throw new HubError(msg('browser.noBrowser'));
    const own = this.repo.task(taskId)?.testUrl;
    const { url: repoUrl, hints, hosts } = this.routing.settings().browser ?? {};
    const raw = own ?? repoUrl;
    if (!raw?.trim()) throw new HubError(msg('browser.noUrl'));
    const url = parseTestUrl(raw);
    if (!url) throw new HubError(msg('browser.badUrl'));
    const down = await checkAddress(url);
    if (down) throw new HubError(down);
    const gone = () => new HubError(msg('browser.openFailed', { detail: 'the repository was closed' }));
    if (this.closed) throw gone();
    await this.cfg.browser.open(taskId, url, cleanHosts(hosts ?? []));
    if (this.closed) {
      await this.cfg.browser.close(taskId);
      throw gone();
    }
    return { url: url.href, fromRepo: !own, ...(hints?.trim() ? { hints: hints.trim() } : {}) };
  }

  private browserDir(runId: string): string {
    return join(this.cfg.repoPath, '.hub', 'runs', runId, 'browser');
  }

  /** A Markdown file or image of a task's worktree, for its preview. */
  private taskFile(taskId: string, file: string): void {
    let data: string | undefined;
    try {
      // A known task: its id can't point to another folder. Real paths: neither can `..` or a link.
      if (this.repo.task(taskId)) {
        const root = realpathSync(join(this.cfg.repoPath, '.hub', 'worktrees', taskId));
        const path = realpathSync(join(root, file));
        const info = statSync(path);
        if (path.startsWith(root + sep) && previewKind(path) && info.isFile() && info.size <= 8 * 1024 * 1024) data = readFileSync(path).toString('base64');
      }
    } catch {
      /* gone: the answer has no data */
    }
    this.emit({ t: 'task.file', taskId, file, ...(data !== undefined ? { data } : {}) });
  }

  /** A screenshot of a run, for the report card. */
  private browserShot(runId: string, file: string): void {
    let data: string | undefined;
    // Only what the report lists can be read, so the name can't point anywhere else.
    if (this.repo.browserReport(runId)?.checks.some((c) => c.screenshot === file)) {
      const path = join(this.browserDir(runId), basename(file));
      if (existsSync(path) && statSync(path).size <= 8 * 1024 * 1024) data = readFileSync(path).toString('base64');
    }
    this.emit({ t: 'browser.shot', runId, file, ...(data ? { data } : {}) });
  }

  /**
   * `## Reglas activas` for a run (Plan 5, Fase 16): autoApply rules for the role plus the task's,
   * the flow's, the step's and the step prompt's rules, resolved repo > profile > global.
   */
  private activeRulesBlock(row: Record<string, any>, step: StepContext | undefined, role: Run['role'] | undefined): string {
    const lib = this.promptLibrary;
    if (!lib) return '';
    const ctx = this.libraryContext();
    const explicit = [...parseRuleSlugs(row.rule_slugs), ...(step?.ruleSlugs ?? [])];
    if (step?.promptSlug) explicit.push(...(lib.resolvePrompt(step.promptSlug, ctx)?.ruleSlugs ?? []));
    const res = lib.resolveEffectiveRules({ ...ctx, role: step?.role ?? role, explicitSlugs: explicit });
    if (res.missingSlugs.length) {
      this.emit(noticeEvent('warn', msg('rules.missing', { slugs: res.missingSlugs.join(', ') })));
    }
    if (res.truncated) {
      this.emit(noticeEvent('warn', msg('rules.truncated', { max: MAX_RULES_BLOCK_CHARS, count: res.rules.length })));
    }
    return res.formattedBlock;
  }

  /** Pauses a run's shell tool call until the user chooses once / always / deny (Plan 4, Fase 11.1). */
  private requestCommandApproval(
    runId: string,
    taskId: string,
    taskTitle: string,
    req: CommandApprovalRequest,
    liveAllowed: string[],
  ): Promise<CommandApprovalDecision> {
    const id = newId('perm');
    const timeoutMs = this.cfg.permissionTimeoutMs ?? 5 * 60_000;
    const request: PermissionRequest = {
      id,
      runId,
      taskId,
      taskTitle,
      command: req.command,
      reason: req.reason,
      ...(req.reasonMsg ? { reasonMsg: req.reasonMsg } : {}),
      suggestedPrefix: req.suggestedPrefix,
      canAlwaysAllow: req.canAlwaysAllow,
      expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
    };
    return new Promise<CommandApprovalDecision>((resolve) => {
      const timer = setTimeout(() => {
        this.respondPermission(id, 'deny');
      }, timeoutMs);
      timer.unref?.();
      this.pendingPermissions.set(id, { request, resolve, timer, liveAllowed });
      this.emit({ t: 'permission.requested', request });
    });
  }

  private respondPermission(requestId: string, decision: CommandApprovalDecision): void {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending) return;
    this.pendingPermissions.delete(requestId);
    clearTimeout(pending.timer);

    if (decision === 'always' && pending.request.canAlwaysAllow && pending.request.suggestedPrefix) {
      const prefix = pending.request.suggestedPrefix;
      const cur = this.routing.settings().allowedCommands ?? [];
      if (!cur.includes(prefix)) {
        this.routing.updateSettings({ allowedCommands: [...cur, prefix] });
        this.emitSettings();
      }
      if (!pending.liveAllowed.includes(prefix)) {
        pending.liveAllowed.push(prefix);
      }
    }
    this.emit({ t: 'permission.resolved', requestId, decision });
    pending.resolve(decision);
  }

  private denyPermissionsForRun(runId: string): void {
    for (const [id, p] of this.pendingPermissions) {
      if (p.request.runId === runId) this.respondPermission(id, 'deny');
    }
  }

  private async handleTicketImport(input: string): Promise<void> {
    try {
      const ticket = await importTicket(input, {
        repoPath: this.cfg.repoPath,
        branches: this.cachedBranches.branches,
        integrations: this.routing.settings().integrations,
        ghBin: this.cfg.ghBin,
        fetchFn: this.cfg.fetchFn,
        locale: this.locale(),
      });
      this.emit({ t: 'ticket.imported', input, ticket });
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({ t: 'ticket.imported', input, error: m.message, errorMsg: m });
    }
  }

  async cancelRun(runId: string): Promise<void> {
    this.denyPermissionsForRun(runId);
    const entry = this.active.get(runId);
    if (!entry) return;
    await entry.adapter.cancel(runId);
    await entry.finished;
  }

  /**
   * "Pasar la posta" (SPEC §6.3): stop the current agent if needed, take the
   * handoff it wrote through MCP (or synthesize one from the run), and relaunch
   * on the target model in the same worktree. Undefined when it is a browser step:
   * the new agent waits until the person logs in and confirms (Fase 27).
   */
  async passBaton(taskId: string, toModel: string, note?: string): Promise<Run | undefined> {
    const running = this.runningFor(taskId);
    if (running) await this.cancelRun(running.run.id);
    try {
      const handoff = await this.handoffFor(taskId);
      const target = this.modelRef(toModel);
      this.store.setHandoffTarget(handoff.id, target.model);
      this.emit({ t: 'handoff.written', taskId, handoffId: handoff.id });
      const prompt = note
        ? buildHandoffPrompt(handoff, await this.store.getProjectContext(this.repo.taskRow(taskId)?.title), note)
        : undefined;
      if (await this.workflows.holdForLogin(taskId, { model: target.model, note })) return undefined;
      return await this.startRun(taskId, { model: target.model, handoff, prompt });
    } catch (err) {
      // The previous run was stopped: don't leave the task looking busy.
      if (!this.runningFor(taskId)) {
        this.repo.updateTask(taskId, { status: 'todo' });
        this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
      }
      throw err;
    }
  }

  /**
   * Tree of the task's worktree as it is now (Fase 26). Before the first run there is no worktree yet:
   * the tree of the commit it will start from, so the first step's checkpoint still shows its files.
   */
  private async snapshotWorktree(taskId: string): Promise<string | undefined> {
    if (!this.useWorktrees) return undefined;
    const p = taskWorktreePath(this.cfg.repoPath, taskId);
    try {
      if (existsSync(p)) return await snapshotTree(p);
      const base = this.repo.taskRow(taskId)?.base_branch;
      const ref = (base ? await resolveStartRef(this.cfg.repoPath, base) : undefined) ?? 'HEAD';
      return (await git(this.cfg.repoPath, ['rev-parse', `${ref}^{tree}`])).trim();
    } catch {
      return undefined;
    }
  }

  /** The handoff the last agent wrote through MCP, or one synthesized from its run. */
  private async handoffFor(taskId: string): Promise<Handoff> {
    const last = this.repo.lastRun(taskId);
    const written = this.store.getHandoff(taskId);
    const fresh = written && last && written.at >= last.startedAt ? written : undefined;
    return fresh ?? (await this.synthesizeHandoff(taskId, last));
  }

  /** "Detener" from the UI: inside a flow it pauses the flow; otherwise the task goes back to "Por hacer". */
  private async userStop(runId: string): Promise<void> {
    const entry = this.active.get(runId);
    if (!entry) return;
    const taskId = entry.run.taskId;
    if (entry.run.arenaId) return this.cancelRun(runId);
    if (this.workflows.stepContext(taskId)) return this.workflows.pause(taskId, msg('flow.stoppedByUser'));
    await this.cancelRun(runId);
    if (!this.runningFor(taskId)) {
      this.repo.updateTask(taskId, { status: 'todo' });
      this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    }
  }

  /** Handoff built from what the hub already knows, when the agent didn't write one. */
  private async synthesizeHandoff(taskId: string, last?: Run): Promise<Handoff> {
    const row = this.repo.taskRow(taskId)!;
    const output = last ? this.repo.output(last.id).join('') : '';
    const tail = output.trim().split('\n').slice(-12).join('\n');
    return this.store.writeHandoff(
      {
        taskId,
        goal: [row.title, row.description].filter(Boolean).join(' — '),
        done: last ? [last.summary || AGENT.handoffFallback(tail || undefined)] : [],
        pending: [AGENT.handoffPending(row.title)],
        files: this.store.listFilesTouched(taskId),
        decisions: this.store.recentDecisions(20).filter((d) => d.taskId === taskId).map((d) => d.title),
      },
      last?.model.model,
    );
  }

  // ── Run event pump ─────────────────────────────────────────────────────────

  private async consume(entry: ActiveRun, input: Parameters<ProviderAdapter['run']>[0]): Promise<void> {
    const { run } = entry;
    let ok = false;
    let summary: string | undefined;
    let error: string | undefined;
    let cancelled = false;
    let quotaExhausted = false;
    let localUnreachable = false;

    const out = (chunk: string) => {
      this.repo.appendOutput(run.id, chunk);
      this.emit({ t: 'run.output', runId: run.id, chunk });
    };

    try {
      for await (const ev of entry.adapter.run(input)) {
        this.onAdapterEvent(entry, ev, out, input.cwd);
        if (ev.type === 'done') {
          ok = ev.ok;
          summary = ev.summary;
        } else if (ev.type === 'error') {
          error = ev.message;
          cancelled = ev.message === RUN_CANCELLED;
          quotaExhausted ||= !!ev.quotaExhausted;
          localUnreachable ||= !!ev.unreachable;
        }
      }
    } catch (err) {
      localUnreachable ||= err instanceof HubError && err.msg.code === 'local.unreachable';
      error = err instanceof Error ? err.message : String(err);
      out(`\n\x1b[31m✖ ${error}\x1b[0m\n`);
    }

    const verdict = ok && !cancelled && this.workflows.isBrowserRun(run.id) ? browserVerdict(this.repo.browserReport(run.id)) : undefined;
    // Nothing could be checked: neither a success nor a failure, the person has to log in again (Fase 27).
    const browserBlocked = verdict?.kind === 'blocked' ? { reason: verdict.reason, reasonMsg: verdict.reasonMsg } : undefined;
    const stepResult = this.repo.runStepResult(run.id);
    let reportedFailure = ok && !browserBlocked && (verdict?.kind === 'fail' || (!!stepResult && !stepResult.ok));
    if (reportedFailure) {
      ok = false;
      error = (verdict?.kind === 'fail' ? verdict.reason : stepResult?.reason) || AGENT.stepFailedFallback;
    }

    const testCmd = this.routing.settings().testCommand?.trim();
    let testsFailed = false;
    if (ok && !browserBlocked && !cancelled && !run.arenaId && testCmd) {
      const changed = !!entry.lastFile || (await this.hasWorktreeDiff(input.cwd));
      if (this.workflows.shouldRunTests(run.id, changed)) {
        out(`\n${RUN_LINES.runningTests(testCmd)}\n`);
        const tr = await runProjectTests(testCmd, input.cwd);
        this.repo.insertTestRun({ runId: run.id, ...tr });
        if (!tr.ok) {
          ok = false;
          reportedFailure = true;
          testsFailed = true;
          error = AGENT.projectTestsFailed;
          out(`\n\x1b[31m${RUN_LINES.testsFailed((tr.durationMs / 1000).toFixed(1))}\x1b[0m\n${tr.tail ? `${tr.tail}\n` : ''}`);
          this.emit({ ...noticeEvent('warn', msg('tests.failed', { seconds: Math.round(tr.durationMs / 100) / 10 })), taskId: run.taskId, runId: run.id });
        } else {
          out(`\n\x1b[32m${RUN_LINES.testsPassed((tr.durationMs / 1000).toFixed(1))}\x1b[0m\n`);
        }
      }
    }

    const status = ok ? 'done' : cancelled ? 'cancelled' : 'failed';
    this.repo.finishRun(run.id, status, summary, error);
    if (entry.metrics) {
      try {
        writeRunMetrics(this.cfg.db, { id: run.id, taskId: run.taskId, module: entry.metricsModule, status }, entry.metrics);
      } catch (err) {
        console.warn(`[run-metrics] ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    this.active.delete(run.id);
    const conflict = this.conflictRuns.get(run.id);
    let autoFailure = false;
    if (conflict) {
      this.conflictRuns.delete(run.id);
      if (ok && !cancelled) {
        const leftover = await remainingConflicts(this.cfg.repoPath, conflict.taskId, conflict.files);
        if (leftover.length === 0 && !conflict.autoMerge) {
          // Fase 22: the approval stop is review; only the person merges.
          await finalizeConflictWorktree(this.cfg.repoPath, conflict.taskId, conflict.target);
          this.repo.updateTask(conflict.taskId, { status: 'review' });
          this.emit(noticeEvent('info', msg('merge.resolvedReview', { title: this.repo.taskRow(conflict.taskId)?.title ?? conflict.taskId })));
        } else if (leftover.length === 0) {
          await finalizeConflictWorktree(this.cfg.repoPath, conflict.taskId, conflict.target);
          await this.merge(conflict.taskId).catch((err: unknown) => {
            this.repo.updateTask(conflict.taskId, { status: 'review' });
            this.emit(errorEvent(err));
          });
        } else {
          this.repo.updateTask(conflict.taskId, { status: 'review' });
          const d = await this.diff(conflict.taskId);
          this.emit({ t: 'task.diff', diff: { ...d, conflicts: leftover } });
          this.emit(noticeEvent('warn', msg('merge.conflictsLeft', { files: leftover.join(', ') })));
        }
      } else if (!cancelled) {
        this.repo.updateTask(conflict.taskId, { status: 'review' });
      }
    } else if (run.arenaId) {
      // The Arena decides the task's status once every contender is done.
      await this.arenas.onRunFinished(this.repo.run(run.id)!).catch((err: unknown) => this.emit(errorEvent(err)));
    } else {
      const continues = this.workflows.onRunFinished(run, { ok, cancelled, quotaExhausted, error, reportedFailure, browserBlocked });
      if (!cancelled) this.repo.updateTask(run.taskId, { status: continues ? 'running' : ok ? 'review' : 'todo' });
      // Fase 22: a failure the person would have to look at. Not a step a flow retries or a paused flow, and not a quota
      // or local-server outage (those propose a switch instead).
      autoFailure = !ok && !cancelled && !continues && !quotaExhausted && !localUnreachable && !this.repo.openWorkflowFor(run.taskId);
      if (!browserBlocked) {
        if (run.handoffFrom) this.repo.markHandoffOk(run.handoffFrom, ok);
        if (ok) this.rewardRun(run, entry.module);
      }
    }

    const finished = this.repo.run(run.id)!;
    if (entry.commands?.size) this.emitCommands(run.id);
    this.emit({ t: 'run.updated', run: finished });
    const budget = this.repo.runRow(run.id)?.budget_tokens as number | null;
    this.emit({ t: 'run.finished', runId: run.id, ok, underBudget: !budget || finished.tokens <= budget });
    this.emit({ t: 'task.updated', task: this.repo.task(run.taskId)! });
    this.emitCity();
    if (localUnreachable && !cancelled && !run.arenaId) {
      this.proposeSwitch(run.taskId, run.model, msg('local.unreachable', { url: this.routing.settings().local?.baseUrl ?? '' }));
    } else if (quotaExhausted && !run.arenaId) this.proposeSwitch(run.taskId, run.model, msg('quota.switch.exhausted', { model: run.model.label }));
    // The automatic mode sees it once the run is settled. A test failure is the `tests.failed` notice's error, not the run's.
    if (autoFailure) this.track(testsFailed ? this.automation.onTestsFailed(run.taskId) : this.automation.onRunFailed(run.taskId));
  }

  private emitCommands(runId: string, commands?: Map<string, RunningCommand>): void {
    this.emit({ t: 'run.commands', runId, commands: [...(commands?.values() ?? [])] });
  }

  private onAdapterEvent(entry: ActiveRun, ev: AdapterEvent, out: (chunk: string) => void, cwd?: string): void {
    const { run } = entry;
    switch (ev.type) {
      case 'session':
        this.repo.setRunSession(run.id, ev.sessionId);
        out(`\x1b[2m${RUN_LINES.session(ev.model, ev.sessionId.slice(0, 8))}\x1b[0m\n`);
        break;
      case 'text':
        out(ev.chunk.endsWith('\n') ? ev.chunk : ev.chunk + '\n');
        break;
      case 'tool':
        entry.metrics?.onTool(ev.name, ev.input);
        out(toolLine(ev.name, ev.input, cwd));
        {
          const command = ev.id && shellCommand(ev.name, ev.input);
          if (command) {
            (entry.commands ??= new Map()).set(ev.id!, { command, startedAt: new Date().toISOString() });
            this.emitCommands(run.id, entry.commands);
          }
        }
        break;
      case 'tool_end':
        if (entry.commands?.delete(ev.id)) this.emitCommands(run.id, entry.commands);
        break;
      case 'file_changed': {
        entry.metrics?.onEdit();
        this.store.addFileTouched(run.taskId, ev.path, run.id);
        const module = this.city.moduleFor(ev.path);
        entry.lastFile = ev.path;
        if (module) {
          entry.module = module;
          this.repo.updateTask(run.taskId, { module });
          this.emit({ t: 'task.updated', task: this.repo.task(run.taskId)! });
        }
        this.emit({ t: 'run.file_changed', runId: run.id, path: ev.path, module: module ?? '' });
        this.emitCity();
        break;
      }
      case 'usage':
        this.repo.insertUsage({ runId: run.id, taskId: run.taskId, model: run.model, ...ev });
        this.emit({ t: 'run.usage', runId: run.id, usage: ev });
        this.emit({ t: 'run.updated', run: this.repo.run(run.id)! });
        this.emit({ t: 'task.updated', task: this.repo.task(run.taskId)! });
        this.workflows.onUsage(run);
        this.checkRunBudget(run);
        break;
      case 'quota_hint':
        this.recordQuota(run.model.provider, ev, run.model.model);
        break;
      case 'error':
        out(`\n\x1b[31m✖ ${ev.message}\x1b[0m\n`);
        break;
      case 'done':
        out(`\x1b[2m${RUN_LINES.done(ev.ok)}\x1b[0m\n`);
        break;
    }
  }

  /** Run outside a flow with a token cap (Ajustes): alert at 80 %, stop at 100 % (SPEC §8.5). */
  private checkRunBudget(run: Run): void {
    const row = this.repo.runRow(run.id);
    const limit = row?.budget_tokens as number | null;
    if (!limit || row?.workflow_run_id) return;
    const used = this.repo.runTokens(run.id);
    const level = budgetLevel(used, limit);
    const key = `${run.id}:${level}`;
    if (level === 'ok' || this.runAlerts.has(key)) return;
    this.runAlerts.add(key);
    const k = (n: number) => `${Math.round(n / 1000)}k`;
    if (level === 'warn') {
      this.emit(noticeEvent('warn', msg('run.budgetWarning', { model: run.model.label, pct: Math.round((used / limit) * 100), used: k(used), limit: k(limit) })));
      return;
    }
    this.emit(noticeEvent('warn', msg('run.budgetStopped', { limit: k(limit) })));
    this.track(this.userStop(run.id));
  }

  // ── Quotas and provider switch (SPEC §7.4) ─────────────────────────────────

  private recordQuota(
    provider: Provider,
    ev: Extract<AdapterEvent, { type: 'quota_hint' }>,
    model = '*',
    source: QuotaWindow['source'] = 'cli',
  ): void {
    const window: QuotaWindow = {
      provider,
      model: ev.scope === 'account' ? '*' : model,
      window: ev.window,
      usedPct: ev.usedPct,
      resetsAt: ev.resetsAt ?? '',
      source,
    };
    this.repo.upsertQuota(window);
    if (window.model === '*') this.repo.insertQuotaSample(provider, ev.window, ev.usedPct);
    if (ev.overage) this.warnOverage(provider, ev.resetsAt);
    this.emit({ t: 'quota.updated', window });
    this.emit({ t: 'forecast.updated', forecasts: this.routing.forecasts() });
    this.emitRoutePreview();
    if (ev.window === '5h' && ev.usedPct >= this.routing.settings().switchAtPct) {
      for (const a of this.active.values()) {
        if (a.run.model.provider !== provider || this.declined.has(a.run.id)) continue;
        this.proposeSwitch(a.run.taskId, a.run.model, msg('quota.switch.sessionAt', { model: a.run.model.label, pct: Math.round(ev.usedPct) }), a.run.id);
      }
    }
  }

  private readonly overageWarned = new Set<string>();

  /** Extra usage is billed apart from the subscription: say so once per window. */
  private warnOverage(provider: Provider, resetsAt?: string): void {
    const key = `${provider}:${resetsAt ?? ''}`;
    if (this.overageWarned.has(key)) return;
    this.overageWarned.add(key);
    const name = provider === 'claude' ? 'Claude' : provider === 'gemini' ? 'Gemini' : provider;
    // 24 h clock: valid in both languages.
    const time = resetsAt ? new Date(resetsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '';
    this.emit(
      errorEvent(new HubError(resetsAt ? msg('quota.overageUntil', { provider: name, time }) : msg('quota.overage', { provider: name }))),
    );
  }

  /** Dev: pretend a provider's 5 h window is at pct (SPEC §15 Fase 2 acceptance). */
  private simulateQuota(provider: Provider, pct: number): void {
    const current = this.repo.quotas().find((q) => q.provider === provider && q.model === '*' && q.window === '5h');
    const resetsAt = current?.resetsAt || new Date(Date.now() + 2 * 3_600_000).toISOString();
    this.recordQuota(provider, { type: 'quota_hint', window: '5h', usedPct: pct, resetsAt, scope: 'account' }, '*', 'estimated');
  }

  /** Emits switch.proposed and switches on its own after the countdown, unless disabled. */
  proposeSwitch(taskId: string, from: ModelRef, reason: Msg | string, runId?: string): void {
    // A plain string is legacy/raw text (kept for callers outside the core).
    const reasonMsg = typeof reason === 'string' ? msg('error.raw', { detail: reason }) : reason;
    if (this.proposals.has(taskId)) return;
    const row = this.repo.taskRow(taskId);
    if (!row) return;
    // Inside a flow the step's fallback comes first; then the router.
    const r = this.routing.route(row.level ?? 3, { estimatedTokens: row.estimated_tokens ?? undefined, exclude: [from.provider], after: from.model });
    const to = this.workflows.switchTarget(taskId, from) ?? r.chosen;
    if (!to) {
      this.emit(errorEvent(new HubError(msg('quota.noProvider', nestMsg('reason', reasonMsg)))));
      this.workflows.onStuck(taskId, reasonMsg);
      return;
    }
    const warn = this.routing.settings().warnBeforeSwitch && this.workflows.confirmSwitch(taskId) !== false;
    if (!warn) {
      this.proposals.set(taskId, { from, to, runId });
      this.track(this.confirmSwitch(taskId));
      return;
    }
    const ms = this.cfg.switchCountdownMs ?? 6_000;
    const timer = setTimeout(() => this.track(this.confirmSwitch(taskId)), ms);
    this.proposals.set(taskId, { from, to, runId, timer });
    this.emit({ t: 'switch.proposed', taskId, from, to, reason: reasonMsg.message, reasonMsg, autoAt: new Date(Date.now() + ms).toISOString() });
  }

  async confirmSwitch(taskId: string): Promise<void> {
    const p = this.proposals.get(taskId);
    if (!p) return;
    clearTimeout(p.timer);
    this.proposals.delete(taskId);
    this.emit({ t: 'switch.confirmed', taskId });
    await this.passBaton(taskId, p.to.model, AGENT.autoSwitchNote(p.from.label));
    this.repo.updateTask(taskId, { manual: false });
    this.lastSwitch.set(taskId, { from: p.from, to: p.to });
  }

  cancelSwitch(taskId: string): void {
    const p = this.proposals.get(taskId);
    if (!p) return;
    clearTimeout(p.timer);
    this.proposals.delete(taskId);
    if (p.runId) this.declined.add(p.runId);
    this.emit({ t: 'switch.cancelled', taskId });
  }

  async undoSwitch(taskId: string): Promise<void> {
    const s = this.lastSwitch.get(taskId);
    if (!s) return;
    this.lastSwitch.delete(taskId);
    await this.passBaton(taskId, s.from.model, AGENT.undoSwitchNote);
    // The user chose to stay: don't propose again for this run.
    const running = this.runningFor(taskId);
    if (running) this.declined.add(running.run.id);
    this.emit({ t: 'switch.undone', taskId });
  }

  private async refreshBranches(): Promise<void> {
    if (await isGitRepo(this.cfg.repoPath)) {
      this.cachedBranches = await listBranches(this.cfg.repoPath);
    } else {
      this.cachedBranches = { branches: [] };
    }
    this.emit({ t: 'git.branches', current: this.cachedBranches.current, branches: this.cachedBranches.branches });
  }

  private async refreshCliTools(): Promise<void> {
    const counts = new Map<string, number>();
    for (const m of this.catalog.values()) {
      counts.set(m.provider, (counts.get(m.provider) ?? 0) + 1);
    }
    this.cachedCliTools = await probeCliTools(this.cfg.adapters, this.installed, counts, this.cfg.ghBin ?? 'gh');
    this.emit({ t: 'cli.status', tools: this.cachedCliTools });
  }

  // ── Diff, merge and discard (SPEC §12.1, Fase 3) ──────────────────────────

  private async diff(taskId: string) {
    if (!this.useWorktrees) return { taskId, available: false, ...diffReason(msg('diff.notGit')), files: [] };
    const row = this.repo.taskRow(taskId);
    return taskDiff(this.cfg.repoPath, taskId, undefined, row?.base_branch ?? undefined);
  }

  private async merge(taskId: string): Promise<void> {
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    this.refusePublishing(taskId);
    if (this.runningFor(taskId)) throw new HubError(msg('merge.waitRun'));
    if (this.arenas.openFor(taskId)) throw new HubError(msg('merge.arenaOpen'));
    if (this.repo.openWorkflowFor(taskId)?.status === 'running') throw new HubError(msg('merge.flowRunning'));
    this.shells.close(taskId);
    let merged: { target: string; files: number };
    try {
      merged = await mergeTask(this.cfg.repoPath, taskId, row.title, row.base_branch ?? undefined);
    } catch (err) {
      if (err instanceof MergeConflictError) {
        const d = await this.diff(taskId);
        this.emit({ t: 'task.diff', diff: { ...d, conflicts: err.files } });
        this.track(this.automation.onTaskConflict(taskId));
      }
      throw err;
    }
    const { target, files } = merged;
    this.workflows.onMerged(taskId);
    this.repo.deletePublishDraft(taskId);
    this.repo.updateTask(taskId, { status: 'done' });
    this.onTaskDone(taskId);
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    this.emit({ t: 'task.diff', diff: { taskId, available: false, ...diffReason(msg('diff.mergedInto', { target })), files: [] } });
    this.emit(noticeEvent('info', msg('task.merged', { title: row.title, target, files })));
    await this.refreshCity();
    this.emitCity();
  }

  /**
   * Reverse-merges target into the task worktree and launches an implementer agent to resolve conflicts (Fase 7.4).
   * `autoMerge: false` (Fase 22) stops in review instead of merging, also when nothing conflicts.
   */
  private async resolveConflicts(
    taskId: string,
    modelId?: string,
    opts: { autoMerge?: boolean } = {},
  ): Promise<{ target: string; conflicts: string[]; runId?: string }> {
    const autoMerge = opts.autoMerge !== false;
    if (!this.useWorktrees) throw new HubError(msg('task.noWorktrees'));
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    this.refusePublishing(taskId);
    if (this.runningFor(taskId)) throw new HubError(msg('flow.taskBusy'));
    if (this.repo.openWorkflowFor(taskId)?.status === 'running') throw new HubError(msg('task.flowRunning'));

    const { target, conflicts } = await prepareConflictWorktree(this.cfg.repoPath, taskId, row.base_branch ?? undefined);
    if (conflicts.length === 0) {
      if (autoMerge) {
        await this.merge(taskId);
      } else {
        this.repo.updateTask(taskId, { status: 'review' });
        this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
      }
      return { target, conflicts };
    }
    const handoff = await this.handoffFor(taskId).catch(() => undefined);
    const intro = AGENT.mergeConflictTask({ target, title: row.title, files: conflicts });
    const prompt = handoff
      ? buildHandoffPrompt(handoff, await this.store.getProjectContext(row.title), intro)
      : intro;
    const chosenModel = modelId || row.assigned_model || this.defaultModel().model;
    const run = await this.startRun(taskId, { model: chosenModel, prompt, handoff, role: 'implementer' });
    this.conflictRuns.set(run.id, { taskId, target, files: conflicts, autoMerge });
    this.emit(noticeEvent('info', msg('merge.resolving', { files: conflicts.join(', '), model: run.model.label })));
    return { target, conflicts, runId: run.id };
  }

  private async discard(taskId: string): Promise<void> {
    const row = this.repo.taskRow(taskId);
    if (!row) throw new HubError(msg('flow.taskNotFound', { taskId }));
    this.refusePublishing(taskId);
    if (this.runningFor(taskId)) throw new HubError(msg('task.stopBeforeDiscard'));
    if (this.repo.openWorkflowFor(taskId)) await this.workflows.cancel(taskId);
    this.shells.close(taskId);
    if (this.useWorktrees) await removeTaskWorktree(this.cfg.repoPath, taskId);
    this.repo.deletePublishDraft(taskId);
    this.repo.updateTask(taskId, { status: 'todo' });
    this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    this.emit({ t: 'task.diff', diff: { taskId, available: false, ...diffReason(msg('diff.discarded')), files: [] } });
  }

  // ── Helpers ────────────────────────────────────────────────────────────────

  private writeMcpConfig(runId: string, taskId: string, model: string, workflowRunId?: string, prReview = false, browserEndpoint?: string, publish = false): string {
    const dir = join(this.cfg.repoPath, '.hub', 'runs', runId);
    mkdirSync(dir, { recursive: true });
    const args = [this.cfg.contextHubEntry, '--db', this.cfg.dbPath, '--repo', this.cfg.repoPath];
    if (this.cfg.modelsDir) args.push('--models', this.cfg.modelsDir);
    const env: Record<string, string> = { HUB_TASK_ID: taskId, HUB_MODEL: model };
    if (workflowRunId) {
      env.HUB_RUN_ID = runId;
      env.HUB_WORKFLOW_RUN_ID = workflowRunId;
    }
    if (prReview) env.HUB_PR_REVIEW = '1';
    if (publish) env.HUB_PUBLISH = '1';
    const servers: Record<string, object> = { 'context-hub': { command: process.execPath, args, env } };
    if (browserEndpoint) {
      const shots = this.browserDir(runId);
      env.HUB_BROWSER_DIR = shots;
      servers.browser = browserMcpServer(browserEndpoint, shots);
    }
    const file = join(dir, 'mcp.json');
    writeFileSync(
      file,
      JSON.stringify({ mcpServers: servers }, null, 2),
    );
    return file;
  }

  private async hasWorktreeDiff(cwd: string): Promise<boolean> {
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const { stdout } = await promisify(execFile)('git', ['status', '--porcelain'], { cwd });
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  private runningFor(taskId: string): ActiveRun | undefined {
    return [...this.active.values()].find((a) => a.run.taskId === taskId);
  }

  private adapterFor(provider: Provider): ProviderAdapter {
    const a = this.cfg.adapters.find((x) => x.provider === provider);
    if (!a) throw new HubError(msg('adapter.missing', { provider }));
    return a;
  }

  /** Removes selected Hub IA worktrees under `.hub/worktrees` (Fase 7.1); never touches running tasks or outside paths. */
  async removeWorktrees(keys: string[]): Promise<void> {
    if (!this.useWorktrees || !keys.length) return;
    const all = await this.worktrees();
    const byKey = new Map(all.map((w) => [w.key, w]));
    const targets: WorktreeView[] = [];
    for (const key of [...new Set(keys)]) {
      const w = byKey.get(key);
      if (!w) throw new HubError(msg('worktrees.notFound', { key }));
      if (w.taskId && (this.runningFor(w.taskId) || w.taskStatus === 'running')) {
        throw new HubError(msg('worktrees.taskRunning', { task: w.taskTitle ?? w.key }));
      }
      if (w.kind === 'arena' && w.taskId && this.arenas.openFor(w.taskId)) {
        throw new HubError(msg('worktrees.arenaOpen'));
      }
      targets.push(w);
    }
    let freedKb = 0;
    for (const w of targets) {
      await removeTaskWorktree(this.cfg.repoPath, w.key);
      freedKb += w.sizeKb ?? 0;
    }
    this.emit({ t: 'worktrees.listed', worktrees: await this.worktrees() });
    const size = freedKb >= 1024 ? `${Math.round(freedKb / 1024)} MB` : `${freedKb} KB`;
    this.emit(
      noticeEvent(
        'info',
        freedKb > 0 ? msg('worktrees.removedFreed', { count: targets.length, size }) : msg('worktrees.removed', { count: targets.length }),
      ),
    );
  }

  /** Hub IA's worktrees and the task each one belongs to (ADR-0016). */
  async worktrees(): Promise<WorktreeView[]> {
    if (!this.useWorktrees) return [];
    const arenaTask = (key: string) => /^(.+)--\d+$/.exec(key)?.[1];
    const facts = await listHubWorktrees(this.cfg.repoPath, (key) => this.repo.task(arenaTask(key) ?? key)?.baseBranch);
    return facts
      .map((f) => {
        const arena = arenaTask(f.key);
        const taskId = arena ?? f.key;
        const task = this.repo.task(taskId);
        const last = task ? this.repo.lastRun(taskId) : undefined;
        return {
          ...f,
          kind: !task ? ('orphan' as const) : arena ? ('arena' as const) : ('task' as const),
          ...(task ? { taskId, taskTitle: task.title, taskStatus: task.status } : {}),
          ...(last ? { model: last.model, lastRunAt: last.startedAt } : {}),
        };
      })
      .sort((a, b) => (b.lastRunAt ?? b.modifiedAt).localeCompare(a.lastRunAt ?? a.modifiedAt));
  }

  /** Claude and Gemini models, plus the OpenCode ones chosen in Ajustes (it can reach dozens). */
  private offeredModels(): ModelRef[] {
    const chosen = new Set(this.routing.settings().opencodeModels ?? []);
    return [...this.catalog.values()].filter((m) => m.provider !== 'opencode' || chosen.has(m.model));
  }

  modelRef(id: string): ModelRef {
    return (
      this.catalog.get(id) ?? {
        provider: id.startsWith('local/') ? 'local' : id.startsWith('gemini') ? 'gemini' : id.startsWith('claude') ? 'claude' : 'opencode',
        model: id,
        label: id,
      }
    );
  }

  /** Gemini 4 Neon is the app default (SPEC §7.2); Sonnet 5.5 is the agreed fallback. */
  private defaultModel(): ModelRef {
    const configured = this.repo.setting('default_model');
    for (const id of [configured, 'gemini-4-neon', 'claude-sonnet-5-5']) {
      if (id && this.catalog.has(id)) return this.catalog.get(id)!;
    }
    return [...this.catalog.values()][0] ?? this.modelRef('claude-sonnet-5-5');
  }

  async refreshCity(): Promise<void> {
    await this.city.refresh();
    if (this.cityScope.length) {
      this.currentCityView = await this.city.viewFor(this.cityScope);
      this.cityScope = this.currentCityView.scope;
    } else {
      this.currentCityView = undefined;
    }
  }

  /** Enters a building's sub-city (`scope = []` returns to the root city). */
  private async enterCityScope(scope: string[]): Promise<void> {
    if (!scope.length) {
      this.cityScope = [];
      this.currentCityView = undefined;
      this.emitCity();
      return;
    }
    const view = await this.city.viewFor(scope);
    this.cityScope = view.scope;
    this.currentCityView = view.scope.length ? view : undefined;
    this.emitCity();
  }

  /** Resets custom/AI children for `scope` in `.hub/city.json` and returns to automatic folder detection. */
  private async resetCityScope(scope: string[]): Promise<void> {
    if (!scope.length) return;
    if (!(await isGitRepo(this.cfg.repoPath))) throw new HubError(msg('repo.notGit'));
    const files = this.city.lastFiles.length ? this.city.lastFiles : await listRepoFiles(this.cfg.repoPath);
    saveSubCityConfig(this.cfg.repoPath, this.city.modules, scope, files, undefined);
    await this.city.refresh();
    await this.city.relayout(scope);
    await this.enterCityScope(scope);
    this.emit(noticeEvent('info', msg('city.interiorReset', { module: scope.at(-1)! })));
  }

  /** Uses a cheap model on the folder tree (no source code) to build `.hub/city.json` (root or inside `scope`). */
  private async organizeCity(scope?: string[]): Promise<void> {
    if (!(await isGitRepo(this.cfg.repoPath))) throw new HubError(msg('repo.notGit'));
    const files = await listRepoFiles(this.cfg.repoPath);
    const targetScope = scope?.length ? scope : [];
    const candidates = [
      'gemini-4-hydrogen',
      'claude-haiku-5-5',
      ...(this.routing.settings().opencodeModels ?? []),
    ];

    if (targetScope.length) {
      const resolved = resolveScopeNode(this.city.modules, targetScope, files);
      const node = resolved.current;
      if (!node) throw new HubError(msg('city.buildingNotFound', { scope: targetScope.join(' / ') }));
      const scopedFiles = files.filter((f) => fileMatchesPaths(f, node.paths));
      const summary = summarizeSubtree(node.name, node.paths, scopedFiles);
      const answer = await this.routing.structured(
        organizeSubCityPrompt(node.name, summary, this.locale()),
        CITY_ORGANIZE_SCHEMA,
        (out) => parseOrganizedCity(out, scopedFiles),
        candidates,
      );
      if (!answer) {
        throw new HubError(msg('city.organizeInteriorFailed', { module: node.name }));
      }
      const { value, usage, model } = answer;
      if (usage) this.repo.insertUsage({ runId: '', taskId: '', model, ...usage });
      saveSubCityConfig(this.cfg.repoPath, this.city.modules, resolved.scope, files, value, model.label);
      await this.city.refresh();
      await this.city.relayout(resolved.scope);
      await this.enterCityScope(resolved.scope);
      this.emit(noticeEvent('info', msg('city.interiorOrganized', { module: node.name, model: model.label, count: value.length })));
      return;
    }

    const summary = summarizeRepoTree(this.cfg.repoPath, files);
    const answer = await this.routing.structured(
      organizeCityPrompt(summary, this.locale()),
      CITY_ORGANIZE_SCHEMA,
      (out) => parseOrganizedCity(out, files),
      candidates,
    );
    if (!answer) {
      throw new HubError(msg('city.organizeFailed'));
    }
    const { value, usage, model } = answer;
    if (usage) this.repo.insertUsage({ runId: '', taskId: '', model, ...usage });
    saveCityConfig(this.cfg.repoPath, value, model.label);
    this.cityScope = [];
    this.currentCityView = undefined;
    await this.city.relayout();
    this.emitCity();
    this.emit(noticeEvent('info', msg('city.organized', { model: model.label, count: this.city.buildings.length })));
  }

  // ── Game (SPEC §11): facts in, XP out. Nothing here looks at token counts. ──

  /** A flow finished: +120 XP and +1 floor on its building, once per flow run. */
  private async onFlowDone(workflowRunId: string, taskId: string, module: string): Promise<void> {
    module ||= (await this.moduleFromDiff(taskId)) ?? '';
    const recorded = this.game.record('flow_done', workflowRunId, { module: module || undefined, meta: { module } });
    if (recorded && module) {
      this.city.addFloor(module);
      this.emitCity();
      this.game.check(); // a floor can unlock Rascacielos
    }
  }

  /** The module a task changed most, from its worktree diff (when the CLI didn't report file changes). */
  private async moduleFromDiff(taskId: string): Promise<string | undefined> {
    if (!this.useWorktrees) return undefined;
    const row = this.repo.taskRow(taskId);
    const diff = await taskDiff(this.cfg.repoPath, taskId, undefined, row?.base_branch ?? undefined).catch(() => undefined);
    const counts = new Map<string, number>();
    for (const f of diff?.files ?? []) {
      const m = this.city.moduleFor(f.path);
      if (m) counts.set(m, (counts.get(m) ?? 0) + f.additions + f.deletions + 1);
    }
    const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) {
      this.repo.updateTask(taskId, { module: best });
      this.emit({ t: 'task.updated', task: this.repo.task(taskId)! });
    }
    return best;
  }

  /** Task finished under the router's estimate (SPEC §11.1): compares with the estimate, never pays per token. */
  private onTaskDone(taskId: string): void {
    const row = this.repo.taskRow(taskId);
    const estimate = row?.estimated_tokens as number | null | undefined;
    if (!row || !estimate) return;
    const spent = this.repo.task(taskId)?.tokens ?? 0;
    if (spent > 0 && spent <= estimate) this.game.record('task_under_budget', taskId, { module: row.module ?? undefined, meta: { module: row.module } });
  }

  /** Successful handoffs, provider relays and cross-provider reviews of a finished run. */
  private rewardRun(run: Run, module?: string): void {
    const meta = { module };
    if (run.handoffFrom) {
      this.game.record('handoff_ok', run.handoffFrom, { module, meta });
      const from = this.repo.handoffFromModel(run.handoffFrom);
      const fromProvider = from ? this.catalog.get(from)?.provider : undefined;
      if (fromProvider && fromProvider !== run.model.provider) this.game.record('relay', run.handoffFrom, { meta });
    }
    if (run.role === 'reviewer') {
      const author = this.repo.lastAuthorProvider(run.taskId, run.id);
      if (author && author !== run.model.provider) {
        this.game.record('cross_review', run.id, { module, meta: { module, reviewer: run.model.provider, author } });
      }
    }
  }

  private buildingsWithAgents(view?: SubCityModel): Building[] {
    if (view && view.scope.length > 0) {
      return view.buildings.map((b) => ({
        ...b,
        activeAgents: [...this.active.values()]
          .filter((a) => {
            const subMod = a.lastFile ? moduleForSpecPath(view.modules, a.lastFile) : undefined;
            return subMod === b.module;
          })
          .map((a) => ({ runId: a.run.id, provider: a.run.model.provider, model: a.run.model.model, role: a.run.role, file: a.lastFile })),
      }));
    }
    // The flow in progress on each module drives what the building shows (SPEC §10.4).
    const stages = new Map<string, Building['currentStage']>();
    for (const w of this.workflows.views()) {
      if ((w.status !== 'running' && w.status !== 'paused') || stages.has(w.module)) continue;
      const step = w.steps[w.step ?? 0];
      if (step) stages.set(w.module, { workflow: w.name, step: (w.step ?? 0) + 1, total: w.steps.length, role: step.role });
    }
    return this.city.buildings.map((b) => ({
      ...b,
      currentStage: stages.get(b.module) ?? b.currentStage,
      activeAgents: [...this.active.values()]
        .filter((a) => a.module === b.module)
        .map((a) => ({ runId: a.run.id, provider: a.run.model.provider, model: a.run.model.model, role: a.run.role, file: a.lastFile })),
    }));
  }

  /** Computes (or clears) Impact X-Ray for a task or git branch (Plan 4, Fase 10.2). */
  private async computeCityImpact(taskId?: string, branch?: string): Promise<void> {
    if (!taskId && !branch) {
      this.activeImpact = undefined;
      this.emit({ t: 'city.impact', impact: undefined });
      return;
    }
    if (!(await isGitRepo(this.cfg.repoPath))) {
      throw new HubError(msg('repo.notGit'));
    }
    if (taskId) {
      const row = this.repo.taskRow(taskId);
      if (!row) throw new HubError(msg('task.notFound'));
      const res = await changedFilesForTask(this.cfg.repoPath, taskId, row.base_branch ?? undefined);
      this.activeImpact = {
        kind: 'task',
        id: taskId,
        label: row.title,
        baseBranch: res.baseBranch,
        files: res.files,
      };
    } else if (branch) {
      const res = await changedFilesForBranch(this.cfg.repoPath, branch);
      this.activeImpact = {
        kind: 'branch',
        id: branch,
        label: branch,
        baseBranch: res.baseBranch,
        files: res.files,
      };
    }
    this.emitImpact();
  }

  private emitImpact(): void {
    if (!this.activeImpact) return;
    const specs = this.currentCityView?.modules ?? this.city.modules;
    const counts = new Map<string, number>();
    for (const f of this.activeImpact.files) {
      const m = specs.length ? moduleForSpecPath(specs, f) : this.city.moduleFor(f);
      if (m) counts.set(m, (counts.get(m) ?? 0) + 1);
    }
    const impact: CityImpact = {
      kind: this.activeImpact.kind,
      id: this.activeImpact.id,
      label: this.activeImpact.label,
      baseBranch: this.activeImpact.baseBranch,
      files: this.activeImpact.files.slice(0, 200),
      modules: [...counts.entries()]
        .map(([module, files]) => ({ module, files }))
        .sort((a, b) => b.files - a.files || a.module.localeCompare(b.module)),
      totalFiles: this.activeImpact.files.length,
    };
    this.emit({ t: 'city.impact', impact });
  }

  private emitCity(): void {
    if (this.cityScope.length && this.currentCityView) {
      this.emit({
        t: 'city.updated',
        scope: this.currentCityView.scope,
        breadcrumbs: this.currentCityView.breadcrumbs,
        buildings: this.buildingsWithAgents(this.currentCityView),
        roads: this.currentCityView.roads,
        customized: this.currentCityView.customized,
        repoLanguages: this.city.languages,
      });
      this.emitImpact();
      return;
    }
    this.emit({
      t: 'city.updated',
      scope: [],
      breadcrumbs: [],
      buildings: this.buildingsWithAgents(),
      roads: this.city.roads,
      customized: false,
      repoLanguages: this.city.languages,
    });
    this.emitImpact();
  }

  /** Runs Nexo Doctor diagnostics across CLIs, statusLine, permissions, SQLite & worktrees (Fase 14.3). */
  async runDoctorDiagnostics(refreshCli = false): Promise<void> {
    if (refreshCli || this.cachedCliTools.length === 0) {
      await this.refreshCliTools();
    }
    const worktrees = await this.worktrees();
    const settings = this.routing.settings();
    const staleSteps: { row: string; model: string }[] = [];
    for (const m of settings.table.defaultChain) if (!this.catalog.has(m)) staleSteps.push({ row: 'default', model: m });
    for (const r of settings.table.rows) for (const m of r.chain) if (!this.catalog.has(m)) staleSteps.push({ row: rowKey(r.levels), model: m });
    const report = await runDoctor({
      repoPath: this.cfg.repoPath,
      db: this.cfg.db,
      dbPath: this.cfg.dbPath,
      globalDb: this.cfg.globalDb,
      cliTools: this.cachedCliTools,
      worktrees,
      local: await this.localDoctorState(settings.local),
      opencodeInstalled: this.cachedCliTools.some((t) => t.id === 'opencode' && t.installed),
      staleSteps,
      unsupported: this.unsupported,
      // Only for a repository that uses browser tests: a test address, or a saved flow with a browser step.
      // Parallel groups cannot use the browser, so the top-level steps are all there is to look at.
      ...(!this.unsupported.includes('browser') && (settings.browser?.url || this.library.valid().some((f) => f.flow.steps.some((s) => 'browser' in s && s.browser))) ? { browser: { path: findBrowser() } } : {}),
    });
    this.emit({ t: 'doctor.report', report });
  }

  /** One quick look at the local server for Doctor: health, model count and the smallest loaded context. */
  private async localDoctorState(local: LocalSettings | undefined): Promise<NonNullable<DoctorOptions['local']>> {
    const url = local?.baseUrl ?? '';
    if (!url) return { configured: false, ok: false, models: 0, url };
    const client = new LocalClient({ baseUrl: url, apiKey: local?.apiKey });
    const ids = await client.listModels().then((l) => l.map((m) => m.id), () => undefined);
    if (!ids) return { configured: true, ok: false, models: 0, url };
    const contexts = ((await client.ollamaDetails().catch(() => undefined)) ?? []).flatMap((d) => (d.loadedContext !== undefined ? [d.loadedContext] : []));
    return { configured: true, ok: true, models: ids.length, url, ...(contexts.length ? { loadedContext: Math.min(...contexts) } : {}) };
  }

  private async applyDoctorFix(action: DoctorFixAction): Promise<void> {
    if (action === 'install-browser') return this.installBrowser();
    if (action === 'install-statusline') {
      if (this.unsupported.includes('claudeQuota')) throw new HubError(msg('platform.unavailable'));
      const res = installClaudeStatusLine();
      this.emit(
        noticeEvent('info', msg(res.backedUp ? 'doctor.statusLineInstalledBackup' : 'doctor.statusLineInstalled', { path: res.scriptPath })),
      );
      await this.runDoctorDiagnostics(false);
      return;
    }
    if (action === 'clean-orphans') {
      const wts = await this.worktrees();
      const orphanKeys = wts.filter((w) => w.kind === 'orphan').map((w) => w.key);
      if (orphanKeys.length > 0) {
        await this.removeWorktrees(orphanKeys);
        this.emit(noticeEvent('info', msg('worktrees.orphansRemoved', { count: orphanKeys.length })));
      }
      await this.runDoctorDiagnostics(false);
      return;
    }
    await this.runDoctorDiagnostics(true);
  }

  private async installBrowser(): Promise<void> {
    // Pressed again while it downloads: the first press reports how it went.
    if (this.installingBrowser) return;
    this.installingBrowser = true;
    try {
      this.emit(noticeEvent('info', msg('doctor.browser.installing')));
      chromiumDownload ??= (this.cfg.installBrowser ?? installChromium)().finally(() => (chromiumDownload = undefined));
      await chromiumDownload;
      this.emit(noticeEvent('info', msg('doctor.browser.installed')));
    } catch (err) {
      // Also after a failure: the desktop waits for a report, and the check stays there to retry.
      // A report that fails too must not replace the download error.
      if (!this.closed) await this.runDoctorDiagnostics(false).catch(() => undefined);
      throw new HubError(msg('doctor.browser.failed', installerError(err)));
    } finally {
      this.installingBrowser = false;
    }
    if (!this.closed) await this.runDoctorDiagnostics(false);
  }

  // ── GitHub PRs & CI panel (Plan 5, Fase 15) ────────────────────────────────

  private computePrPollingMs(): number {
    const openPrs = this.prCache.get('open')?.prs ?? [];
    if (openPrs.some((pr) => hasRunningChecks(pr.checks))) return PR_POLL_ACTIVE_MS;
    if (this.prWatch.state !== 'open') {
      const watchedPrs = this.prCache.get(this.prWatch.state)?.prs ?? [];
      if (watchedPrs.some((pr) => pr.state === 'OPEN' && hasRunningChecks(pr.checks))) return PR_POLL_ACTIVE_MS;
    }
    if (this.prWatch.number !== undefined) {
      const detail = this.prDetailCache.get(this.prWatch.number)?.detail;
      if (detail && hasRunningChecks(detail.checks)) return PR_POLL_ACTIVE_MS;
    }
    return PR_POLL_IDLE_MS;
  }

  private schedulePrPoll(): void {
    if (this.prWatch.timer) {
      clearTimeout(this.prWatch.timer);
      this.prWatch.timer = undefined;
    }
    if (!this.prWatch.active) return;
    const delay = this.computePrPollingMs();
    this.prWatch.timer = setTimeout(() => {
      this.prWatch.timer = undefined;
      if (!this.prWatch.active) return;
      if (this.prWatch.busy) {
        this.schedulePrPoll();
        return;
      }
      this.track(this.pollPrPanel());
    }, delay);
    this.prWatch.timer.unref?.();
  }

  private async pollPrPanel(): Promise<void> {
    if (!this.prWatch.active || this.prWatch.busy) return;
    this.prWatch.busy = true;
    try {
      if (this.prWatch.number !== undefined) {
        await this.refreshPrDetail(this.prWatch.number, true).catch(() => undefined);
      }
      if (this.prWatch.active) {
        await this.refreshPrList(this.prWatch.state, true);
      }
    } finally {
      this.prWatch.busy = false;
      if (this.prWatch.active) this.schedulePrPoll();
    }
  }

  /** Stops interactive PR panel polling and clears any scheduled poll timer. */
  stopPrWatch(): void {
    this.prWatch.active = false;
    if (this.prWatch.timer) {
      clearTimeout(this.prWatch.timer);
      this.prWatch.timer = undefined;
    }
    this.clearMergeStateRetry();
  }

  private clearMergeStateRetry(): void {
    if (this.mergeStateRetry?.timer) clearTimeout(this.mergeStateRetry.timer);
    this.mergeStateRetry = undefined;
  }

  /**
   * GitHub computes `mergeStateStatus` lazily, so the first fetch often says UNKNOWN. While the opened (watched) PR is
   * open with an unknown or missing status, re-fetch its detail up to MERGE_STATE_RETRIES times, MERGE_STATE_RETRY_MS
   * apart. Stops once the status is known, or the watch stops or moves to another PR (repo switch and close stop it).
   */
  private scheduleMergeStateRetry(detail: PrDetail): void {
    const number = detail.number;
    const status = (detail.mergeStateStatus ?? '').toUpperCase();
    const unknown = detail.state === 'OPEN' && (status === '' || status === 'UNKNOWN');
    if (!unknown) {
      if (this.mergeStateRetry?.number === number) this.clearMergeStateRetry();
      return;
    }
    if (!this.prWatch.active || this.prWatch.number !== number) return;
    if (this.mergeStateRetry?.number !== number) {
      this.clearMergeStateRetry();
      this.mergeStateRetry = { number, tries: 0 };
    }
    const retry = this.mergeStateRetry!;
    if (retry.timer || retry.tries >= MERGE_STATE_RETRIES) return;
    retry.tries++;
    retry.timer = setTimeout(() => {
      retry.timer = undefined;
      if (this.mergeStateRetry !== retry || !this.prWatch.active || this.prWatch.number !== number) return;
      this.track(this.refreshPrDetail(number, true).then(() => undefined, () => undefined));
    }, MERGE_STATE_RETRY_MS);
    retry.timer.unref?.();
  }

  private handlePrWatch(active: boolean, state?: PrStateFilter, number?: number): void {
    if (state) this.prWatch.state = state;
    if (this.mergeStateRetry && this.mergeStateRetry.number !== number) this.clearMergeStateRetry();
    this.prWatch.number = number;
    if (!active) {
      this.stopPrWatch();
    } else {
      this.prWatch.active = true;
      this.schedulePrPoll();
      // The detail may have been fetched before the watch named this PR.
      const cached = number !== undefined ? this.prDetailCache.get(number)?.detail : undefined;
      if (cached) this.scheduleMergeStateRetry(cached);
    }
  }

  private linkedPrTasks(): Map<number, string> {
    const rows = this.cfg.db
      .prepare(
        `SELECT pr.number, pr.task_id
         FROM pull_requests pr
         INNER JOIN tasks t ON t.id = pr.task_id
         WHERE pr.task_id IS NOT NULL`,
      )
      .all() as { number: number; task_id: string }[];
    return new Map(rows.map((r) => [r.number, r.task_id]));
  }

  private enrichPrSummary(pr: PrSummary, linked: Map<number, string>): PrSummary {
    const linkedTaskId = linked.get(pr.number);
    if (linkedTaskId) return { ...pr, linkedTaskId };
    if (pr.linkedTaskId !== undefined) {
      const { linkedTaskId: _omit, ...rest } = pr;
      return rest;
    }
    return pr;
  }

  private enrichPrDetail(detail: PrDetail, linked: Map<number, string>): PrDetail {
    const linkedTaskId = linked.get(detail.number);
    if (linkedTaskId) return { ...detail, linkedTaskId };
    if (detail.linkedTaskId !== undefined) {
      const { linkedTaskId: _omit, ...rest } = detail;
      return rest;
    }
    return detail;
  }

  private async refreshPrList(state: PrStateFilter, force: boolean): Promise<void> {
    const cached = this.prCache.get(state);
    if (!force && cached && !cached.error && Date.now() - Date.parse(cached.updatedAt) < PR_LIST_FRESH_MS) {
      const linked = this.linkedPrTasks();
      const prs = cached.prs.map((p) => this.enrichPrSummary(p, linked));
      this.prCache.set(state, { ...cached, prs });
      const pollingMs = this.prWatch.active ? this.computePrPollingMs() : undefined;
      this.emit({
        t: 'pr.listed',
        state,
        prs,
        ...(cached.viewerLogin ? { viewerLogin: cached.viewerLogin } : {}),
        updatedAt: cached.updatedAt,
        ...(pollingMs !== undefined ? { pollingMs } : {}),
      });
      if (this.prWatch.active && !this.prWatch.busy) this.schedulePrPoll();
      return;
    }

    const res = await this.prPanel.list(state);
    const linked = this.linkedPrTasks();
    const prs = res.prs.map((p) => this.enrichPrSummary(p, linked));
    const updatedAt = now();
    this.prCache.set(state, {
      prs,
      ...(res.viewerLogin ? { viewerLogin: res.viewerLogin } : {}),
      updatedAt,
      ...(res.error ? { error: res.error } : {}),
    });
    const pollingMs = this.prWatch.active ? this.computePrPollingMs() : undefined;
    this.emit({
      t: 'pr.listed',
      state,
      prs,
      ...(res.viewerLogin ? { viewerLogin: res.viewerLogin } : {}),
      updatedAt,
      ...(pollingMs !== undefined ? { pollingMs } : {}),
      ...(res.error ? { error: res.error } : {}),
    });
    if (this.prWatch.active && !this.prWatch.busy) this.schedulePrPoll();
  }

  private async refreshPrDetail(number: number, force: boolean): Promise<PrDetail> {
    const cached = this.prDetailCache.get(number);
    if (!force && cached && Date.now() - Date.parse(cached.updatedAt) < PR_DETAIL_FRESH_MS) {
      const detail = this.enrichPrDetail(cached.detail, this.linkedPrTasks());
      this.prDetailCache.set(number, { detail, updatedAt: cached.updatedAt });
      this.emit({ t: 'pr.detailed', detail, updatedAt: cached.updatedAt });
      if (this.prWatch.active && !this.prWatch.busy) this.schedulePrPoll();
      return detail;
    }

    const raw = await this.prPanel.detail(number);
    const detail = this.enrichPrDetail(raw, this.linkedPrTasks());
    const updatedAt = now();
    this.prDetailCache.set(number, { detail, updatedAt });
    this.emit({ t: 'pr.detailed', detail, updatedAt });
    if (this.prWatch.active && !this.prWatch.busy) this.schedulePrPoll();
    this.scheduleMergeStateRetry(detail);
    return detail;
  }

  private async handlePrDetail(number: number, force: boolean): Promise<void> {
    try {
      await this.refreshPrDetail(number, force);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({ t: 'pr.detailError', number, msg: m });
    }
  }

  private async handlePrDiff(number: number): Promise<void> {
    try {
      const files = await this.prPanel.diff(number);
      this.emit({ t: 'pr.diff', number, files });
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({ t: 'pr.diff', number, files: [], error: m.message, msg: m });
    }
  }

  private async handlePrCheckLog(number: number, runId: string): Promise<void> {
    try {
      const { log, truncated } = await this.prPanel.checkLog(runId);
      this.emit({ t: 'pr.checkLog', number, runId, log, truncated });
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({ t: 'pr.checkLog', number, runId, log: '', truncated: false, error: m.message, msg: m });
    }
  }

  private async handleGhProfile(login: string, isBot: boolean): Promise<void> {
    try {
      const profile = await this.prPanel.profile(login, {
        isBot,
        // A stale cached profile was served: the refreshed one follows as a second event.
        onRefresh: (fresh) => this.emit({ t: 'gh.profile', login, profile: fresh }),
      });
      this.emit({ t: 'gh.profile', login, profile });
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({ t: 'gh.profile', login, error: m.message, msg: m });
    }
  }

  private emitCachedPrLinkUpdate(prNumber: number): void {
    const linked = this.linkedPrTasks();
    const detailEntry = this.prDetailCache.get(prNumber);
    if (detailEntry) {
      const detail = this.enrichPrDetail(detailEntry.detail, linked);
      this.prDetailCache.set(prNumber, { detail, updatedAt: detailEntry.updatedAt });
      this.emit({ t: 'pr.detailed', detail, updatedAt: detailEntry.updatedAt });
    }
    for (const [state, entry] of this.prCache) {
      if (!entry.prs.some((p) => p.number === prNumber)) continue;
      const prs = entry.prs.map((p) => this.enrichPrSummary(p, linked));
      this.prCache.set(state, { ...entry, prs });
      const pollingMs = this.prWatch.active ? this.computePrPollingMs() : undefined;
      this.emit({
        t: 'pr.listed',
        state,
        prs,
        ...(entry.viewerLogin ? { viewerLogin: entry.viewerLogin } : {}),
        updatedAt: entry.updatedAt,
        ...(pollingMs !== undefined ? { pollingMs } : {}),
        ...(entry.error ? { error: entry.error } : {}),
      });
    }
  }

  private ensurePrTask(prNumber: number): Promise<{ taskId: string; detail: PrDetail; created: boolean }> {
    const inFlight = this.prTaskPending.get(prNumber);
    if (inFlight) return inFlight;
    const promise = this.ensurePrTaskImpl(prNumber).finally(() => {
      if (this.prTaskPending.get(prNumber) === promise) {
        this.prTaskPending.delete(prNumber);
      }
    });
    this.prTaskPending.set(prNumber, promise);
    return promise;
  }

  private async ensurePrTaskImpl(prNumber: number): Promise<{ taskId: string; detail: PrDetail; created: boolean }> {
    const cachedDetail = this.prDetailCache.get(prNumber)?.detail;
    const detail = cachedDetail ?? (await this.prPanel.detail(prNumber));
    const existingTaskId = this.linkedPrTasks().get(prNumber);
    if (existingTaskId) {
      if (this.useWorktrees && !existsSync(taskWorktreePath(this.cfg.repoPath, existingTaskId))) {
        const fetched = await fetchPullRequest(this.cfg.repoPath, {
          number: detail.number,
          headRefName: detail.headRefName,
          baseRefName: detail.baseRefName,
        });
        await ensureTaskWorktree(this.cfg.repoPath, existingTaskId, fetched.head);
      }
      const enriched = { ...detail, linkedTaskId: existingTaskId };
      this.prDetailCache.set(prNumber, { detail: enriched, updatedAt: this.prDetailCache.get(prNumber)?.updatedAt ?? now() });
      return { taskId: existingTaskId, detail: enriched, created: false };
    }

    let head: string | undefined;
    let forkPoint: string | undefined;
    if (this.useWorktrees) {
      const fetched = await fetchPullRequest(this.cfg.repoPath, {
        number: detail.number,
        headRefName: detail.headRefName,
        baseRefName: detail.baseRefName,
      });
      head = fetched.head;
      forkPoint = fetched.forkPoint;
    }

    const description = prTaskDescription(
      {
        number: detail.number,
        title: detail.title,
        url: detail.url,
        headRefName: detail.headRefName,
        headRefOid: detail.headRefOid,
        baseRefName: detail.baseRefName,
        isDraft: detail.isDraft,
        author: detail.author ? { login: detail.author } : undefined,
      },
      forkPoint,
      this.locale(),
    );
    const task = this.createTask(`PR #${detail.number}: ${detail.title}`, description, undefined, { skipTriggers: true });
    if (this.useWorktrees) {
      await ensureTaskWorktree(this.cfg.repoPath, task.id, head);
    }
    this.cfg.db
      .prepare('INSERT OR REPLACE INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(detail.number, detail.title, detail.url, detail.headRefOid, task.id, null, now());

    const enriched = { ...detail, linkedTaskId: task.id };
    this.prDetailCache.set(prNumber, { detail: enriched, updatedAt: this.prDetailCache.get(prNumber)?.updatedAt ?? now() });
    return { taskId: task.id, detail: enriched, created: true };
  }

  private async handlePrComment(number: number, body: string): Promise<void> {
    try {
      await this.prPanel.comment(number, body);
      const m = msg('pr.commentPosted');
      this.emit({ t: 'pr.actionResult', action: 'comment', number, ok: true, msg: m });
      await this.refreshPrDetail(number, true).catch(() => undefined);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'comment',
        number,
        ok: false,
        msg: m,
      });
    }
  }

  private async handlePrReview(number: number, event: 'approve' | 'request_changes' | 'comment', body?: string): Promise<void> {
    try {
      await this.prPanel.review(number, event, body);
      const m = msg(event === 'approve' ? 'pr.approved' : event === 'request_changes' ? 'pr.changesRequested' : 'pr.reviewPosted', { number });
      this.emit({ t: 'pr.actionResult', action: 'review', number, ok: true, msg: m });
      await Promise.all([
        this.refreshPrDetail(number, true).catch(() => undefined),
        this.refreshPrList('open', true).catch(() => undefined),
      ]);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'review',
        number,
        ok: false,
        msg: m,
      });
    }
  }

  private async handlePrMerge(number: number, method: 'squash' | 'merge' | 'rebase', deleteBranch?: boolean): Promise<void> {
    try {
      await this.prPanel.merge(number, method, deleteBranch);
      const m = msg('pr.merged', { number, method });
      this.emit({ t: 'pr.actionResult', action: 'merge', number, ok: true, msg: m });
      await Promise.all([
        this.refreshPrDetail(number, true).catch(() => undefined),
        this.refreshPrList('open', true).catch(() => undefined),
      ]);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'merge',
        number,
        ok: false,
        msg: m,
      });
    }
  }

  private async handlePrReady(number: number, undo: boolean): Promise<void> {
    try {
      await this.prPanel.ready(number, undo);
      const m = msg(undo ? 'pr.markedDraft' : 'pr.markedReady', { number });
      this.emit({ t: 'pr.actionResult', action: 'ready', number, ok: true, msg: m });
      await Promise.all([
        this.refreshPrDetail(number, true).catch(() => undefined),
        this.refreshPrList('open', true).catch(() => undefined),
      ]);
    } catch (err) {
      this.emit({ t: 'pr.actionResult', action: 'ready', number, ok: false, msg: toErrorMsg(err) });
    }
  }

  private async handlePrUpdateBranch(number: number, rebase: boolean): Promise<void> {
    try {
      await this.prPanel.updateBranch(number, rebase);
      const m = msg(rebase ? 'pr.branchRebased' : 'pr.branchUpdated', { number });
      this.emit({ t: 'pr.actionResult', action: 'updateBranch', number, ok: true, msg: m });
      await Promise.all([
        this.refreshPrDetail(number, true).catch(() => undefined),
        this.refreshPrList('open', true).catch(() => undefined),
      ]);
    } catch (err) {
      this.emit({ t: 'pr.actionResult', action: 'updateBranch', number, ok: false, msg: toErrorMsg(err) });
    }
  }

  private async handlePrRerunCheck(number: number, runId: string, failedOnly: boolean): Promise<void> {
    try {
      await this.prPanel.rerunCheck(runId, failedOnly);
      const m = msg(failedOnly ? 'pr.failedChecksRerun' : 'pr.ciRerun');
      this.emit({ t: 'pr.actionResult', action: 'rerunCheck', number, ok: true, msg: m });
      await Promise.all([
        this.refreshPrDetail(number, true).catch(() => undefined),
        this.refreshPrList('open', true).catch(() => undefined),
      ]);
      if (this.prWatch.active) this.schedulePrPoll();
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'rerunCheck',
        number,
        ok: false,
        msg: m,
      });
    }
  }

  /** Links the PR to its task: CI and review fixes reuse this worktree, and no "new PR" flow starts for it. */
  private async onPublished(taskId: string, pr: { number: number; url: string; title: string }): Promise<void> {
    this.cfg.db
      .prepare('INSERT OR REPLACE INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(pr.number, pr.title, pr.url, null, taskId, null, now());
    this.track(this.refreshPrList('open', true).catch(() => undefined));
    await this.workflows.published(taskId);
  }

  private refusePublishing(taskId: string): void {
    if (this.publish.isBusy(taskId)) throw new HubError(msg('publish.busy'));
  }

  private async handlePrCreate(cmd: { title: string; body?: string; head: string; base?: string; draft?: boolean }): Promise<void> {
    try {
      const created = await this.prPanel.create({
        title: cmd.title,
        body: cmd.body,
        head: cmd.head,
        base: cmd.base,
        draft: cmd.draft,
      });
      const m = created.number !== undefined ? msg('pr.created', { number: created.number }) : msg('pr.createdNoNumber');
      this.emit({
        t: 'pr.actionResult',
        action: 'create',
        ...(created.number !== undefined ? { number: created.number } : {}),
        ok: true,
        msg: m,
        url: created.url,
      });
      const refreshes: Promise<unknown>[] = [this.refreshPrList('open', true).catch(() => undefined)];
      if (created.number !== undefined) refreshes.push(this.refreshPrDetail(created.number, true).catch(() => undefined));
      await Promise.all(refreshes);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'create',
        ok: false,
        msg: m,
      });
    }
  }

  private async handlePrCheckoutTask(number: number): Promise<void> {
    try {
      const { taskId, created } = await this.ensurePrTask(number);
      const m = created ? msg('pr.taskCreated', { number, taskId }) : msg('pr.alreadyLinked', { number, taskId });
      this.emit({ t: 'pr.actionResult', action: 'checkoutTask', number, ok: true, msg: m });
      const refreshes: Promise<unknown>[] = [
        this.refreshPrDetail(number, false).catch(() => undefined),
        this.refreshPrList(this.prWatch.state, false).catch(() => undefined),
      ];
      if (this.prWatch.state !== 'open' && this.prCache.has('open')) {
        refreshes.push(this.refreshPrList('open', false).catch(() => undefined));
      }
      await Promise.all(refreshes);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'checkoutTask',
        number,
        ok: false,
        msg: m,
      });
    }
  }

  private async handlePrFixCi(cmd: { number: number; runId?: string; checkName?: string; logExcerpt?: string }): Promise<void> {
    try {
      const { taskId } = await this.fixPrCi(cmd);
      const m = msg('pr.fixCiStarted', { number: cmd.number, taskId });
      this.emit({ t: 'pr.actionResult', action: 'fixCi', number: cmd.number, ok: true, msg: m });
      this.emitCachedPrLinkUpdate(cmd.number);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'fixCi',
        number: cmd.number,
        ok: false,
        msg: m,
      });
    }
  }

  /** Starts an agent in the PR's task worktree with the failing CI log (shared by `pr.fixCi` and `automation.fix`). Throws on failure. */
  private async fixPrCi(cmd: { number: number; runId?: string; checkName?: string; logExcerpt?: string }): Promise<{ taskId: string; runId: string }> {
    const { taskId, detail } = await this.ensurePrTask(cmd.number);
    const failingChecks = detail.checks.filter(isFailedCheck);
    let logExcerpt = cmd.logExcerpt?.trim() ?? '';
    const targetRunId = cmd.runId ?? failingChecks.find((c) => c.runId)?.runId;
    if (!logExcerpt && targetRunId) {
      const fetchedLog = await this.prPanel.checkLog(targetRunId).catch(() => undefined);
      if (fetchedLog?.log) logExcerpt = fetchedLog.log.trim();
    }

    const checkNames = [
      ...(cmd.checkName ? [cmd.checkName] : []),
      ...failingChecks.map((c) => c.name),
    ].filter((name, idx, arr) => Boolean(name) && arr.indexOf(name) === idx);

    const snippet = logExcerpt && logExcerpt.length > 12_000 ? logExcerpt.slice(-12_000) : logExcerpt;
    const fixPrompt = AGENT.fixCiTask({
      number: detail.number,
      title: detail.title,
      head: detail.headRefName,
      base: detail.baseRefName,
      url: detail.url,
      checkNames,
      logExcerpt: snippet || undefined,
    });

    const run = await this.startRun(taskId, { prompt: fixPrompt });
    return { taskId, runId: run.id };
  }

  // ── Errors sent to an agent (Fase 22 §4) ──────────────────────────────────

  /**
   * Sends an error to an agent. Every kind stops in review: nothing is pushed, merged or commented on GitHub.
   * Shared by `automation.fix` (manual) and the automatic mode, which both de-duplicate by `errorKey` here.
   * Always emits `automation.result`.
   */
  async runFix(fix: FixRef, opts: { auto: boolean }): Promise<RunFixResult> {
    let key: string | undefined;
    let claimed = false;
    let res: RunFixResult;
    try {
      key = await this.fixKey(fix);
      const jobTask = this.blockingJobTask(key);
      if (this.fixPending.has(key)) {
        // Another call is launching this same fix right now.
        const taskId = this.fixTaskHint(fix);
        res = { ok: false, reason: 'duplicate', ...(taskId ? { taskId } : {}), message: msg('automation.fixPending') };
      } else if (jobTask) {
        res = { ok: false, reason: 'duplicate', taskId: jobTask, message: msg('automation.duplicate', { taskId: jobTask }) };
      } else {
        this.fixPending.add(key);
        claimed = true;
        const launched = await this.launchFix(fix);
        if (launched.runId) this.repo.insertAutomationJob({ errorKey: key, taskId: launched.taskId, kind: fix.kind, auto: opts.auto });
        res = {
          ok: true,
          taskId: launched.taskId,
          ...(launched.runId ? { runId: launched.runId } : {}),
          message: launched.message ?? msg('automation.started', { taskId: launched.taskId }),
        };
      }
    } catch (err) {
      res = { ok: false, reason: 'error', message: toErrorMsg(err) };
    } finally {
      if (claimed && key) this.fixPending.delete(key);
    }
    this.emit({
      t: 'automation.result',
      fix,
      ok: res.ok,
      ...(res.taskId ? { taskId: res.taskId } : {}),
      ...(res.reason ? { reason: res.reason } : {}),
      ...(res.message ? { message: res.message } : {}),
      ...(opts.auto ? { auto: true } : {}),
    });
    return res;
  }

  /**
   * A job blocks only while its agent works or its fix waits for approval; a failed or cancelled one is retried.
   * A task conflict blocks only while its agent works: a task being merged is always in review, so a later conflict
   * (the target branch moved again) must be sendable after the first fix.
   */
  private blockingJobTask(key: string): string | undefined {
    const job = this.repo.automationJob(key);
    const task = job ? this.repo.task(job.taskId) : undefined;
    if (!task) return undefined;
    if (this.runningFor(task.id)) return task.id;
    return task.status === 'review' && !key.startsWith(TASK_CONFLICT_KEY_PREFIX) ? task.id : undefined;
  }

  /** The automatic mode's duplicate check, before its loop, cap and quota checks: the same rule as `runFix`. */
  private async isDuplicateFix(fix: FixRef): Promise<boolean> {
    try {
      const key = await this.fixKey(fix);
      return this.fixPending.has(key) || !!this.blockingJobTask(key);
    } catch {
      // No key (nothing to fix, gh down): runFix answers with the error.
      return false;
    }
  }

  /**
   * Quota for an automatic fix: the provider of the model the fix would run on, routed the way `startRun` routes
   * (the task's own model when chosen by hand, else the router's pick for its level). A PR without a task yet is
   * routed at level 3 with createTask's fallback to the default model. Checked with `auto: true`, so the weekly automatic budget also applies.
   */
  private fixHasAutoQuota(fix: FixRef): boolean {
    const taskId = 'taskId' in fix ? fix.taskId : this.linkedPrTasks().get(fix.pr);
    const row = taskId ? this.repo.taskRow(taskId) : undefined;
    const model = row
      ? row.manual_override
        ? row.assigned_model
        : (this.routing.route(row.level ?? 3, { estimatedTokens: row.estimated_tokens ?? undefined }).chosen?.model ?? row.assigned_model)
      : (this.routing.route(3).chosen?.model ?? this.defaultModel().model);
    return this.routing.hasQuota(this.modelRef(model).provider, { auto: true });
  }

  /**
   * Open PRs for the automatic mode's poll. Reuses the panel's list when the desktop is watching open PRs and it is
   * recent, so gh is not asked twice. Otherwise asks gh directly and leaves the panel's cache and the desktop alone:
   * a `pr.listed` (sent now or later from that cache) would switch the desktop's PR filter.
   */
  private async automationPrList(): Promise<{ prs: PrSummary[]; viewerLogin?: string; error?: unknown }> {
    const cached = this.prCache.get('open');
    const watching = this.prWatch.active && this.prWatch.state === 'open';
    if (watching && cached && !cached.error && Date.now() - Date.parse(cached.updatedAt) < PR_POLL_IDLE_MS + PR_LIST_FRESH_MS) {
      return cached;
    }
    const res = await this.prPanel.list('open');
    const linked = this.linkedPrTasks();
    const prs = res.prs.map((p) => this.enrichPrSummary(p, linked));
    if (!res.error) {
      const at = now();
      for (const p of prs) if (p.headRefOid) this.autoPrHeads.set(p.number, { sha: p.headRefOid, updatedAt: at });
    }
    return { prs, ...(res.viewerLogin ? { viewerLogin: res.viewerLogin } : {}), ...(res.error ? { error: res.error } : {}) };
  }

  /** The error's key, from what the hub knows; throws when there is nothing to fix. */
  private async fixKey(fix: FixRef): Promise<string> {
    switch (fix.kind) {
      case 'ci':
        // Always by head commit when it can be read, so a click with and without runId gives the same key.
        return errorKey(fix, { headSha: await this.prHead(fix.pr, !!fix.runId) });
      case 'taskFailed':
        return this.taskFixKey(fix, () => errorKey(fix, { runId: this.failedRunOf(fix.taskId).id }));
      case 'testsFailed':
        return this.taskFixKey(fix, () => errorKey(fix, { runId: this.failedTestRunOf(fix.taskId).runId }));
      case 'conflict':
        if ('pr' in fix) {
          return errorKey(fix, { headSha: await this.prHead(fix.pr, false) });
        }
        if (!this.repo.taskRow(fix.taskId)) throw new HubError(msg('flow.taskNotFound', { taskId: fix.taskId }));
        return errorKey(fix);
    }
  }

  /**
   * Key of a task failure. Once its fix has started, the task's last run is the fix's, not the failure: when the last
   * run is no failure, the key of the task's latest job of this kind is reused, so de-duplication answers `duplicate`.
   */
  private taskFixKey(fix: Extract<FixRef, { taskId: string }>, fromLastRun: () => string): string {
    try {
      return fromLastRun();
    } catch (err) {
      const job = this.repo.automationJobsForTask(fix.taskId).filter((j) => j.kind === fix.kind).at(-1);
      if (job) return job.errorKey;
      throw err;
    }
  }

  /**
   * Head commit of a PR: the freshest of the panel caches and the automatic poll's list, else from GitHub (the detail
   * is cached for ensurePrTask). With `optional`, a failed read gives undefined (the caller has another key part).
   * Freshest matters: an old detail entry would give a new failure the old head's key and wrongly match its job.
   */
  private async prHead(pr: number, optional: boolean): Promise<string | undefined> {
    const detail = this.prDetailCache.get(pr);
    const list = this.prCache.get('open');
    const listed = list?.prs.find((p) => p.number === pr)?.headRefOid;
    const candidates = [
      ...(detail?.detail.headRefOid ? [{ sha: detail.detail.headRefOid, updatedAt: detail.updatedAt }] : []),
      ...(listed && list ? [{ sha: listed, updatedAt: list.updatedAt }] : []),
      ...(this.autoPrHeads.has(pr) ? [this.autoPrHeads.get(pr)!] : []),
    ];
    const known = candidates.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))[0]?.sha;
    if (known) return known;
    try {
      const detail = await this.prPanel.detail(pr);
      if (!this.prDetailCache.has(pr)) this.prDetailCache.set(pr, { detail, updatedAt: now() });
      return detail.headRefOid || undefined;
    } catch (err) {
      if (optional) return undefined;
      throw err;
    }
  }

  /** The task a fix is about, when it is already known. */
  private fixTaskHint(fix: FixRef): string | undefined {
    return 'taskId' in fix ? fix.taskId : this.linkedPrTasks().get(fix.pr);
  }

  /**
   * The task's last run that was not cancelled, which must have failed. A cancel is the person's choice, so after a
   * cancelled fix the original failure is the one to fix again.
   */
  private failedRunOf(taskId: string): Run {
    if (!this.repo.taskRow(taskId)) throw new HubError(msg('flow.taskNotFound', { taskId }));
    const run = this.repo.lastRun(taskId, { skipCancelled: true });
    if (!run || run.status !== 'failed') throw new HubError(msg('automation.noFailure', { taskId }));
    return run;
  }

  /** The failed test run of the task's last run. */
  private failedTestRunOf(taskId: string): { runId: string; tail?: string } {
    if (!this.repo.taskRow(taskId)) throw new HubError(msg('flow.taskNotFound', { taskId }));
    const tr = this.repo.lastFailedTestRun(taskId);
    if (!tr || this.repo.lastRun(taskId, { skipCancelled: true })?.id !== tr.runId) throw new HubError(msg('automation.noFailure', { taskId }));
    return tr;
  }

  /** Launches the agent for one kind of error. No run (`runId` absent) means there was nothing to fix. */
  private async launchFix(fix: FixRef): Promise<{ taskId: string; runId?: string; message?: Msg }> {
    switch (fix.kind) {
      case 'ci': {
        const r = await this.fixPrCi({ number: fix.pr, runId: fix.runId });
        this.emitCachedPrLinkUpdate(fix.pr);
        return r;
      }
      case 'taskFailed': {
        const row = this.repo.taskRow(fix.taskId)!;
        const last = this.failedRunOf(fix.taskId);
        const output = stripAnsi(this.repo.output(last.id).join('')).trim();
        const prompt = AGENT.retryFailedTask({
          title: row.title,
          error: last.error,
          outputTail: output ? output.slice(-FIX_OUTPUT_TAIL) : undefined,
        });
        const run = await this.startRun(fix.taskId, { prompt });
        return { taskId: fix.taskId, runId: run.id };
      }
      case 'testsFailed': {
        const row = this.repo.taskRow(fix.taskId)!;
        const tr = this.failedTestRunOf(fix.taskId);
        const prompt = AGENT.fixTests({
          title: row.title,
          testCommand: this.routing.settings().testCommand?.trim() || undefined,
          tail: tr.tail ? stripAnsi(tr.tail).trim().slice(-FIX_OUTPUT_TAIL) : undefined,
        });
        const run = await this.startRun(fix.taskId, { prompt });
        return { taskId: fix.taskId, runId: run.id };
      }
      case 'conflict': {
        if ('pr' in fix) return this.fixPrConflicts(fix.pr);
        const r = await this.resolveConflicts(fix.taskId, undefined, { autoMerge: false });
        return r.runId
          ? { taskId: fix.taskId, runId: r.runId }
          : { taskId: fix.taskId, message: msg('automation.taskMergesClean', { target: r.target }) };
      }
    }
  }

  /**
   * Merges the PR's base into its task worktree. Clean: nothing to fix, the worktree is left as it was.
   * Conflicts: the markers stay and an implementer resolves them, then the task waits in review. Never pushes.
   */
  private async fixPrConflicts(pr: number): Promise<{ taskId: string; runId?: string; message?: Msg }> {
    if (!this.useWorktrees) throw new HubError(msg('task.noWorktrees'));
    const { taskId, detail, created } = await this.ensurePrTask(pr);
    if (this.runningFor(taskId)) throw new HubError(msg('flow.taskBusy'));
    // An existing PR worktree may be behind GitHub: fast-forward it to the current head when that is safe.
    let sync: 'current' | 'updated' | 'local' = 'current';
    if (!created) {
      const fetched = await fetchPullRequest(this.cfg.repoPath, { number: detail.number, headRefName: detail.headRefName, baseRefName: detail.baseRefName });
      sync = await syncWorktreeToHead(this.cfg.repoPath, taskId, fetched.head);
    }
    const ref = await prBaseRef(this.cfg.repoPath, detail.baseRefName);
    const { target, conflicts } = await prepareConflictWorktree(this.cfg.repoPath, taskId, undefined, { ref, undoClean: true });
    if (conflicts.length === 0) {
      const code = sync === 'local' ? 'automation.prMergesCleanLocalHead' : 'automation.prMergesClean';
      return { taskId, message: msg(code, { number: pr, base: detail.baseRefName }) };
    }
    const prompt = AGENT.resolvePrConflicts({
      number: detail.number,
      title: detail.title,
      head: detail.headRefName,
      base: detail.baseRefName,
      url: detail.url,
      files: conflicts,
    });
    const run = await this.startRun(taskId, { prompt, role: 'implementer' });
    this.conflictRuns.set(run.id, { taskId, target, files: conflicts, autoMerge: false });
    this.emitCachedPrLinkUpdate(pr);
    return { taskId, runId: run.id, ...(sync === 'local' ? { message: msg('automation.startedLocalHead', { taskId }) } : {}) };
  }

  private async handlePrAddressReview(cmd: { number: number; commentIds?: number[] }): Promise<void> {
    try {
      const { taskId, detail } = await this.ensurePrTask(cmd.number);
      const items: string[] = [];
      if (cmd.commentIds && cmd.commentIds.length > 0) {
        const wanted = new Set(cmd.commentIds);
        for (const c of detail.reviewThreads.flat()) {
          if (!wanted.has(c.id)) continue;
          const loc = c.path ? `${c.path}${c.line !== undefined ? `:${c.line}` : ''}` : AGENT.generalComment;
          items.push(`- [${loc}] @${c.author}: ${c.body.trim()}`);
        }
      } else {
        for (const c of detail.reviewThreads.flat()) {
          const loc = c.path ? `${c.path}${c.line !== undefined ? `:${c.line}` : ''}` : AGENT.generalComment;
          items.push(`- [${loc}] @${c.author}: ${c.body.trim()}`);
        }
        for (const r of detail.reviews) {
          if (r.state === 'CHANGES_REQUESTED' || r.body.trim().length > 0) {
            items.push(AGENT.reviewItem(r.state, r.author, r.body.trim()));
          }
        }
      }

      const reviewPrompt = AGENT.addressReviewTask({
        number: detail.number,
        title: detail.title,
        head: detail.headRefName,
        base: detail.baseRefName,
        url: detail.url,
        items,
      });

      await this.startRun(taskId, { prompt: reviewPrompt });
      const m = msg('pr.addressReviewStarted', { number: cmd.number, taskId });
      this.emit({ t: 'pr.actionResult', action: 'addressReview', number: cmd.number, ok: true, msg: m });
      this.emitCachedPrLinkUpdate(cmd.number);
    } catch (err) {
      const m = toErrorMsg(err);
      this.emit({
        t: 'pr.actionResult',
        action: 'addressReview',
        number: cmd.number,
        ok: false,
        msg: m,
      });
    }
  }

  /** Waits for every active run (tests and shutdown). */
  async idle(): Promise<void> {
    while (this.active.size || this.background.size) {
      await Promise.all([...[...this.active.values()].map((a) => a.finished), ...this.background]);
    }
  }
}

/** Compares server URLs ignoring case in the scheme/host, surrounding spaces and trailing slashes. */
function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => {
    const t = u.trim();
    try {
      return new URL(t).href.replace(/\/+$/, '');
    } catch {
      return t.replace(/\/+$/, '');
    }
  };
  return norm(a) === norm(b);
}
