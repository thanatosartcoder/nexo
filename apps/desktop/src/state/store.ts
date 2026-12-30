import { create } from 'zustand';
import { parse } from 'yaml';
import type { CoreStatus } from './core';
import { emptyGame } from './game';
import { isWaitingForQuota } from './flowNotes';
import { ticketNeedsSettings } from './ticketInput';
import { notifySystem } from './notifications';
import { LUMI_FLASH_MS, allChainsExhausted } from './lumi';
import { coverFix, dismiss, enqueue, hasErrorOfFamily, hasExploreBubble, hasFixBubble, pause, placeBubble, resume, setFixState, tick, type BubbleQueue, type CoveredFix, type LumiBubble } from './lumiBubbles';
import { chatterAllows, screenSummary, summaryEventFor, summarySnapshot } from './screenSummary';
import { LUMI_EVENT_TYPES, applyFixResult, bubbleFor, knownMergeable, type KnownMergeable } from './lumiEvents';
import { readKey, writeKey } from './safeStorage';
import { prOpenKey, prOpenSummary, prSaidCache, type PrSaid } from './prSummary';
import { CHECKLIST, checklistFrom, readChecklist, writeChecklist, type ChecklistState } from './checklist';
import { REVEAL_MS, exploreBubbles, markRepoSeen, readSeenRepos, seedSeenRepos } from './lumiExplore';
import { emitShellEvent } from './shellBus';
import { describeMsg, intlLocale, t } from '../i18n';
import { flowIssueList } from './flowIssues';
import { achievementName } from './gameLabels';
import { uiText, type UiText } from './uiText';
import { applyTheme, loadSavedTheme } from './theme';
import { isThemeId } from '@hub/ui';
import { machineFromEvent } from './machineVisual';
import { readLumiDock, writeLumiDock, type LumiDock } from '../components/lumi/lumiDock';
import { drawerAtRight, readDrawerLayout } from './drawerLayout';
import { readSettingsSection, writeSettingsSection, type SettingsSection } from '../screens/settings/sections';
import type {
  MachineInfo,
  ArenaView,
  WorktreeView,
  SimilarWork,
  WeeklyReport,
  Building,
  CityBreadcrumb,
  CityImpact,
  CityRoad,
  CliToolStatus,
  PlatformFeature,
  DocCandidate,
  DoctorReport,
  FileDiff,
  GhProfile,
  GameView,
  FlowEntry,
  TaskDiff,
  HubCommand,
  HubEvent,
  HubSettings,
  ImportedTicket,
  LanguageSlice,
  MemoryEntry,
  ModelPrice,
  ModelRef,
  Msg,
  PermissionRequest,
  PrDetail,
  PrPanelError,
  PrStateFilter,
  PrSummary,
  QuotaForecast,
  PlayerState,
  QuotaWindow,
  RepoRef,
  ReusablePrompt,
  ReusableRule,
  Run,
  Task,
  ThemeId,
  WorkflowView,
  WorkspaceProfile,
  CodeGraphStats,
  CodeIndexStatus,
  BuildingPlan,
  RoutePreview, RunningCommand,
  PublishPhase,
  PublishView,
} from '@hub/shared';

/** The publish card of a task: its last content, what it is doing now, or why there is none. */
export interface PublishEntry {
  view?: PublishView;
  phase?: PublishPhase;
  error?: Msg;
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = map;
  return rest;
}

/** Max output chunks kept per run in memory (the core keeps the full log). */
const OUTPUT_CAP = 4000;

export type PlanStyle = 'constellation' | 'floor';
const PLAN_STYLE_KEY = 'hub-ia:plan-style';
const loadPlanStyle = (): PlanStyle => (readKey(PLAN_STYLE_KEY) === 'floor' ? 'floor' : 'constellation');

export type ContextTab = 'memory' | 'prompts' | 'rules';

export type Section =
  | 'tasks'
  | 'canvas'
  | 'map'
  | 'workflows'
  | 'achievements'
  | 'context'
  | 'quotas'
  | 'worktrees'
  | 'prs'
  | 'settings';

export interface SwitchProposal {
  taskId: string;
  from: ModelRef;
  to: ModelRef;
  reason: string;
  /** Coded reason (`quota.switch.*`); render with describeMsg. */
  reasonMsg?: Msg;
  autoAt: number;
}

export interface Toast {
  id: number;
  kind: 'xp' | 'undo' | 'info' | 'warn' | 'error';
  /** Translated when painted (see uiText). */
  text: UiText;
  taskId?: string;
  actionLabel?: UiText;
  onAction?: () => void;
}

interface HubState {
  connected: 'connecting' | 'ws' | 'in-process';
  /** Desktop app only: orchestrator process status from the Tauri shell. */
  core?: CoreStatus;
  mode: 'live' | 'simulated';
  projectName: string;
  repoPath?: string;
  /** Open repositories in the Workspace (Fase 9.4). */
  repos: RepoRef[];
  /** Workspace profiles grouping repositories (Fase 13.2). */
  profiles: WorkspaceProfile[];
  currentBranch?: string;
  branches: string[];
  cliTools: CliToolStatus[];
  /** What this system cannot do yet. */
  unsupported: PlatformFeature[];
  detectedTestCommand?: string;
  defaultModel?: ModelRef;
  models: ModelRef[];
  /** Every OpenCode model, for Ajustes (ADR-0014). */
  opencodeCatalog: ModelRef[];
  runs: Run[];
  /** Live output per run id. */
  output: Record<string, string[]>;
  /** Task whose detail drawer is open. */
  openTaskId?: string;
  tasks: Task[];
  buildings: Building[];
  roads: CityRoad[];
  /** GitHub-style language breakdown for the entire active repository (Plan 4, Fase 10.1). */
  repoLanguages: LanguageSlice[];
  /** Active Impact X-Ray overlay (Plan 4, Fase 10.2). */
  cityImpact?: CityImpact;
  /** Plan 3 (City Drill-Down): active path inside buildings; [] = root city. */
  cityScope: string[];
  cityBreadcrumbs: CityBreadcrumb[];
  cityCustomized: boolean;
  quotas: QuotaWindow[];
  workflow?: WorkflowView;
  player: PlayerState;
  /** Fase 4: XP, achievements, goals and cosmetics. */
  game: GameView;
  /** "+120 XP" bubbles over buildings, removed after the animation. */
  celebrations: Celebration[];
  /** Live core only (Fase 2). */
  settings?: HubSettings;
  prices: ModelPrice[];
  forecasts: QuotaForecast[];
  /** What each priority-table row would pick now (`routing.preview`); replaced wholesale, never rebuilt in a selector. */
  routePreview: RoutePreview[];
  /** Last `local.test` answer (Settings > Local AI); replaced wholesale, never mutated. */
  localTest?: Extract<HubEvent, { t: 'local.testResult' }>;
  /** This computer (Settings > Local AI), from `machine.info` or the last test that carried it. */
  machine?: MachineInfo;
  /** Fase 3: flow library, flow executions and the editor draft. */
  flows: FlowEntry[];
  workflows: WorkflowView[];
  draft?: FlowDraft;
  /** Pending live command permission approvals (Plan 4, Fase 11.1). */
  pendingPermissions: PermissionRequest[];
  /** Safe commands suggested by "Generar flujo desde CLAUDE.md" (Plan 4, Fase 11.3). */
  suggestedCommands: string[];
  clearSuggestedCommands: () => void;
  /** Latest ticket import attempt (Jira / GitHub Issues / Linear, Fase 11.4). */
  ticketImport?: {
    loading: boolean;
    input: string;
    source?: 'topbar' | 'modal' | 'quick-capture';
    ticket?: ImportedTicket;
    error?: string;
    /** Coded error (Fase 18): render with describeMsg; `error` is its English fallback. */
    errorMsg?: Msg;
    /** The error is fixed in Settings · Integrations (decided by code). */
    needsSettings?: boolean;
    seq: number;
  };
  importTicket: (input: string, source?: 'topbar' | 'modal' | 'quick-capture') => void;
  clearTicketImport: () => void;
  generating: boolean;
  organizingCity: boolean;
  /** Task whose diff view is open, and the last diff received per task. */
  diffTaskId?: string;
  /** File the changes view starts on. */
  diffFile?: string;
  /** File shown in the preview: `data` is base64, undefined while it loads and null when it could not be read. */
  filePreview?: { taskId: string; file: string; changed: boolean; data?: string | null };
  diffs: Record<string, TaskDiff>;
  /** Fase 27: report screenshots by `runId/file`, base64; null when one could not be read. Kept only for the open drawer. */
  browserShots: Record<string, string | null>;
  /** Publish cards the core built, by task; gone once published or discarded. */
  publish: Record<string, PublishEntry>;
  /** Shell commands running now, by run. */
  runningCommands: Record<string, RunningCommand[]>;
  /** Fase 4: Arenas, the task whose Arena view is open and diffs per contender run. */
  arenas: ArenaView[];
  /** Worktrees screen (ADR-0016); undefined until listed. */
  worktrees?: WorktreeView[];
  /** Interactive GitHub PRs & CI panel (Plan 5, Fase 15). */
  prs: PrSummary[];
  prStateFilter: PrStateFilter;
  prViewerLogin?: string;
  prUpdatedAt?: string;
  prPollingMs?: number;
  prError?: PrPanelError;
  prLoading: boolean;
  prSelectedNumber?: number;
  prDetails: Record<number, PrDetail>;
  prDiffs: Record<number, FileDiff[]>;
  prDiffErrors: Record<number, UiText | undefined>;
  prDetailErrors: Record<number, UiText | undefined>;
  prCheckLogs: Record<string, { log: string; truncated: boolean; loading?: boolean; error?: UiText }>;
  prActionBusy?: string;
  /** Whether an open task drawer covers the right edge (side panel at its spot); false when full screen, minimized or dragged away. */
  drawerAtRight: boolean;
  /** Counts `error` events, so held buttons (useSendHold) can release when a command fails. */
  errorSeq: number;
  prLastAction?: { seq: number; action: string; number?: number; ok: boolean; message: UiText; url?: string };
  setPrStateFilter: (state: PrStateFilter) => void;
  selectPr: (number?: number) => void;
  loadPrDiff: (number: number) => void;
  loadPrCheckLog: (number: number, runId: string, checkName?: string) => void;
  /** GitHub profile cards (Phase 23), keyed by login as sent; cleared on a repo switch. */
  ghProfiles: Record<string, { profile?: GhProfile; error?: UiText; loading: boolean }>;
  /** Requests a profile once per login (again after an error); later `gh.profile` events (stale-while-revalidate) replace the entry. */
  loadGhProfile: (login: string, isBot?: boolean) => void;
  /** Similar previous work per task (Fase 5.3). */
  similar: Record<string, SimilarWork[]>;
  report?: WeeklyReport;
  memoryEntries: MemoryEntry[];
  /** Reusable prompts & rules library (Plan 5, Fase 16). */
  rules: ReusableRule[];
  prompts: ReusablePrompt[];
  contextTab: ContextTab;
  codeIndex?: CodeIndexStatus;
  codeGraphStats?: CodeGraphStats;
  /** Fase 17b: the map shows the 3D city or a building plan. */
  mapView: 'city' | 'plan';
  plan?: BuildingPlan;
  planModule?: string;
  planTaskId?: string;
  planError?: string;
  /** Buildings visited through doors, for «Volver». */
  planHistory: string[];
  /** Plan drawing style (§8.13), remembered in localStorage; constellation by default. */
  planStyle: PlanStyle;
  setPlanStyle: (style: PlanStyle) => void;
  openPlan: (module: string, opts?: { taskId?: string; viaDoor?: boolean }) => void;
  backPlan: () => void;
  closePlan: () => void;
  clearPlanTask: () => void;
  /** Rule or prompt to select when opening its tab (⌘K, "Nueva regla"). */
  selectedLibraryId?: string;
  setContextTab: (tab: ContextTab, selectedId?: string) => void;
  contextMd: string;
  docCandidates?: DocCandidate[];
  memoryFilterModule?: string;
  memorySelectedId?: string;
  paletteOpen: boolean;
  setPaletteOpen: (open: boolean) => void;
  /** Doctor & Onboarding modal state (Plan 4, Fase 14.3). */
  doctorOpen: boolean;
  doctorTab: 'doctor' | 'onboarding';
  doctorReport?: DoctorReport;
  doctorLoading: boolean;
  openDoctor: (tab?: 'doctor' | 'onboarding') => void;
  closeDoctor: () => void;
  runDoctor: () => void;
  theme: ThemeId;
  setTheme: (theme: ThemeId) => void;
  arenaTaskId?: string;
  arenaDiffs: Record<string, TaskDiff>;
  openArena: (taskId?: string) => void;

  section: Section;
  selectedModule?: string;
  proposal?: SwitchProposal;
  toasts: Toast[];
  send: (cmd: HubCommand) => void;

  setSection: (s: Section) => void;
  settingsSection: SettingsSection;
  openSettings: (section?: SettingsSection) => void;
  selectModule: (m?: string) => void;
  enterCity: (scope: string[]) => void;
  openTask: (id?: string) => void;
  dismissToast: (id: number) => void;
  showToast: (t: Omit<Toast, 'id'>) => void;
  setDraft: (d?: FlowDraft) => void;
  openDiff: (taskId?: string, file?: string) => void;
  /** `changed`: the task changed it, so the preview offers its changes. */
  openPreview: (taskId: string, file: string, changed?: boolean) => void;
  closePreview: () => void;
  openMemory: (opts?: { module?: string; entryId?: string }) => void;
  apply: (e: HubEvent) => void;

  /** Getting-started checklist (Lumi's panel). Replaced only when an item is added or dismissed. */
  checklist: ChecklistState;
  /** False until the first snapshot: what it already satisfies is marked without a celebration. */
  checklistSynced: boolean;
  cliSynced: boolean;
  dismissChecklist: () => void;
  lumiBubbles: BubbleQueue;
  lumiFlash?: { mood: 'success' | 'error'; until: number };
  /** Last 5 bubbles shown, newest first. */
  lumiHistory: LumiBubble[];
  lumiTick: (now: number) => void;
  lumiHover: (on: boolean, now: number) => void;
  lumiOpenTarget: (b: LumiBubble) => void;
  /** "Send to an agent" on the current bubble: sends `automation.fix` and holds the bubble until the result. */
  lumiSendFix: (b: LumiBubble) => void;
  /** Fixes the automatic mode sent an agent to lately: their error bubbles are not offered again. */
  lumiLaunched: CoveredFix[];
  /** Last known mergeable state per PR (UNKNOWN skipped), for the "newly conflicting" bubble. */
  lumiMergeable: KnownMergeable;
  lumiDismiss: () => void;
  /**
   * Lumi says the current section's most important sentence (Fase 22 §2), once per key and session, filtered by
   * `lumiChatter`. Called on entering a section and after the events that can change its summary; never on a timer.
   */
  maybeSayScreen: () => void;
  /**
   * On the PRs screen, Lumi says what matters about the open PR (CI failed, conflict, ready; running when chatty), once
   * per PR state, remembered across restarts. Called on selecting a PR and after pr.listed / pr.detailed.
   */
  maybeSayPr: () => void;
  /** Task ids whose model switch was undone (newest first, max 5): the panel hides their Undo. */
  lumiUndone: string[];
  /** Corner Lumi floats in and whether it is collapsed to a small bubble; remembered in localStorage. */
  lumiDock: LumiDock;
  setLumiDock: (d: LumiDock) => void;
  /** First-install welcome (Task 10) is on screen; Lumi stays hidden meanwhile. */
  welcomeOpen: boolean;
  setWelcomeOpen: (b: boolean) => void;
  /** Path of the repo the welcome just asked to add: its first snapshot is explored even on the very first run. */
  pendingExplore?: string;
  /** Set while the city reveals a repo seen for the first time; the buildings rise one by one. */
  exploring?: { repo: string; startedAt: number };
  /** Repo to reveal once the welcome closes (its snapshot arrived while the welcome covered the city). */
  exploreAfterWelcome?: string;
  /** Repo whose starter card (first task / flow / ticket) is on offer. */
  starterFor?: string;
  dismissStarter: () => void;
}

export interface Celebration {
  id: number;
  module: string;
  amount: number;
  /** XP kind from the core (`flow_done`, …); labelled with `xp.<kind>`. */
  kind?: string;
  /** Core's Spanish fallback, for a core that sends no kind. */
  label: string;
}

/** The flow being edited in Flujos / Canvas (a plain object: it may be invalid while editing). */
export interface FlowDraft {
  /** Slug of the saved file it came from (renames replace it). */
  previousSlug?: string;
  /** Library key of the built-in template it came from (its name may be localized). */
  templateSlug?: string;
  origin: 'template' | 'saved' | 'new' | 'generated';
  flow: Record<string, any>;
  dirty: boolean;
}

const OPEN_FLOW = new Set(['running', 'paused']);

let toastSeq = 0;
let lumiSeq = 0;
/** Screen-summary keys Lumi already said this session (Fase 22 §2); cleared on a repo switch. */
const screenSaid = new Set<string>();
/** Tests only: forget what was said. */
export const resetScreenSaid = (): void => screenSaid.clear();
/** PR states Lumi already spoke about (localStorage, read on first use). */
let prSaid: PrSaid | undefined;
/** Tests only: a fresh cache over this storage (a "restart"). */
export const resetPrSaid = (storage?: Pick<Storage, 'getItem' | 'setItem'>): void => {
  prSaid = prSaidCache(storage);
};
let exploreTimer: ReturnType<typeof setTimeout> | undefined;
function startExploring(repo: string): void {
  clearTimeout(exploreTimer);
  useHub.setState({ exploring: { repo, startedAt: Date.now() } });
  exploreTimer = setTimeout(() => useHub.setState({ exploring: undefined }), REVEAL_MS + 800);
}

/**
 * Buffers high-frequency `run.output` chunks and flushes them once per frame so
 * live agent streaming doesn't allocate O(N * OUTPUT_CAP) arrays or trigger
 * hundreds of synchronous React renders per second.
 */
const pendingOutput = new Map<string, string[]>();
let flushScheduled = false;

function scheduleOutputFlush(flush: () => void) {
  if (flushScheduled) return;
  flushScheduled = true;
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(flush);
  } else {
    setTimeout(flush, 16);
  }
}

/** YAML from the core is already valid; parse it into a plain object for the editor. */
function parseYamlObject(text: string): Record<string, any> {
  return (parse(text) as Record<string, any>) ?? {};
}

export const useHub = create<HubState>((set, get) => ({
  connected: 'connecting',
  mode: 'simulated',
  models: [],
  opencodeCatalog: [],
  runs: [],
  output: {},
  projectName: '',
  repos: [],
  profiles: [],
  branches: [],
  cliTools: [],
  unsupported: [],
  tasks: [],
  buildings: [],
  roads: [],
  repoLanguages: [],
  cityImpact: undefined,
  cityScope: [],
  cityBreadcrumbs: [],
  cityCustomized: false,
  game: emptyGame({ xp: 0, level: 1, streakDays: 0 }),
  celebrations: [],
  quotas: [],
  prices: [],
  forecasts: [],
  routePreview: [],
  checklist: readChecklist(),
  checklistSynced: false,
  cliSynced: false,
  dismissChecklist: () => {
    const checklist = { ...get().checklist, dismissed: true };
    writeChecklist(checklist);
    set({ checklist });
  },
  lumiBubbles: { queue: [] },
  lumiHistory: [],
  lumiLaunched: [],
  lumiMergeable: {},
  lumiUndone: [],
  lumiDock: readLumiDock(),
  welcomeOpen: false,
  setWelcomeOpen: (welcomeOpen) => {
    const g = get();
    const repo = g.exploreAfterWelcome;
    if (welcomeOpen || repo === undefined) return set({ welcomeOpen });
    set({ welcomeOpen, exploreAfterWelcome: undefined });
    if (repo === g.repoPath && g.section === 'map') startExploring(repo);
  },
  setLumiDock: (lumiDock) => {
    writeLumiDock(lumiDock);
    set({ lumiDock });
  },
  flows: [],
  workflows: [],
  pendingPermissions: [],
  suggestedCommands: [],
  clearSuggestedCommands: () => set({ suggestedCommands: [] }),
  ticketImport: undefined,
  importTicket: (input, source) => {
    const seq = (get().ticketImport?.seq ?? 0) + 1;
    set({ ticketImport: { loading: true, input, source, seq } });
    get().send({ c: 'ticket.import', input });
  },
  clearTicketImport: () => set({ ticketImport: undefined }),
  generating: false,
  organizingCity: false,
  diffs: {},
  browserShots: {},
  publish: {},
  runningCommands: {},
  arenas: [],
  arenaDiffs: {},
  prs: [],
  prStateFilter: 'open',
  prLoading: false,
  prDetails: {},
  prDiffs: {},
  prDiffErrors: {},
  prDetailErrors: {},
  prCheckLogs: {},
  errorSeq: 0,
  drawerAtRight: drawerAtRight(readDrawerLayout()),
  setPrStateFilter: (state) => {
    set({ prStateFilter: state, prLoading: true });
    get().send({ c: 'pr.list', state, force: true });
  },
  selectPr: (number) => {
    if (number !== undefined && get().prDetailErrors[number]) {
      set((s) => ({
        prSelectedNumber: number,
        prDetailErrors: { ...s.prDetailErrors, [number]: undefined },
      }));
    } else {
      set({ prSelectedNumber: number });
    }
    if (number !== undefined) {
      get().send({ c: 'pr.detail', number });
      get().maybeSayPr();
    }
  },
  loadPrDiff: (number) => {
    if (get().prDiffErrors[number]) {
      set((s) => ({
        prDiffErrors: { ...s.prDiffErrors, [number]: undefined },
      }));
    }
    get().send({ c: 'pr.diff', number });
  },
  loadPrCheckLog: (number, runId, checkName) => {
    const key = `${number}:${runId}`;
    const prev = get().prCheckLogs[key];
    set({
      prCheckLogs: {
        ...get().prCheckLogs,
        [key]: { log: prev?.log ?? '', truncated: prev?.truncated ?? false, loading: true, error: undefined },
      },
    });
    get().send({ c: 'pr.checkLog', number, runId, checkName });
  },
  ghProfiles: {},
  loadGhProfile: (login, isBot) => {
    const cur = get().ghProfiles[login];
    if (cur && !cur.error) return; // loaded or loading; a failed entry is retried
    set((s) => ({ ghProfiles: { ...s.ghProfiles, [login]: { profile: cur?.profile, loading: true } } }));
    get().send({ c: 'gh.profile', login, isBot });
  },
  player: { xp: 0, level: 1, streakDays: 0 },
  section: 'map',
  settingsSection: readSettingsSection(),
  mapView: 'city',
  planHistory: [],
  planStyle: loadPlanStyle(),
  setPlanStyle: (planStyle) => {
    set({ planStyle });
    writeKey(PLAN_STYLE_KEY, planStyle);
  },
  similar: {},
  memoryEntries: [],
  rules: [],
  prompts: [],
  contextTab: 'memory',
  setContextTab: (contextTab, selectedLibraryId) => set({ contextTab, selectedLibraryId }),
  contextMd: '',
  paletteOpen: false,
  setPaletteOpen: (paletteOpen) => set({ paletteOpen }),
  doctorOpen: false,
  doctorTab: 'doctor',
  doctorReport: undefined,
  doctorLoading: false,
  openDoctor: (tab = 'doctor') => {
    set({ doctorOpen: true, doctorTab: tab });
    if (get().mode === 'live' && !get().doctorReport && !get().doctorLoading) {
      set({ doctorLoading: true });
      get().send({ c: 'doctor.run' });
    }
  },
  closeDoctor: () => set({ doctorOpen: false }),
  runDoctor: () => {
    if (get().mode !== 'live') return;
    set({ doctorLoading: true });
    get().send({ c: 'doctor.run' });
  },
  theme: loadSavedTheme(),
  setTheme: (theme) => {
    applyTheme(theme);
    set({ theme });
    if (get().mode === 'live') get().send({ c: 'settings.update', patch: { theme } });
  },
  toasts: [],
  send: () => {},

  setSection: (section) => {
    set(get().exploring && section !== 'map' ? { section, exploring: undefined } : { section });
    get().maybeSayScreen();
  },
  dismissStarter: () => set({ starterFor: undefined }),
  openSettings: (section) => {
    const next = section ?? get().settingsSection;
    writeSettingsSection(next);
    set({ section: 'settings', settingsSection: next });
  },
  selectModule: (selectedModule) => set({ selectedModule }),
  enterCity: (scope) => {
    set({ selectedModule: undefined });
    get().send({ c: 'city.enter', scope });
  },
  openTask: (openTaskId) => {
    // Screenshots are large: another task, or closing the drawer, drops them.
    set({ openTaskId, ...(openTaskId !== get().openTaskId ? { browserShots: {} } : {}) });
    const task = get().tasks.find((t) => t.id === openTaskId);
    if (task && task.module !== '—') set({ selectedModule: task.module });
    // Fetch the full log of the latest run once, the live stream appends to it.
    const run = get().runs.find((r) => r.taskId === openTaskId);
    if (run && !get().output[run.id]) get().send({ c: 'run.backlog', runId: run.id });
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
  showToast: (toast) => set({ toasts: [...get().toasts, { ...toast, id: ++toastSeq }] }),
  setDraft: (draft) => set({ draft }),
  openArena: (arenaTaskId) => set({ arenaTaskId }),
  openPreview: (taskId, file, changed = false) => {
    set({ filePreview: { taskId, file, changed } });
    get().send({ c: 'task.file', taskId, file });
  },
  closePreview: () => set({ filePreview: undefined }),
  openDiff: (diffTaskId, diffFile) => {
    set({ diffTaskId, diffFile });
    if (diffTaskId) get().send({ c: 'task.diff', taskId: diffTaskId });
  },
  openPlan: (module, opts = {}) => {
    const s = get();
    const planHistory = opts.viaDoor && s.planModule ? [...s.planHistory, s.planModule] : opts.viaDoor ? s.planHistory : [];
    const planTaskId = opts.viaDoor ? s.planTaskId : opts.taskId;
    set({
      section: 'map',
      mapView: 'plan',
      planModule: module,
      planTaskId,
      planHistory,
      planError: undefined,
      plan: s.plan?.module === module && s.planTaskId === planTaskId ? s.plan : undefined,
    });
    s.send({ c: 'codeGraph.plan', module, ...(planTaskId ? { taskId: planTaskId } : {}) });
  },
  backPlan: () => {
    const s = get();
    const prev = s.planHistory.at(-1);
    if (!prev) return s.closePlan();
    set({ planHistory: s.planHistory.slice(0, -1), planModule: prev, plan: undefined, planError: undefined });
    s.send({ c: 'codeGraph.plan', module: prev, ...(s.planTaskId ? { taskId: s.planTaskId } : {}) });
  },
  clearPlanTask: () => {
    const s = get();
    if (!s.planModule) return;
    set({ planTaskId: undefined });
    s.send({ c: 'codeGraph.plan', module: s.planModule });
  },
  closePlan: () => set({ mapView: 'city', plan: undefined, planModule: undefined, planTaskId: undefined, planError: undefined, planHistory: [] }),
  openMemory: (opts) =>
    set({
      section: 'context',
      memoryFilterModule: opts?.module,
      memorySelectedId: opts?.entryId,
    }),

  lumiTick: (now) => {
    const before = get().lumiBubbles;
    const next = tick(before, now);
    if (next === before) return;
    const shown = next.current && next.current !== before.current ? next.current : undefined;
    set({
      lumiBubbles: next,
      ...(shown ? { lumiHistory: [shown, ...get().lumiHistory].slice(0, 5) } : {}),
      ...(shown && (shown.mood === 'success' || shown.mood === 'error') ? { lumiFlash: { mood: shown.mood, until: now + LUMI_FLASH_MS } } : {}),
    });
  },
  lumiHover: (on, now) => {
    const before = get().lumiBubbles;
    const next = on ? pause(before, now) : resume(before, now);
    if (next !== before) set({ lumiBubbles: next });
  },
  lumiOpenTarget: (b) => {
    if (b.target?.type === 'task') get().openTask(b.target.taskId);
    else if (b.target?.type === 'pr') {
      get().setSection('prs');
      get().selectPr(b.target.number);
    } else if (b.target?.type === 'quotas') get().setSection('quotas');
  },

  lumiSendFix: (b) => {
    if (!b.action || b.action.state === 'sending') return;
    const fix = b.action.fix;
    set({ lumiBubbles: setFixState(get().lumiBubbles, b.id, 'sending', Date.now()) });
    try {
      get().send({ c: 'automation.fix', fix });
    } catch {
      set({ lumiBubbles: setFixState(get().lumiBubbles, b.id, 'failed', Date.now(), { key: 'lumi.fix.sendFailed' }) });
    }
  },

  lumiDismiss: () => {
    const before = get().lumiBubbles;
    const next = dismiss(before);
    if (next !== before) set({ lumiBubbles: next });
  },

  maybeSayScreen: () => {
    const s = get();
    // Lumi is off or hidden behind the welcome, or still narrating the first visit: nothing is said (nor marked).
    if (s.settings?.mascot === false || s.welcomeOpen || hasExploreBubble(s.lumiBubbles)) return;
    const snap = summarySnapshot(s.section, s);
    const sum = snap && screenSummary(s.section, snap);
    if (!sum || screenSaid.has(sum.key) || !chatterAllows(s.settings?.lumiChatter, sum.level)) return;
    // Marked even when an error bubble for the same fix, or an error event bubble of the same family, is already
    // there: that bubble said it (a plural CI or failed-task event bubble has no fix to compare).
    screenSaid.add(sum.key);
    if (sum.level === 'error' && s.section === 'tasks' && hasErrorOfFamily(s.lumiBubbles, 'tasks')) return;
    const now = Date.now();
    const b: LumiBubble = { id: ++lumiSeq, at: now, kind: 'screen', mood: sum.mood, text: sum.text, ...(sum.target ? { target: sum.target } : {}), ...(sum.action ? { action: sum.action } : {}) };
    const next = placeBubble(s.lumiBubbles, b, now, undefined, s.lumiLaunched);
    if (next !== s.lumiBubbles) set({ lumiBubbles: next });
  },

  maybeSayPr: () => {
    const s = get();
    const n = s.prSelectedNumber;
    if (s.section !== 'prs' || n === undefined) return;
    // Same skips as the screen summary: none of them marks the state as said.
    if (s.settings?.mascot === false || s.welcomeOpen || hasExploreBubble(s.lumiBubbles)) return;
    const pr = s.prs.find((p) => p.number === n) ?? s.prDetails[n];
    const sum = pr && prOpenSummary(pr);
    if (!pr || !sum || !chatterAllows(s.settings?.lumiChatter, sum.level)) return;
    const key = prOpenKey(s.repoPath ?? '', pr, sum);
    const said = (prSaid ??= prSaidCache());
    if (said.has(key)) return;
    said.add(key);
    const now = Date.now();
    // An error bubble for the same fix (or a recent automatic launch) already told the user: marked, not repeated.
    if (sum.action && hasFixBubble(s.lumiBubbles, sum.action.fix, s.lumiLaunched, now)) return;
    const b: LumiBubble = { id: ++lumiSeq, at: now, kind: 'screen', mood: sum.mood, text: sum.text, ...(sum.target ? { target: sum.target } : {}), ...(sum.action ? { action: sum.action } : {}) };
    set({ lumiBubbles: enqueue(s.lumiBubbles, b) });
  },

  apply: (e) => {
    const flushOutput = () => {
      flushScheduled = false;
      if (pendingOutput.size === 0) return;
      const prevMap = get().output;
      const nextMap: Record<string, string[]> = { ...prevMap };
      for (const [runId, batch] of pendingOutput) {
        const prev = prevMap[runId] ?? [];
        const combined =
          prev.length + batch.length > OUTPUT_CAP
            ? [...prev.slice(-(OUTPUT_CAP - batch.length)), ...batch]
            : [...prev, ...batch];
        nextMap[runId] = combined;
      }
      pendingOutput.clear();
      set({ output: nextMap });
    };

    const pushToast = (t: Omit<Toast, 'id'>) => {
      const toast = { ...t, id: ++toastSeq };
      set({ toasts: [...get().toasts, toast] });
      return toast.id;
    };

    // Computed before the switch mutates state: the CI and sleeping rules compare against the previous state.
    const mascotOn = get().settings?.mascot !== false;
    const bubble =
      mascotOn && LUMI_EVENT_TYPES.has(e.t)
      ? bubbleFor(e, {
          tasks: get().tasks,
          prevPrs: get().prs,
          prevExhausted: allChainsExhausted(get().routePreview),
          proposal: get().proposal,
          prefs: get().settings?.notifications,
          runs: get().runs,
          repoPath: get().repoPath,
          mergeable: get().lumiMergeable,
          onPrs: get().section === 'prs',
        })
      : undefined;
    // A bubble that replaced the current one in place is shown now: record it and flash like lumiTick does.
    const shownNow = (b: LumiBubble | undefined, now: number) =>
      b
        ? {
            lumiHistory: [b, ...get().lumiHistory].slice(0, 5),
            ...(b.mood === 'success' || b.mood === 'error' ? { lumiFlash: { mood: b.mood, until: now + LUMI_FLASH_MS } } : {}),
          }
        : {};
    if (bubble) {
      const now = Date.now();
      const before = get().lumiBubbles;
      const full: LumiBubble = { ...bubble, id: ++lumiSeq, at: now };
      // An automatic launch takes the place of the error bubble it answers, so the error is not offered twice.
      const replaces = e.t === 'automation.launched' ? e.fix : undefined;
      const next = placeBubble(before, full, now, replaces, get().lumiLaunched);
      set({ lumiBubbles: next, ...shownNow(next.current === full && before.current !== full ? full : undefined, now) });
    }
    // Remembered even without a bubble (preference off): its error, if it shows up later, is not offered.
    if (mascotOn && e.t === 'automation.launched' && !(e.repoPath && get().repoPath && e.repoPath !== get().repoPath)) {
      set({ lumiLaunched: coverFix(get().lumiLaunched, e.fix, Date.now()) });
    }
    if (mascotOn && e.t === 'automation.result' && !e.auto) {
      const now = Date.now();
      const { queue, shown } = applyFixResult(get().lumiBubbles, e, now, ++lumiSeq, get().settings?.notifications);
      if (queue !== get().lumiBubbles) set({ lumiBubbles: queue, ...shownNow(shown, now) });
    }

    // Read before the switch mutates state; the checklist itself runs after it, so a cheer queues behind the narration.
    const prevRules = get().rules.length;

    switch (e.t) {
      case 'snapshot': {
        pendingOutput.clear();
        flushScheduled = false;
        const s = e.snapshot;
        const switchedRepo = Boolean(get().repoPath && s.repoPath && get().repoPath !== s.repoPath);
        if (switchedRepo) screenSaid.clear();
        if (isThemeId(s.settings?.theme) && s.settings.theme !== get().theme) {
          applyTheme(s.settings.theme);
        }
        set({
          mode: s.mode,
          ...(isThemeId(s.settings?.theme) ? { theme: s.settings.theme } : {}),
          models: s.models,
          opencodeCatalog: s.opencodeCatalog ?? [],
          runs: s.runs,
          projectName: s.projectName,
          repoPath: s.repoPath,
          repos: s.repos ?? [],
          profiles: s.profiles ?? [],
          currentBranch: s.currentBranch,
          branches: s.branches ?? [],
          ...(s.cliTools ? { cliTools: s.cliTools } : {}),
          unsupported: s.unsupported ?? [],
          detectedTestCommand: s.detectedTestCommand,
          defaultModel: s.defaultModel,
          tasks: s.tasks,
          buildings: s.buildings,
          roads: s.roads ?? [],
          repoLanguages: s.repoLanguages ?? [],
          cityImpact: undefined,
          cityScope: [],
          cityBreadcrumbs: [],
          cityCustomized: false,
          quotas: s.quotas,
          workflow: s.workflow,
          player: s.player,
          game: s.game ?? emptyGame(s.player),
          arenas: s.arenas ?? [],
          pendingPermissions: s.pendingPermissions ?? [],
          settings: s.settings,
          prices: s.prices ?? [],
          forecasts: s.forecasts ?? [],
          flows: s.flows ?? [],
          workflows: s.workflows ?? [],
          rules: s.rules ?? [],
          prompts: s.prompts ?? [],
          codeIndex: s.codeIndex,
          selectedModule: switchedRepo ? s.workflow?.module : (get().selectedModule ?? s.workflow?.module),
          // A new snapshot may come from another project: drop stale UI state.
          openTaskId: s.tasks.some((t) => t.id === get().openTaskId) ? get().openTaskId : undefined,
          proposal: undefined,
          prActionBusy: undefined,
          prLoading: false,
          ...(switchedRepo
            ? {
                lumiLaunched: [],
                lumiMergeable: {},
                output: {},
                diffs: {},
                browserShots: {},
                publish: {},
                arenaDiffs: {},
                diffTaskId: undefined,
                diffFile: undefined,
                runningCommands: {},
                filePreview: undefined,
                arenaTaskId: undefined,
                worktrees: undefined,
                similar: {},
                codeGraphStats: undefined,
                mapView: 'city',
                plan: undefined,
                planModule: undefined,
                planTaskId: undefined,
                planError: undefined,
                planHistory: [],
                memoryEntries: [],
                contextMd: '',
                docCandidates: undefined,
                memoryFilterModule: undefined,
                memorySelectedId: undefined,
                draft: undefined,
                suggestedCommands: [],
                ticketImport: undefined,
                generating: false,
                organizingCity: false,
                doctorReport: undefined,
                doctorLoading: false,
                prs: [],
                prStateFilter: 'open',
                prViewerLogin: undefined,
                prUpdatedAt: undefined,
                prPollingMs: undefined,
                prError: undefined,
                prSelectedNumber: undefined,
                prDetails: {},
                prDiffs: {},
                prDiffErrors: {},
                prDetailErrors: {},
                prCheckLogs: {},
                prLastAction: undefined,
                ghProfiles: {},
              }
            : {}),
        });
        if (s.mode === 'live' && s.repoPath) {
          const repo = s.repoPath;
          const norm = (p: string | undefined) => p?.replace(/[\\/]+$/, '');
          const pending = norm(get().pendingExplore);
          // First run: every repo already on disk counts as seen, except the one the welcome just added.
          seedSeenRepos((s.repos ?? []).map((r) => r.path).filter((p) => norm(p) !== pending));
          // Consumed by the first live snapshot after the welcome's add, matching or not, so a failed add never leaves it stuck.
          if (pending !== undefined) set({ pendingExplore: undefined });
          // Exploration belongs to one repo: moving to another one stops it.
          if (switchedRepo && get().exploring && get().exploring?.repo !== repo) {
            clearTimeout(exploreTimer);
            set({ exploring: undefined });
          }
          if (!readSeenRepos()?.includes(repo) && s.buildings.length > 0) {
            markRepoSeen(repo);
            // The snapshot carries the setting: the pre-switch `mascotOn` still reflects the previous state.
            if (s.settings?.mascot !== false) {
              // The reveal only runs while the city is on screen; the bubbles and the card show anyway.
              // Behind the welcome nobody would see it: wait until it closes.
              if (get().welcomeOpen) set({ exploreAfterWelcome: repo });
              else if (get().section === 'map') startExploring(repo);
              const texts = exploreBubbles({ projectName: s.projectName, buildings: s.buildings, repoLanguages: s.repoLanguages, detectedTestCommand: s.detectedTestCommand });
              let q = get().lumiBubbles;
              texts.forEach((text, i) => {
                q = enqueue(q, { id: ++lumiSeq, at: Date.now(), kind: 'explore', mood: i === texts.length - 1 ? 'success' : 'working', text });
              });
              set({ lumiBubbles: q });
            }
            if (s.tasks.length === 0) set({ starterFor: repo });
          }
        }
        break;
      }
      case 'task.created':
        set({ tasks: [...get().tasks, e.task], ...(get().starterFor ? { starterFor: undefined } : {}) });
        break;
      case 'run.started':
      case 'run.updated': {
        if (pendingOutput.has(e.run.id)) flushOutput();
        const rest = get().runs.filter((r) => r.id !== e.run.id);
        set({ runs: [e.run, ...rest].sort((a, b) => b.startedAt.localeCompare(a.startedAt)) });
        break;
      }
      case 'run.backlog': {
        pendingOutput.delete(e.runId);
        set({ output: { ...get().output, [e.runId]: e.chunks.slice(-OUTPUT_CAP) } });
        break;
      }
      case 'run.commands':
        set({ runningCommands: { ...get().runningCommands, [e.runId]: e.commands } });
        break;
      case 'run.output': {
        let queue = pendingOutput.get(e.runId);
        if (!queue) {
          queue = [];
          pendingOutput.set(e.runId, queue);
        }
        queue.push(e.chunk);
        scheduleOutputFlush(flushOutput);
        break;
      }
      case 'handoff.written':
        pushToast({ kind: 'info', text: { key: 'toasts.handoffReady' } });
        break;
      case 'error':
        set({ generating: false, organizingCity: false, prLoading: false, prActionBusy: undefined, errorSeq: get().errorSeq + 1 });
        pushToast({ kind: 'error', text: { msg: e.msg, fallback: e.msg.message } });
        break;
      case 'notice': {
        // Forwarded notices name their source repo; the `[repo] ` prefix is added here, never translated.
        const coded: UiText = { msg: e.msg, fallback: e.msg.message };
        const shown: UiText = e.repo ? [`[${e.repo}] `, coded] : coded;
        if (!bubble) pushToast({ kind: e.tone === 'warn' ? 'warn' : 'info', text: shown });
        const text = uiText(shown);
        const code = e.msg.code;
        if (code === 'tests.failed') notifySystem('testsFailed', t('toasts.testsFailedTitle'), text);
        else if (code === 'pr.flowApplied' || code === 'ci.flowApplied')
          notifySystem('prOrCi', t('toasts.githubActivityTitle'), text);
        break;
      }
      case 'flows.updated':
        set({ flows: e.flows });
        break;
      case 'flow.generated':
        set({
          generating: false,
          organizingCity: false,
          draft: { origin: 'generated', flow: parseYamlObject(e.yaml), dirty: true },
          suggestedCommands: e.suggestedCommands ?? [],
        });
        {
          const toast = (warnings: string) =>
            pushToast({
              kind: warnings ? 'warn' : 'info',
              text: [
                e.source
                  ? { key: 'toasts.flowGeneratedFrom', params: { source: e.source, model: e.model } }
                  : { key: 'toasts.flowGenerated', params: { model: e.model } },
                warnings ? { key: 'toasts.warningsSuffix', params: { warnings } } : '',
              ],
            });
          const issues = e.issues;
          if (issues?.length) {
            // Loaded on demand: `@hub/workflows` brings zod, which must stay out of the entry chunk.
            void import('@hub/workflows').then(
              (w) => toast(flowIssueList(issues, w.issuePathLabel, intlLocale())),
              () => toast(e.warnings.join('; ')),
            );
          } else toast(e.warnings.join('; '));
        }
        break;
      case 'permission.requested':
        set((s) => ({
          pendingPermissions: [...s.pendingPermissions.filter((p) => p.id !== e.request.id), e.request],
        }));
        notifySystem('approvalPending', t('toasts.permissionTitle'), t('toasts.permissionBody', { title: e.request.taskTitle, command: e.request.command }), {
          sound: 'permissionRequested',
          action: { type: 'permission', taskId: e.request.taskId },
        });
        break;
      case 'permission.resolved':
        set((s) => ({
          pendingPermissions: s.pendingPermissions.filter((p) => p.id !== e.requestId),
        }));
        break;
      case 'ticket.imported':
        set((s) => ({
          ticketImport: {
            loading: false,
            input: e.input,
            source: s.ticketImport?.source,
            ticket: e.ticket,
            error: e.error,
            errorMsg: e.errorMsg,
            needsSettings: ticketNeedsSettings(e.errorMsg),
            seq: (s.ticketImport?.seq ?? 0) + 1,
          },
        }));
        if (e.error) pushToast({ kind: 'warn', text: { msg: e.errorMsg, fallback: e.error } });
        break;
      case 'shell.opened':
      case 'shell.output':
      case 'shell.closed':
        emitShellEvent(e);
        break;
      case 'workspace.profiles':
        set({ profiles: e.profiles, repos: e.repos });
        break;
      case 'codeIndex.updated':
        {
          const s = get();
          const prev = s.codeIndex;
          set({ codeIndex: e.status });
          const finished = prev?.state === 'indexing' || prev?.indexedAt !== e.status.indexedAt;
          if (s.mapView === 'plan' && s.planModule && e.status.state === 'idle' && finished) {
            s.send({ c: 'codeGraph.plan', module: s.planModule, ...(s.planTaskId ? { taskId: s.planTaskId } : {}) });
          }
        }
        break;
      case 'codeGraph.plan':
        {
          const s = get();
          if (e.plan.module !== s.planModule) break;
          if (e.plan.task?.id === s.planTaskId) set({ plan: e.plan, planError: undefined });
          else if (s.planTaskId && !e.plan.task) set({ plan: e.plan, planError: undefined, planTaskId: undefined });
        }
        break;
      case 'codeGraph.planError':
        if (e.module === get().planModule) set({ planError: e.error });
        break;
      case 'codeGraph.stats':
        set({ codeGraphStats: e.stats });
        break;
      case 'library.updated':
        set({ rules: e.rules, prompts: e.prompts });
        break;
      case 'task.diff':
        set({ diffs: { ...get().diffs, [e.diff.taskId]: e.diff } });
        break;
      case 'task.file': {
        const p = get().filePreview;
        if (p?.taskId === e.taskId && p.file === e.file) set({ filePreview: { ...p, data: e.data ?? null } });
        break;
      }
      case 'browser.shot':
        set({ browserShots: { ...get().browserShots, [`${e.runId}/${e.file}`]: e.data ?? null } });
        break;
      case 'publish.view':
        // Neither a card nor an error: it was discarded.
        if (!e.view && !e.error) set({ publish: without(get().publish, e.taskId) });
        else set({ publish: { ...get().publish, [e.taskId]: { view: e.view, phase: e.view?.phase, error: e.error } } });
        break;
      case 'publish.phase':
        set({ publish: { ...get().publish, [e.taskId]: { ...get().publish[e.taskId], phase: e.phase } } });
        break;
      case 'publish.done':
        set({ publish: without(get().publish, e.taskId) });
        break;
      case 'git.branches':
        set({ currentBranch: e.current, branches: e.branches });
        break;
      case 'cli.status':
        set({ cliTools: e.tools });
        break;
      case 'doctor.report':
        set({ doctorReport: e.report, doctorLoading: false });
        break;
      case 'pr.listed': {
        const prevSelected = get().prSelectedNumber;
        const stillExists = prevSelected !== undefined && e.prs.some((p) => p.number === prevSelected);
        const nextSelected = stillExists
          ? prevSelected
          : get().section === 'prs'
            ? e.prs[0]?.number
            : undefined;
        set({
          prs: e.prs,
          prStateFilter: e.state,
          prViewerLogin: e.viewerLogin ?? get().prViewerLogin,
          prUpdatedAt: e.updatedAt,
          prPollingMs: e.pollingMs,
          prError: e.error,
          prLoading: false,
          prSelectedNumber: nextSelected,
          lumiMergeable: knownMergeable(get().lumiMergeable, e.prs),
        });
        break;
      }
      case 'pr.detailed': {
        const {
          body: _body,
          reviews: _reviews,
          comments: _comments,
          reviewThreads: _reviewThreads,
          commits: _commits,
          files: _files,
          ...summary
        } = e.detail;
        const prevPrs = get().prs;
        const idx = prevPrs.findIndex((p) => p.number === e.detail.number);
        const nextPrs = idx >= 0 ? prevPrs.map((p, i) => (i === idx ? { ...p, ...summary } : p)) : prevPrs;
        set((s) => ({
          prs: nextPrs,
          prDetails: { ...s.prDetails, [e.detail.number]: e.detail },
          prDetailErrors: s.prDetailErrors[e.detail.number]
            ? { ...s.prDetailErrors, [e.detail.number]: undefined }
            : s.prDetailErrors,
          prUpdatedAt: e.updatedAt,
          lumiMergeable: knownMergeable(s.lumiMergeable, [e.detail]),
        }));
        break;
      }
      case 'pr.detailError':
        set((s) => ({
          prDetailErrors: { ...s.prDetailErrors, [e.number]: { msg: e.msg, fallback: e.msg.message } },
        }));
        break;
      case 'pr.diff':
        if (e.error) {
          set((s) => ({
            prDiffErrors: { ...s.prDiffErrors, [e.number]: { msg: e.msg, fallback: e.error ?? '' } },
          }));
        } else {
          set((s) => ({
            prDiffs: { ...s.prDiffs, [e.number]: e.files },
            prDiffErrors: s.prDiffErrors[e.number] ? { ...s.prDiffErrors, [e.number]: undefined } : s.prDiffErrors,
          }));
        }
        break;
      case 'pr.checkLog':
        set({
          prCheckLogs: {
            ...get().prCheckLogs,
            [`${e.number}:${e.runId}`]: { log: e.log, truncated: e.truncated, loading: false, error: e.error ? { msg: e.msg, fallback: e.error } : undefined },
          },
        });
        break;
      case 'gh.profile':
        set((s) => ({
          ghProfiles: { ...s.ghProfiles, [e.login]: { profile: e.profile, error: e.error ? { msg: e.msg, fallback: e.error } : undefined, loading: false } },
        }));
        break;
      case 'pr.actionResult': {
        const text: UiText = { msg: e.msg, fallback: e.msg.message };
        set((s) => ({
          prActionBusy: undefined,
          prLastAction: {
            seq: (s.prLastAction?.seq ?? 0) + 1,
            action: e.action,
            number: e.number,
            ok: e.ok,
            message: text,
            url: e.url,
          },
        }));
        if (!bubble) pushToast({ kind: e.ok ? 'info' : 'error', text });
        break;
      }
      case 'workflow.finished':
        if (!bubble)
          pushToast({
            kind: 'info',
            text: { key: 'toasts.workflowFinished' },
            actionLabel: { key: 'toasts.viewChanges' },
            onAction: () => get().openDiff(e.taskId),
          });
        notifySystem(
          'workflowFinished',
          t('toasts.workflowFinishedTitle'),
          e.module
            ? t('toasts.workflowFinishedInModule', { slug: e.slug, module: e.module })
            : t('toasts.workflowFinishedInRepo', { slug: e.slug }),
          {
            action: { type: 'diff', taskId: e.taskId },
          },
        );
        break;
      case 'task.updated': {
        const old = get().tasks.find((t) => t.id === e.task.id)?.browserReport?.runId;
        // A replaced report takes its screenshots with it.
        if (old && old !== e.task.browserReport?.runId) {
          set({ browserShots: Object.fromEntries(Object.entries(get().browserShots).filter(([key]) => !key.startsWith(`${old}/`))) });
        }
        set({ tasks: get().tasks.map((t) => (t.id === e.task.id ? e.task : t)) });
        break;
      }
      case 'city.updated': {
        const nextScope = e.scope ?? get().cityScope;
        const scopeChanged = nextScope.join('/') !== get().cityScope.join('/');
        set({
          organizingCity: false,
          buildings: e.buildings,
          ...(e.roads ? { roads: e.roads } : {}),
          ...(e.repoLanguages ? { repoLanguages: e.repoLanguages } : {}),
          ...(e.scope !== undefined ? { cityScope: e.scope } : {}),
          ...(e.breadcrumbs !== undefined ? { cityBreadcrumbs: e.breadcrumbs } : {}),
          ...(e.customized !== undefined ? { cityCustomized: e.customized } : {}),
          ...(scopeChanged ? { selectedModule: undefined } : {}),
        });
        break;
      }
      case 'city.impact':
        set({ cityImpact: e.impact });
        break;
      case 'report.ready':
        set({ report: e.report });
        break;
      case 'task.similar':
        set((s) => ({ similar: { ...s.similar, [e.taskId]: e.matches } }));
        break;
      case 'worktrees.listed':
        set({ worktrees: e.worktrees });
        break;
      case 'memory.listed':
        set({ memoryEntries: e.entries, contextMd: e.contextMd });
        break;
      case 'memory.docs':
        set({ docCandidates: e.candidates });
        break;
      case 'arena.updated':
        set({ arenas: [e.arena, ...get().arenas.filter((a) => a.id !== e.arena.id)] });
        break;
      case 'arena.diff':
        set({ arenaDiffs: { ...get().arenaDiffs, [e.runId]: e.diff } });
        break;
      case 'game.updated':
        set({ game: e.game, player: e.game.player });
        break;
      case 'game.reward': {
        if (e.achievement) {
          pushToast({ kind: 'info', text: { key: 'toasts.achievementUnlocked', params: { name: achievementName(e.achievement.id, e.achievement.name) } } });
          break;
        }
        pushToast({ kind: 'xp', text: `+${e.amount} XP` });
        if (e.module) {
          const c = { id: ++toastSeq, module: e.module, amount: e.amount, kind: e.kind, label: e.label };
          set({ celebrations: [...get().celebrations, c] });
          setTimeout(() => set({ celebrations: get().celebrations.filter((x) => x.id !== c.id) }), 3600);
        }
        break;
      }
      case 'workflow.updated': {
        const w = e.workflow;
        const prev = get().workflows.find((x) => x.id === w.id);
        if (w.status === 'waiting_approval' && prev?.status !== 'waiting_approval') {
          notifySystem('approvalPending', t('toasts.approvalPendingTitle'), describeMsg(w.noteMsg, w.note || t('toasts.approvalPendingBody', { name: w.name })), {
            action: { type: 'task', taskId: w.taskId },
          });
        }
        const rest = get().workflows.filter((x) => x.id !== w.id);
        const workflows = [w, ...rest].sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
        const current = get().workflow;
        set({
          workflows,
          // The map panel follows the open flow; a finished one stays until another starts.
          workflow: OPEN_FLOW.has(w.status ?? '') || !current || current.id === w.id ? w : current,
        });
        break;
      }
      case 'quota.updated': {
        const q = e.window;
        const prev = get().quotas.find((x) => x.provider === q.provider && x.model === q.model && x.window === q.window);
        if (q.model === '*' && !q.stale) {
          const name = q.provider === 'claude' ? 'Claude' : q.provider === 'gemini' ? 'Gemini' : q.provider;
          if (q.usedPct >= 100 && (!prev || prev.usedPct < 100)) {
            notifySystem('quotaExhausted', t('toasts.quotaExhaustedTitle'), t('toasts.quotaExhaustedBody', { name, window: q.window }), { action: { type: 'quotas' } });
          } else if (prev && prev.usedPct >= 95 && q.usedPct < 90) {
            const waiting = get().tasks.some((t) => t.queuedAt) || get().workflows.some(isWaitingForQuota);
            if (waiting) {
              notifySystem('quotaRecovered', t('toasts.quotaRecoveredTitle'), t('toasts.quotaRecoveredBody', { name }), {
                action: { type: 'quotas' },
              });
            }
          }
        }
        const rest = get().quotas.filter(
          (x) => !(x.provider === q.provider && x.model === q.model && x.window === q.window),
        );
        set({ quotas: [...rest, q] });
        break;
      }
      case 'settings.updated':
        if (isThemeId(e.settings.theme) && e.settings.theme !== get().theme) {
          applyTheme(e.settings.theme);
        }
        set({
          settings: e.settings,
          prices: e.prices,
          ...(e.models ? { models: e.models } : {}),
          ...(isThemeId(e.settings.theme) ? { theme: e.settings.theme } : {}),
        });
        break;
      case 'local.testResult': {
        const machine = machineFromEvent(e);
        set(machine ? { localTest: e, machine } : { localTest: e });
        break;
      }
      case 'machine.info':
        set({ machine: e.machine });
        break;
      case 'routing.preview':
        set({ routePreview: e.preview });
        break;
      case 'forecast.updated':
        set({ forecasts: e.forecasts });
        break;
      case 'switch.proposed':
        set({
          proposal: {
            taskId: e.taskId,
            from: e.from,
            to: e.to,
            reason: e.reason,
            reasonMsg: e.reasonMsg,
            autoAt: Date.parse(e.autoAt),
          },
        });
        break;
      case 'switch.confirmed': {
        // Keeps its undo toast on purpose, even when a Lumi bubble exists: undo must never be lost.
        const p = get().proposal;
        set({ proposal: undefined });
        pushToast({
          kind: 'undo',
          taskId: e.taskId,
          text: p ? { key: 'toasts.switchConfirmed', params: { label: p.to.label } } : { key: 'toasts.switchConfirmedPlain' },
        });
        break;
      }
      case 'switch.cancelled':
        set({ proposal: undefined });
        break;
      case 'switch.undone':
        pushToast({ kind: 'info', text: { key: 'toasts.switchUndone' } });
        set({ lumiUndone: [e.taskId, ...get().lumiUndone.filter((id) => id !== e.taskId)].slice(0, 5) });
        break;
      case 'xp.gained': {
        const p = get().player;
        const xp = p.xp + e.amount;
        const player = { ...p, xp, level: Math.floor(xp / 500) + 1 };
        set({ player, game: { ...get().game, player } });
        pushToast({ kind: 'xp', text: `+${e.amount} XP` });
        break;
      }
      default:
        break;
    }

    // Only the events that can change what the current section's summary says.
    if (summaryEventFor(get().section, e.t)) get().maybeSayScreen();
    if (e.t === 'pr.listed' || e.t === 'pr.detailed') get().maybeSayPr();

    // Getting-started checklist: an event that really does the thing checks it off (never unchecks).
    const cl = get().checklist;
    if (cl.done.length < CHECKLIST.length) {
      // The core starts with no CLI status and sends it later (cli.status): that first one is a sync too.
      const first = (e.t === 'snapshot' && !get().checklistSynced) || (e.t === 'cli.status' && !get().cliSynced);
      const fresh = checklistFrom(e, { rules: prevRules }, cl.done, first);
      if (fresh.length) {
        const checklist = { ...cl, done: [...cl.done, ...fresh] };
        writeChecklist(checklist);
        set({ checklist });
        // The first snapshot only records what was already true: no congratulations on opening the app.
        const mascot = (e.t === 'snapshot' ? e.snapshot.settings?.mascot : get().settings?.mascot) !== false;
        if (mascot && !first) {
          const n = checklist.done.length;
          set({ lumiBubbles: enqueue(get().lumiBubbles, { id: ++lumiSeq, at: Date.now(), kind: 'cheer', mood: 'success', celebrate: true, text: { key: 'lumi.bubble.cheer', params: { n } } }) });
        }
      }
    }
    if (e.t === 'snapshot' && !get().checklistSynced) set({ checklistSynced: true });
    if (e.t === 'cli.status' && !get().cliSynced) set({ cliSynced: true });
  },
}));
