import { newId } from '@hub/db';
import { AGENT } from './agent-text';
import type { Handoff } from '@hub/context-hub';
import {
  HubError,
  errorEvent,
  msg,
  nestMsg,
  noticeEvent,
  toErrorMsg,
  type BrowserLoginView,
  type CheckpointView,
  type FileDiff,
  type HubEvent,
  type ModelRef,
  type Msg,
  type MsgParams,
  type Run,
  type TaskDiff,
  type WorkflowStepView,
  type WorkflowView,
} from '@hub/shared';
import { diffReason } from './git';
import {
  GENERATE_SCHEMA,
  StepSchema,
  budgetLevel,
  estimateFlow,
  extractFlowObject,
  flowForLevel,
  flowToYaml,
  generatePrompt,
  isParallelStep,
  resolveGoto,
  stepLabel,
  agentStepLabel,
  stepSystemPrompt,
  validateFlow,
  zodIssueMsg,
  type Flow,
  type FlowStep,
  type FlowStepItem,
  type ParallelFlowStep,
} from '@hub/workflows';
import type { FlowLibrary, LoadedFlow } from './flow-library';
import type { CoreRepo } from './repo';
import type { Routing } from './routing';

/** What a run of a flow step carries into startRun. */
export interface StepContext {
  workflow: { runId: string; slug: string; step: number };
  role: FlowStep['role'];
  system: string;
  maxTokens?: number;
  /** options.worktree = false runs in the repo itself. */
  worktree: boolean;
  /** step.mcp without context-hub: no MCP config. */
  contextHub: boolean;
  /** Reusable prompt referenced by step.prompt; its linked rules also apply (Plan 5, Fase 16). */
  promptSlug?: string;
  /** flow.rules + step.rules, deduplicated. */
  ruleSlugs?: string[];
  /** The step checks the app in the person's browser window (Fase 27). */
  browser?: boolean;
  /** The person confirmed the login for this launch; without it a browser step must not start. */
  browserReady?: BrowserReady;
}

/** One confirmed login: the address the person's window shows, good only while its launch is the current one (Fase 27). */
export interface BrowserReady {
  url: string;
  fromRepo: boolean;
  current(): boolean;
}

/** The browser window of a task (Fase 27). */
export interface BrowserHost {
  /** Checks the address and opens the window; throws a HubError when either fails. */
  open(taskId: string): Promise<{ url: string; fromRepo: boolean; hints?: string }>;
  isOpen(taskId: string): Promise<boolean>;
  close(taskId: string): Promise<void>;
}

export interface EngineHost {
  repo: CoreRepo;
  routing: Routing;
  library: FlowLibrary;
  emit(e: HubEvent): void;
  track<T>(p: Promise<T>): Promise<T>;
  modelRef(id: string): ModelRef;
  hasModel(id: string): boolean;
  isRunning(taskId: string): boolean;
  activeRunId(taskId: string): string | undefined;
  activeRunIds(taskId: string): string[];
  /** Stops a run without treating it as a pause (the engine already decided). */
  stopRun(runId: string): Promise<void>;
  startRun(taskId: string, opts: { model: string; prompt?: string; handoff?: Handoff; step: StepContext; worktreeKey?: string }): Promise<Run>;
  mergeParallel(taskId: string, keys: string[]): Promise<{ ok: true } | { ok: false; conflicts: string[]; key: string }>;
  cleanupWorktrees(keys: string[]): Promise<void>;
  /** Fresh handoff written by the last agent, or one synthesized from its run. */
  handoffFor(taskId: string): Promise<Handoff>;
  handoffPrompt(taskId: string, handoff: Handoff, note: string): Promise<string>;
  createTask(title: string, description: string | undefined, opts: { skipTriggers: boolean }): { id: string };
  /** Arena step: 2–3 contenders in parallel; the flow continues when the user picks one. */
  startArena(taskId: string, models: string[], opts: { prompt: string; step: StepContext; workflowRunId: string; stepIndex: number }): Promise<unknown>;
  /** Renders step.prompt from the library; missingSlug when no scope has it (Plan 5, Fase 16). */
  resolveStepPrompt?(taskId: string, step: FlowStep): Promise<{ text?: string; missingSlug?: string }>;
  /** UI language (Fase 18 §4.4): generated flows and task descriptions Nexo writes use it. */
  locale?(): 'es' | 'en';
  /** Tree id of the task's worktree as it is now; undefined when there is none or git fails (Fase 26). */
  snapshotWorktree?(taskId: string): Promise<string | undefined>;
  /** Files changed in the task's worktree since `fromTree`; undefined when it can't be computed (Fase 26). */
  stepDiff?(taskId: string, fromTree: string): Promise<FileDiff[] | undefined>;
  /** Window for browser steps; without it they pause instead of starting (Fase 27). */
  browser?: BrowserHost;
  /** The system cannot open one yet: a flow that needs it does not start. */
  browserUnsupported?: boolean;
}

/** What the login card says about last time; the agent gets `reason`. */
type BlockedReason = Pick<BrowserLoginView, 'reason' | 'reasonMsg'>;

type Outcome = {
  ok: boolean;
  cancelled: boolean;
  quotaExhausted: boolean;
  error?: string;
  reportedFailure?: boolean;
  /** Why a browser step could not check the task: the person has to log in again (Fase 27). */
  browserBlocked?: BlockedReason;
};

function parseAttempts(raw: unknown): Record<string, number> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

/** Worktree tree ids at the start of each step (Fase 26), keyed by step index. */
function parseBases(raw: unknown): Record<string, string> {
  if (typeof raw !== 'string' || !raw) return {};
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(obj)) if (typeof v === 'string' && v) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

function parseCheckpoint(raw: unknown): CheckpointView | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    return JSON.parse(raw) as CheckpointView;
  } catch {
    return undefined;
  }
}

/** How to start the step once the person confirms (Fase 27). */
interface BrowserLaunch {
  model?: string;
  note?: string;
  keepBase?: boolean;
}

function parseJson<T>(raw: unknown): T | undefined {
  if (typeof raw !== 'string' || !raw) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

const clip = (list: string[] | undefined, n: number, len: number): string[] => (list ?? []).slice(0, n).map((x) => x.slice(0, len));

const BOOST_STEP = 0.5;

/** Agent-facing stand-in when a run failed without saying why. */
const NO_DETAIL = 'no detail';

/** Description of the task a scheduled flow creates: task data, written in the UI language. */
const SCHEDULED_TASK_DESCRIPTION: Record<'es' | 'en', (flow: string) => string> = {
  es: (flow) => `Creada por el flujo programado «${flow}».`,
  en: (flow) => `Created by the scheduled flow “${flow}”.`,
};

/**
 * A step as message params: its English label (person's name or role name) and, when the step has no
 * name of its own, its role id under `<key>Role` (or, for an unnamed parallel group, its branches' role
 * ids comma-joined under `<key>Roles`) so the UI can name the roles in its language.
 */
export function stepParams(step: FlowStepItem, key = 'step'): MsgParams {
  const p: MsgParams = { [key]: agentStepLabel(step) };
  if (step.name) return p;
  if (isParallelStep(step)) {
    if (step.parallel.every((s) => !s.name)) p[`${key}Roles`] = step.parallel.map((s) => s.role).join(',');
  } else p[`${key}Role`] = step.role;
  return p;
}

/** Coded note stored with a flow run; undefined for rows written before Fase 18. */
export function noteMsgOf(row: Record<string, any>): Msg | undefined {
  if (typeof row.note_msg !== 'string' || !row.note_msg) return undefined;
  try {
    const m = JSON.parse(row.note_msg) as Msg;
    return m && typeof m.code === 'string' && typeof m.message === 'string' ? m : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Runs flows step by step on a task (SPEC §9): each step is one agent run in the
 * task's worktree; the next step starts from the previous one's handoff. Handles
 * the per-step fallback, budgets with 80 % alerts (§8.5), pause/resume and the
 * automatic triggers.
 */
interface ParallelState {
  stepIndex: number;
  expected: number;
  keys: string[];
  runIds: string[];
  outcomes: Map<string, Outcome>;
  launched: boolean;
  closing?: boolean;
}

export class WorkflowEngine {
  /** Alerts already shown: `${wfId}:${scope}:${boost}`. */
  private readonly alerted = new Set<string>();
  /** In-flight parallel step groups keyed by workflowRunId (Fase 6.4). */
  private readonly parallelRuns = new Map<string, ParallelState>();
  /** Flows whose window is opening right now. In memory: after a restart the person can simply open it again. */
  private readonly openingLogin = new Set<string>();
  /** The latest launch of each flow: an older one still being prepared must not start its agent (Fase 27). */
  private readonly launches = new Map<string, symbol>();

  constructor(private readonly h: EngineHost) {}

  private def(row: Record<string, any>): Flow {
    return JSON.parse(row.def) as Flow;
  }

  // ── Views ──────────────────────────────────────────────────────────────────

  /** A supervised flow stopped after a step that finished well (Fase 26). */
  private isCheckpoint(row: Record<string, any>): boolean {
    return row.status === 'paused' && row.note === 'checkpoint';
  }

  /** Stopped until the person logs in and confirms (Fase 27). */
  private isBrowserLogin(row: Record<string, any>): boolean {
    return row.status === 'paused' && row.note === 'browser_login';
  }

  private onBrowserStep(row: Record<string, any>): boolean {
    const step = this.def(row).steps[row.step];
    return !!step && !isParallelStep(step) && !!step.browser;
  }

  /** Stopped at the publish card. */
  private isPublish(row: Record<string, any>): boolean {
    return row.status === 'paused' && row.note === 'publish';
  }

  private onPublishStep(row: Record<string, any>): boolean {
    const step = this.def(row).steps[row.step];
    return !!step && !isParallelStep(step) && step.role === 'publish';
  }

  /** The model of a step's last run, to go on with it, if its provider still has quota. */
  private sameModel(id: string, auto: boolean): string | undefined {
    return this.h.routing.hasQuota(this.h.modelRef(id).provider, { auto }) ? id : undefined;
  }

  private isWaitingApproval(row: Record<string, any>, flow: Flow): boolean {
    if (this.isCheckpoint(row)) return true;
    const step = flow.steps[row.step];
    return row.status === 'paused' && row.note === 'approval' && !!step && !isParallelStep(step) && step.role === 'approval';
  }

  view(row: Record<string, any>): WorkflowView {
    const flow = this.def(row);
    const runs = this.h.repo.workflowStepRuns(row.id);
    const task = this.h.repo.taskRow(row.task_id);
    const estimates = estimateFlow(flow, task?.level ?? 3).steps;
    const boost = 1 + (row.boost ?? 0);
    const attempts = parseAttempts(row.attempts);
    const testRuns = this.h.repo.workflowTestRuns(row.id);
    const latestTest = (list: { id: string }[]) => {
      for (let k = list.length - 1; k >= 0; k--) {
        const hit = testRuns.get(list[k]!.id);
        if (hit) return hit;
      }
      return undefined;
    };
    const waitingApproval = this.isWaitingApproval(row, flow);
    const checkpoint = this.isCheckpoint(row);
    const browserLogin = this.isBrowserLogin(row);
    const publish = this.isPublish(row);
    const steps: WorkflowStepView[] = flow.steps.map((s, i) => {
      const mine = runs.filter((r) => r.step === i);
      let state: WorkflowStepView['state'] = 'pending';
      if (i < row.step || (i === row.step && (row.status === 'done' || checkpoint))) state = 'done';
      else if (i === row.step) {
        state = waitingApproval || publish
          ? 'waiting_approval'
          : row.status === 'running'
            ? 'active'
            : row.status === 'paused'
              ? 'paused'
              : row.status === 'failed'
                ? 'failed'
                : 'pending';
      }
      const gotoIndex = s.onFail ? resolveGoto(flow.steps, i, s.onFail.goto) : undefined;
      const retries = attempts[String(i)] ?? 0;
      const onFailView =
        s.onFail && gotoIndex !== undefined
          ? { onFail: { goto: gotoIndex, label: stepLabel(flow.steps[gotoIndex]!), max: s.onFail.max } }
          : {};

      if (isParallelStep(s)) {
        const branches: WorkflowStepView[] = s.parallel.map((sub, b) => {
          const suffix = `--p${i}-${b}`;
          const bRuns = mine.filter((r) => r.worktree?.endsWith(suffix));
          const bLast = bRuns.at(-1);
          const bState: WorkflowStepView['state'] =
            state === 'done'
              ? 'done'
              : state === 'pending'
                ? 'pending'
                : bLast?.status === 'running'
                  ? 'active'
                  : bLast?.status === 'done'
                    ? 'done'
                    : bLast?.status === 'failed'
                      ? 'failed'
                      : state;
          const bModelId = bLast?.model ?? sub.model;
          const bTest = latestTest(bRuns);
          return {
            role: sub.role,
            label: stepLabel(sub),
            ...(sub.name ? { name: sub.name } : {}),
            ...(bModelId ? { model: this.h.modelRef(bModelId) } : {}),
            ...(sub.fallback ? { fallback: this.h.modelRef(sub.fallback) } : {}),
            ...(bTest ? { tests: bTest } : {}),
            state: bState,
            tokens: bRuns.reduce((a, r) => a + r.tokens, 0),
            ...(sub.maxTokens ? { maxTokens: Math.round(sub.maxTokens * boost) } : {}),
            runIds: bRuns.map((r) => r.id),
          };
        });
        return {
          role: 'parallel',
          label: stepLabel(s),
          ...(s.name ? { name: s.name } : {}),
          branches,
          ...onFailView,
          ...(retries > 0 ? { attempt: retries + 1 } : {}),
          ...(latestTest(mine) ? { tests: latestTest(mine) } : {}),
          state,
          tokens: mine.reduce((a, r) => a + r.tokens, 0),
          estimate: estimates[i],
          runIds: mine.map((r) => r.id),
        };
      }

      const last = mine.at(-1);
      const modelId = last?.model ?? s.model;
      const stepTest = latestTest(mine);
      return {
        role: s.role,
        label: stepLabel(s),
        ...(s.name ? { name: s.name } : {}),
        ...(modelId ? { model: this.h.modelRef(modelId) } : {}),
        ...(s.fallback ? { fallback: this.h.modelRef(s.fallback) } : {}),
        ...(s.message ? { message: s.message } : {}),
        ...onFailView,
        ...(retries > 0 ? { attempt: retries + 1 } : {}),
        ...(stepTest ? { tests: stepTest } : {}),
        state,
        tokens: mine.reduce((a, r) => a + r.tokens, 0),
        ...(s.maxTokens ? { maxTokens: Math.round(s.maxTokens * boost) } : {}),
        estimate: estimates[i],
        runIds: mine.map((r) => r.id),
      };
    });
    const curStep = flow.steps[row.step];
    // Approval: the person's own message is shown as-is; without one, a coded default.
    const approvalText = waitingApproval && !checkpoint && curStep && !isParallelStep(curStep) ? curStep.message?.trim() || undefined : undefined;
    const noteMsg = browserLogin
      ? msg('flow.browserLoginWaiting')
      : publish
        ? msg('flow.publishWaiting')
        : checkpoint && curStep
          ? msg('flow.checkpointWaiting', stepParams(curStep))
          : waitingApproval
            ? approvalText
              ? undefined
              : msg('flow.approvalWaiting')
            : noteMsgOf(row);
    const checkpointView = checkpoint ? parseCheckpoint(row.checkpoint) : undefined;
    const note = approvalText ?? noteMsg?.message ?? row.note;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      module: task?.module ?? '—',
      taskId: row.task_id,
      status: waitingApproval || browserLogin || publish ? 'waiting_approval' : row.status,
      step: row.step,
      steps,
      tokens: runs.reduce((a, r) => a + r.tokens, 0),
      ...(flow.budget ? { budget: Math.round(flow.budget.tokens * boost) } : {}),
      ...(note ? { note } : {}),
      ...(noteMsg ? { noteMsg } : {}),
      startedAt: row.started_at,
      supervised: row.supervised === 1,
      ...(checkpointView ? { checkpoint: checkpointView } : {}),
      ...(publish ? { publish: true as const } : {}),
      ...(browserLogin
        ? { browserLogin: { ...parseJson<Omit<BrowserLoginView, 'opening'>>(row.browser_wait), opening: this.openingLogin.has(row.id) } }
        : {}),
    };
  }

  views(): WorkflowView[] {
    return this.h.repo.workflowRuns().map((r) => this.view(r));
  }

  private emitView(wfId: string): void {
    const row = this.h.repo.workflowRun(wfId);
    if (row) this.h.emit({ t: 'workflow.updated', workflow: this.view(row) });
  }

  // ── Context for runs started outside the engine (provider switch, undo) ───

  /** If the task is inside a running flow, the run belongs to its current step. */
  stepContext(taskId: string): StepContext | undefined {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || row.status !== 'running') return undefined;
    return this.contextFor(row, this.def(row), row.step);
  }

  private contextFor(row: Record<string, any>, flow: Flow, i: number, branchIndex?: number): StepContext {
    const item = flow.steps[i]!;
    const step = isParallelStep(item) ? item.parallel[branchIndex ?? 0]! : item;
    const guide = flow.options.saveDecisionsToHub ? '' : AGENT.noDecisionsNote;
    return {
      workflow: { runId: row.id, slug: row.slug, step: i },
      role: step.role,
      system: stepSystemPrompt(flow, i, branchIndex) + guide,
      maxTokens: step.maxTokens,
      worktree: flow.options.worktree,
      contextHub: !!step.browser || step.role === 'publish' || !step.mcp || step.mcp.includes('context-hub'),
      ...(step.prompt ? { promptSlug: step.prompt } : {}),
      ...(step.browser ? { browser: true } : {}),
      ruleSlugs: [...new Set([...(flow.rules ?? []), ...(step.rules ?? [])])],
    };
  }

  /**
   * step.prompt rendered for the task, plus the step's instructions so both reach the agent.
   * A missing prompt warns; a custom step with nothing else to do fails instead of running empty.
   */
  private async stepPromptText(taskId: string, step: FlowStep): Promise<string> {
    if (!step.prompt) return '';
    const res = (await this.h.resolveStepPrompt?.(taskId, step)) ?? { missingSlug: step.prompt };
    if (res.missingSlug) {
      if (step.role === 'custom' && !step.instructions?.trim()) {
        throw new HubError(msg('flow.promptMissingFatal', { ...stepParams(step), slug: res.missingSlug }));
      }
      this.h.emit(noticeEvent('warn', msg('flow.promptMissing', { ...stepParams(step), slug: res.missingSlug })));
      return '';
    }
    return [res.text?.trim(), step.instructions?.trim()].filter(Boolean).join('\n\n');
  }

  private static withPrompt(intro: string, text: string): string {
    return text ? `${intro}\n\n${text}` : intro;
  }

  /** Provider switch inside a flow goes to the step's fallback when it has quota. */
  switchTarget(taskId: string, from: ModelRef): ModelRef | undefined {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row) return undefined;
    const step = this.def(row).steps[row.step];
    if (!step || isParallelStep(step)) return undefined;
    for (const id of [step.fallback, step.model]) {
      if (!id) continue;
      const ref = this.h.modelRef(id);
      if (ref.provider !== from.provider && this.h.routing.hasQuota(ref.provider)) return ref;
    }
    return undefined;
  }

  /** options.confirmProviderSwitch of the running flow, if any. */
  confirmSwitch(taskId: string): boolean | undefined {
    const row = this.h.repo.openWorkflowFor(taskId);
    return row ? this.def(row).options.confirmProviderSwitch : undefined;
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  /** Manual flows are supervised unless asked otherwise; automatic ones (triggers, schedules) never are (Fase 26). */
  async apply(taskId: string, slug: string, opts: { auto?: boolean; supervised?: boolean } = {}): Promise<WorkflowView> {
    const task = this.h.repo.taskRow(taskId);
    if (!task) throw new HubError(msg('flow.taskNotFound', { taskId }));
    if (this.h.isRunning(taskId)) throw new HubError(msg('flow.taskRunningApply'));
    if (this.h.repo.openWorkflowFor(taskId)) throw new HubError(msg('flow.alreadyOpen'));
    const loaded = this.h.library.get(slug);
    if (!loaded) throw new HubError(msg('flow.notFound', { slug }));
    const { flow } = loaded;
    if (this.h.browserUnsupported && flow.steps.some((s) => !isParallelStep(s) && s.browser)) throw new HubError(msg('platform.unavailable'));

    const id = newId('wf');
    const supervised = !opts.auto && (opts.supervised ?? true);
    this.h.repo.insertWorkflowRun({ id, taskId, slug: loaded.slug, name: flow.name, def: flow, auto: opts.auto, supervised });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
    try {
      await this.startStep(id, 0);
    } catch (err) {
      this.finish(id, 'failed', toErrorMsg(err));
      throw err;
    }
    return this.view(this.h.repo.workflowRun(id)!);
  }

  /** Best model for a step: its own, else the fallback, if their provider has quota. */
  private pickModel(step: FlowStep, avoid?: string, auto = false): string | undefined {
    for (const id of [step.model, step.fallback]) {
      if (!id || id === avoid) continue;
      if (this.h.routing.hasQuota(this.h.modelRef(id).provider, { auto })) return id;
    }
    return undefined;
  }

  /**
   * No model of the step has quota: if one gets it back at a known time, the
   * flow pauses and resumes by itself then (ADR-0017). Returns false otherwise.
   */
  private waitForQuota(wfId: string, i: number, step: FlowStep, auto: boolean): boolean {
    const blocks = [step.model, step.fallback]
      .filter((id): id is string => !!id)
      .map((id) => ({ ref: this.h.modelRef(id), block: this.h.routing.block(this.h.modelRef(id).provider, { auto }) }))
      .filter((b) => b.block?.until && Date.parse(b.block.until) > Date.now());
    if (!blocks.length) return false;
    const first = blocks.sort((a, b) => Date.parse(a.block!.until!) - Date.parse(b.block!.until!))[0]!;
    const when = whenParams(first.block!.until!);
    this.h.repo.updateWorkflowRun(wfId, { step: i, waitUntil: first.block!.until! });
    this.finish(wfId, 'paused', msg('flow.waitingQuota', { model: first.ref.label, ...nestMsg('reason', first.block!.reason), ...when }));
    const flowName = this.def(this.h.repo.workflowRun(wfId)!).name;
    this.h.emit(noticeEvent('info', msg('flow.stepWaitingQuota', { flow: flowName, ...stepParams(step), ...when })));
    return true;
  }

  /** Quota tick: flows waiting for quota resume once their time comes or a model has quota again. */
  async resumeWaiting(): Promise<void> {
    for (const row of this.h.repo.waitingWorkflows()) {
      const step = this.def(row).steps[row.step];
      if (!step || this.h.isRunning(row.task_id)) continue;
      const ready = isParallelStep(step)
        ? step.parallel.every((sub) => !!this.pickModel(sub, undefined, !!row.auto))
        : !!this.pickModel(step, undefined, !!row.auto);
      if (!ready) continue;
      await this.resume(row.task_id).catch((err) =>
        this.h.emit(errorEvent(new HubError(msg('flow.resumeFailed', { flow: row.name, detail: toErrorMsg(err).message })))),
      );
    }
  }

  /**
   * Remembers the worktree tree at the start of step i, so its checkpoint can show what the step changed.
   * keep: a redo keeps the original base. Never breaks the step: any failure just leaves no base.
   * Returns false when the flow was paused or cancelled while the snapshot ran: the step must not start.
   */
  private async recordBase(wfId: string, i: number, keep: boolean): Promise<boolean> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row || !this.h.snapshotWorktree) return true;
    // Only flows that can reach a checkpoint need the snapshot.
    const flowDef = this.def(row);
    const canPause = (row.supervised === 1 && !row.auto) || flowDef.steps.some((st) => !isParallelStep(st) && st.pause === true);
    if (!canPause) return true;
    const bases = parseBases(row.step_bases);
    if (keep && bases[i]) return true;
    const tree = await this.h.snapshotWorktree(row.task_id).catch(() => undefined);
    const latest = this.h.repo.workflowRun(wfId);
    if (!latest || latest.status !== 'running' || latest.step !== i) return false;
    if (tree) this.h.repo.updateWorkflowRun(wfId, { stepBases: { ...parseBases(latest.step_bases), [i]: tree } });
    return true;
  }

  private async startStep(wfId: string, i: number, opts: BrowserLaunch & { browserReady?: Omit<BrowserReady, 'current'> } = {}): Promise<void> {
    const row = this.h.repo.workflowRun(wfId)!;
    // Cancelled while the caller was stopping a run or cleaning up: nothing starts.
    if (row.status === 'cancelled') return;
    const launch = Symbol();
    this.launches.set(wfId, launch);
    const flow = this.def(row);
    const step = flow.steps[i]!;
    if (isParallelStep(step)) return this.startParallelStep(wfId, i, step, opts);
    if (step.role === 'approval') {
      // 'approval' is an internal marker (isWaitingApproval), not text for the person.
      this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'approval', waitUntil: null });
      const task = this.h.repo.taskRow(row.task_id);
      if (!this.h.isRunning(row.task_id) && task && task.status !== 'done') {
        this.h.repo.updateTask(row.task_id, { status: 'review' });
        this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
      }
      this.h.emit(
        noticeEvent(
          'warn',
          step.message ? msg('flow.approvalPendingMessage', { flow: flow.name, message: step.message }) : msg('flow.approvalPending', { flow: flow.name }),
        ),
      );
      this.emitView(wfId);
      return;
    }
    if (step.role === 'arena') return this.startArenaStep(wfId, i);
    if (step.browser && !opts.browserReady) return this.waitForLogin(wfId, i, { model: opts.model, note: opts.note, keepBase: opts.keepBase });
    const model = opts.model ?? this.pickModel(step, undefined, !!row.auto);
    if (!model) {
      if (this.waitForQuota(wfId, i, step, !!row.auto)) return;
      throw new HubError(msg('flow.noModelQuota', { ...stepParams(step), model: step.model ?? '' }));
    }
    if (model !== step.model && !opts.model) {
      this.h.emit(
        noticeEvent(
          'warn',
          msg('flow.usingFallback', { ...stepParams(step), fallback: this.h.modelRef(model).label, model: this.h.modelRef(step.model ?? model).label }),
        ),
      );
    }
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'running', noteMsg: null, waitUntil: null });
    // Tell the UI now: the snapshot, worktree and agent launch below can take a second or more.
    this.emitView(wfId);
    // Paused, cancelled or launched again meanwhile: a confirmed login is only good for its own launch.
    const current = () => {
      const now = this.h.repo.workflowRun(wfId);
      return this.launches.get(wfId) === launch && now?.status === 'running' && now.step === i;
    };
    const task = this.h.repo.taskRow(row.task_id)!;
    let run: Run;
    try {
      if (!(await this.recordBase(wfId, i, !!opts.keepBase))) return;
      const ctx = this.contextFor(row, flow, i);
      if (step.browser && opts.browserReady) ctx.browserReady = { ...opts.browserReady, current };
      const intro = WorkflowEngine.withPrompt(
        AGENT.stepHeader({ n: i + 1, total: flow.steps.length, flowName: flow.name, label: agentStepLabel(step), note: opts.note }),
        await this.stepPromptText(row.task_id, step),
      );

      let handoff: Handoff | undefined;
      let prompt: string;
      if (i === 0 && !opts.note) {
        prompt = [intro, '', task.title, task.description].filter((x) => x !== undefined && x !== null).join('\n');
      } else {
        handoff = await this.h.handoffFor(row.task_id);
        prompt = await this.h.handoffPrompt(row.task_id, handoff, intro);
      }
      if (!current()) return;
      run = await this.h.startRun(row.task_id, { model, handoff, prompt, step: ctx });
    } catch (err) {
      // A replaced launch must not fail the flow that replaced it.
      if (current()) throw err;
      return;
    }
    if (current()) {
      // Really started: the next resume continues the step instead of repeating this launch.
      if (step.browser) this.h.repo.updateWorkflowRun(wfId, { browserLaunch: null });
    } else if (this.h.activeRunIds(row.task_id).includes(run.id)) return this.dropRun(wfId, row.task_id, run.id);
    this.h.emit({ t: 'workflow.step', taskId: row.task_id, module: task.module ?? '', step: i + 1, total: flow.steps.length, role: step.role });
    this.emitView(wfId);
  }

  /** The flow stopped while this agent was being launched: it must not keep working. */
  private async dropRun(wfId: string, taskId: string, runId: string): Promise<void> {
    await this.h.stopRun(runId);
    const row = this.h.repo.workflowRun(wfId);
    if (!row || row.status === 'running' || this.h.isRunning(taskId)) return;
    this.h.repo.updateTask(taskId, { status: this.isBrowserLogin(row) ? 'review' : 'todo' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
  }

  private async startParallelStep(wfId: string, i: number, group: ParallelFlowStep, opts: { note?: string; keepBase?: boolean } = {}): Promise<void> {
    const row = this.h.repo.workflowRun(wfId)!;
    const flow = this.def(row);
    const models: string[] = [];
    for (const sub of group.parallel) {
      const m = this.pickModel(sub, undefined, !!row.auto);
      if (!m) {
        if (this.waitForQuota(wfId, i, sub, !!row.auto)) return;
        throw new HubError(msg('flow.noModelQuota', { ...stepParams(sub), model: sub.model ?? '' }));
      }
      models.push(m);
    }

    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'running', noteMsg: null, waitUntil: null });
    // Tell the UI now: the snapshot, worktree and agent launch below can take a second or more.
    this.emitView(wfId);
    if (!(await this.recordBase(wfId, i, !!opts.keepBase))) return;
    const task = this.h.repo.taskRow(row.task_id)!;
    const handoff = i === 0 && !opts.note ? undefined : await this.h.handoffFor(row.task_id);
    const keys = group.parallel.map((_, b) => `${row.task_id}--p${i}-${b}`);
    // Clean any leftover worktrees from a prior retry of this parallel step.
    await this.h.cleanupWorktrees(keys);

    const state: ParallelState = {
      stepIndex: i,
      expected: group.parallel.length,
      keys,
      runIds: [],
      outcomes: new Map(),
      launched: false,
    };
    this.parallelRuns.set(wfId, state);

    try {
      for (let b = 0; b < group.parallel.length; b++) {
        const sub = group.parallel[b]!;
        const model = models[b]!;
        const ctx = this.contextFor(row, flow, i, b);
        const intro = WorkflowEngine.withPrompt(
          AGENT.stepHeader({ n: i + 1, total: flow.steps.length, flowName: flow.name, label: agentStepLabel(sub), note: opts.note, parallel: { b: b + 1, of: group.parallel.length } }),
          await this.stepPromptText(row.task_id, sub),
        );
        const prompt = handoff
          ? await this.h.handoffPrompt(row.task_id, handoff, intro)
          : [intro, '', task.title, task.description].filter((x) => x !== undefined && x !== null).join('\n');
        const run = await this.h.startRun(row.task_id, { model, handoff, prompt, step: ctx, worktreeKey: keys[b] });
        state.runIds.push(run.id);
      }
    } catch (err) {
      this.parallelRuns.delete(wfId);
      for (const id of state.runIds) await this.h.stopRun(id).catch(() => undefined);
      await this.h.cleanupWorktrees(keys);
      throw err;
    }

    state.launched = true;
    this.h.emit({ t: 'workflow.step', taskId: row.task_id, module: task.module ?? '', step: i + 1, total: flow.steps.length, role: 'parallel' });
    this.emitView(wfId);
    if (state.outcomes.size >= state.expected) {
      this.finishParallel(wfId, state);
    }
  }

  private finishParallel(wfId: string, state: ParallelState): void {
    if (state.closing) return;
    state.closing = true;
    this.parallelRuns.delete(wfId);
    const row = this.h.repo.workflowRun(wfId);
    if (!row || row.status !== 'running' || row.step !== state.stepIndex) {
      this.h.track(this.h.cleanupWorktrees(state.keys));
      return;
    }
    const flow = this.def(row);
    const i = state.stepIndex;
    const step = flow.steps[i]!;
    const failed = [...state.outcomes.values()].find((o) => !o.ok);
    if (failed) {
      this.h.track(
        (async () => {
          await this.h.cleanupWorktrees(state.keys);
          if (!this.handleOnFail(wfId, row, flow, i, failed.error ?? NO_DETAIL)) {
            this.finish(wfId, 'failed', stepFailedMsg(step, failed.error));
          }
        })(),
      );
      return;
    }

    this.h.track(
      (async () => {
        const res = await this.h.mergeParallel(row.task_id, state.keys);
        const latest = this.h.repo.workflowRun(wfId);
        if (!latest || latest.status !== 'running' || latest.step !== i) return;
        if (!res.ok) {
          const files = res.conflicts.join(', ');
          this.finish(wfId, 'paused', msg('flow.parallelConflict', { files }));
          this.h.emit(noticeEvent('warn', msg('flow.pausedConflict', { flow: flow.name, files })));
          return;
        }
        if (i + 1 < flow.steps.length) {
          if (this.wantsCheckpoint(latest, flow, i)) {
            this.pauseAtCheckpoint(wfId, i);
            return;
          }
          await this.startStep(wfId, i + 1).catch((err) => this.finish(wfId, 'failed', toErrorMsg(err)));
        } else {
          this.finish(wfId, 'done');
          const task = this.h.repo.taskRow(row.task_id);
          if (task && task.status !== 'done') {
            this.h.repo.updateTask(row.task_id, { status: 'review' });
            this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
          }
        }
      })(),
    );
  }

  private async startArenaStep(wfId: string, i: number): Promise<void> {
    const row = this.h.repo.workflowRun(wfId)!;
    const flow = this.def(row);
    const step = flow.steps[i] as FlowStep;
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'running', noteMsg: msg('flow.arenaPending') });
    this.emitView(wfId);
    const ctx = this.contextFor(row, flow, i);
    const task = this.h.repo.taskRow(row.task_id)!;
    const intro = WorkflowEngine.withPrompt(
      AGENT.arenaStepHeader(i + 1, flow.steps.length, flow.name),
      await this.stepPromptText(row.task_id, step),
    );
    const prompt =
      i === 0
        ? [intro, '', task.title, task.description].filter((x) => x !== undefined && x !== null).join('\n')
        : await this.h.handoffPrompt(row.task_id, await this.h.handoffFor(row.task_id), intro);
    await this.h.startArena(row.task_id, step.models ?? (step.model ? [step.model] : []), { prompt, step: ctx, workflowRunId: wfId, stepIndex: i });
    this.h.emit({ t: 'workflow.step', taskId: row.task_id, module: task.module ?? '', step: i + 1, total: flow.steps.length, role: step.role });
    this.emitView(wfId);
  }

  // ── Supervised checkpoints (Fase 26) ──────────────────────────────────────

  /** Whether the flow stops after step i so the person can review it before the next one. */
  private wantsCheckpoint(row: Record<string, any>, flow: Flow, i: number): boolean {
    const step = flow.steps[i];
    const next = flow.steps[i + 1];
    if (!step || !next) return false;
    if (!isParallelStep(next) && next.role === 'approval') return false;
    // The publish card is the review, and its own step only writes a draft.
    if (!isParallelStep(step) && step.role === 'publish') return false;
    if (!isParallelStep(next) && next.role === 'publish') return !isParallelStep(step) && step.pause === true;
    if (!isParallelStep(step) && (step.role === 'arena' || step.role === 'approval')) return false;
    if (row.supervised === 1 && !row.auto) return true;
    return !isParallelStep(step) && step.pause === true;
  }

  private pauseAtCheckpoint(wfId: string, i: number): void {
    // Synchronously paused so nothing else (resume, triggers) can start the next step meanwhile.
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'checkpoint', waitUntil: null });
    this.emitView(wfId);
    this.h.track(this.fillCheckpoint(wfId, i).catch((err) => this.h.emit(errorEvent(err))));
  }

  /** Builds the checkpoint card for step i: model, tokens, tests, files changed, handoff and the next step. */
  private async fillCheckpoint(wfId: string, i: number): Promise<void> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) return;
    const flow = this.def(row);
    const step = flow.steps[i];
    if (!step) return;
    const mine = this.h.repo.workflowStepRuns(wfId).filter((r) => r.step === i);
    const last = mine.at(-1);
    const testRuns = this.h.repo.workflowTestRuns(wfId);
    let tests: { ok: boolean; durationMs: number } | undefined;
    for (let k = mine.length - 1; k >= 0 && !tests; k--) {
      const hit = testRuns.get(mine[k]!.id);
      if (hit) tests = { ok: hit.ok, durationMs: hit.durationMs };
    }
    const base = parseBases(row.step_bases)[i];
    const diff = base && this.h.stepDiff ? await this.h.stepDiff(row.task_id, base).catch(() => undefined) : undefined;
    let handoff: CheckpointView['handoff'];
    try {
      const h = await this.h.handoffFor(row.task_id);
      handoff = {
        done: clip(h.payload.done, 6, 200),
        pending: clip(h.payload.pending, 6, 200),
        ...(h.payload.risks ? { risks: h.payload.risks.slice(0, 300) } : {}),
      };
    } catch {
      handoff = undefined;
    }
    const nextItem = flow.steps[i + 1];
    const next: CheckpointView['next'] = nextItem
      ? isParallelStep(nextItem)
        ? { step: i + 1, label: agentStepLabel(nextItem), editable: false }
        : {
            step: i + 1,
            label: agentStepLabel(nextItem),
            ...(nextItem.name ? {} : { role: nextItem.role }),
            ...(nextItem.model ? { model: this.h.modelRef(nextItem.model) } : {}),
            ...(nextItem.instructions ? { instructions: nextItem.instructions } : {}),
            editable: nextItem.role !== 'approval' && nextItem.role !== 'arena',
          }
      : undefined;
    const checkpoint: CheckpointView = {
      step: i,
      label: agentStepLabel(step),
      ...(!isParallelStep(step) && !step.name ? { role: step.role } : {}),
      ...(last ? { model: this.h.modelRef(last.model) } : {}),
      tokens: mine.reduce((a, r) => a + r.tokens, 0),
      ...(tests ? { tests } : {}),
      ...(diff
        ? {
            files: diff.slice(0, 50).map((f) => ({ path: f.path, status: f.status, additions: f.additions, deletions: f.deletions })),
            filesTotal: diff.length,
          }
        : {}),
      ...(handoff ? { handoff } : {}),
      ...(next ? { next } : {}),
      at: new Date().toISOString(),
    };
    // Cancelled, redone or approved meanwhile: the card is no longer wanted.
    const latest = this.h.repo.workflowRun(wfId);
    if (!latest || !this.isCheckpoint(latest) || latest.step !== i) return;
    this.h.repo.updateWorkflowRun(wfId, { checkpoint });
    const task = this.h.repo.taskRow(row.task_id);
    if (task && task.status !== 'done' && !this.h.isRunning(row.task_id)) this.h.repo.updateTask(row.task_id, { status: 'review' });
    if (task) this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    this.h.emit(noticeEvent('warn', msg('flow.checkpointPending', { flow: flow.name, ...stepParams(step) })));
    this.emitView(wfId);
  }

  /** Files the step at the checkpoint changed, for the diff viewer. */
  async checkpointDiff(wfId: string): Promise<TaskDiff> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    if (!this.isCheckpoint(row)) throw new HubError(msg('flow.notWaitingApproval'));
    const flow = this.def(row);
    const step = flow.steps[row.step]!;
    const scope = { kind: 'step' as const, step: row.step as number, label: agentStepLabel(step), workflowRunId: wfId };
    const base = parseBases(row.step_bases)[row.step];
    const files = base && this.h.stepDiff ? await this.h.stepDiff(row.task_id, base).catch(() => undefined) : undefined;
    if (!files) return { taskId: row.task_id, available: false, ...diffReason(msg('flow.checkpointGone')), files: [], scope };
    return { taskId: row.task_id, available: true, files, scope };
  }

  // ── Publish step: the person reviews the card ──────────────────────────────

  private waitForPublish(wfId: string, i: number): void {
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'publish', waitUntil: null });
    const row = this.h.repo.workflowRun(wfId)!;
    this.h.emit(noticeEvent('warn', msg('flow.publishPending', { flow: this.def(row).name })));
    this.emitView(wfId);
  }

  publishState(taskId: string): 'none' | 'waiting' | 'other' {
    const row = this.h.repo.openWorkflowFor(taskId);
    return !row ? 'none' : this.isPublish(row) ? 'waiting' : 'other';
  }

  /** The PR is on GitHub: the flow goes on, or ends with the task in review. */
  async published(taskId: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || !this.isPublish(row)) return;
    const next = row.step + 1;
    const step = this.def(row).steps[next];
    if (!step) return this.finish(row.id, 'done');
    if (isParallelStep(step) || step.role !== 'approval') this.setTaskRunning(taskId);
    await this.startStep(row.id, next).catch((err) => {
      this.finish(row.id, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  /** A hook rejected the publication: the step's agent fixes it, and the card comes back. */
  async fixPublish(taskId: string, output: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || !this.isPublish(row)) throw new HubError(msg('flow.notWaitingApproval'));
    this.setTaskRunning(taskId);
    await this.startStep(row.id, row.step, { note: AGENT.stepNotes.publishRejected(output), keepBase: true }).catch((err) => {
      // The card must not be lost because an agent could not start (no quota, for example).
      this.h.repo.updateTask(taskId, { status: 'review' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
      this.waitForPublish(row.id, row.step);
      throw err;
    });
  }

  private setTaskRunning(taskId: string): void {
    this.h.repo.updateTask(taskId, { status: 'running' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
  }

  // ── Browser steps: the person logs in first (Fase 27) ─────────────────────

  /**
   * Opens the window and stops until the person confirms. Every launch of a browser step goes through here;
   * no agent runs meanwhile, so waiting costs nothing.
   */
  private async waitForLogin(wfId: string, i: number, launch: BrowserLaunch, extra: BlockedReason = {}): Promise<void> {
    // Paused before anything else, so nothing can start the step while the window opens.
    this.openingLogin.add(wfId);
    this.launches.delete(wfId);
    this.h.repo.updateWorkflowRun(wfId, { step: i, status: 'paused', note: 'browser_login', waitUntil: null, browserLaunch: launch, browserWait: extra });
    this.emitView(wfId);
    const row = this.h.repo.workflowRun(wfId)!;
    const taskId: string = row.task_id;
    const waiting = () => {
      const now = this.h.repo.workflowRun(wfId);
      return !!now && this.isBrowserLogin(now) && now.step === i;
    };
    try {
      // Always fails asynchronously: onRunFinished's caller sets the task's status right after this returns.
      const target = await (this.h.browser?.open(taskId) ?? Promise.reject(new HubError(msg('browser.noBrowser'))));
      if (!waiting()) {
        // Cancelled while it was opening. The window belongs to the task: another flow of it may be using it by now.
        await this.closeUnused(taskId);
        return;
      }
      this.h.repo.updateWorkflowRun(wfId, { browserWait: { ...target, ...extra } });
    } catch (err) {
      if (waiting()) this.finish(wfId, 'paused', toErrorMsg(err));
      else await this.closeUnused(taskId); // A reopen that failed may have left the earlier window.
      return;
    } finally {
      this.openingLogin.delete(wfId);
    }
    if (!this.h.isRunning(taskId)) {
      this.h.repo.updateTask(taskId, { status: 'review' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
    }
    this.h.emit(noticeEvent('warn', msg('flow.browserLoginPending', { flow: this.def(row).name })));
    this.emitView(wfId);
  }

  /** Closes the task's window unless its open flow is on a browser step. */
  private async closeUnused(taskId: string): Promise<void> {
    const open = this.h.repo.openWorkflowFor(taskId);
    if (!open || !this.onBrowserStep(open)) await this.h.browser?.close(taskId).catch(() => undefined);
  }

  private loginRow(wfId: string): Record<string, any> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    if (!this.isBrowserLogin(row)) throw new HubError(msg('flow.notWaitingLogin'));
    return row;
  }

  /** Opens the window again (closed by hand, or Nexo restarted). */
  async browserOpen(wfId: string): Promise<void> {
    const row = this.loginRow(wfId);
    if (this.openingLogin.has(wfId)) return;
    const { reason, reasonMsg } = parseJson<BrowserLoginView>(row.browser_wait) ?? {};
    await this.waitForLogin(wfId, row.step, parseJson<BrowserLaunch>(row.browser_launch) ?? {}, { reason, reasonMsg });
  }

  /** The person logged in: the only way a browser step starts. Valid for this one launch. */
  async browserReady(wfId: string): Promise<void> {
    const check = () => {
      const row = this.loginRow(wfId);
      if (this.h.isRunning(row.task_id)) throw new HubError(msg('flow.taskBusy'));
      if (this.openingLogin.has(wfId)) throw new HubError(msg('flow.browserOpening'));
      return row;
    };
    if (!(await this.h.browser?.isOpen(check().task_id))) throw new HubError(msg('flow.browserWindowClosed'));
    // A second click, a cancel or a reopen may have won while the window was being checked.
    const row = check();
    const launch = parseJson<BrowserLaunch>(row.browser_launch) ?? {};
    const { url, fromRepo } = parseJson<BrowserLoginView>(row.browser_wait) ?? {};
    if (!url) throw new HubError(msg('flow.browserWindowClosed'));
    // browser_launch stays until the agent starts: a quota or manual pause before that must not lose its note.
    this.h.repo.updateWorkflowRun(wfId, { status: 'running', noteMsg: null, browserWait: null });
    this.h.repo.updateTask(row.task_id, { status: 'running' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    await this.startStep(wfId, row.step, { ...launch, browserReady: { url, fromRepo: !!fromRepo } }).catch((err) => {
      if (err instanceof HubError && err.msg.code === 'flow.browserWindowClosed') {
        // Closed while the agent was being prepared: back to waiting, as if it had been closed before confirming.
        this.launches.delete(wfId);
        this.h.repo.updateWorkflowRun(wfId, { status: 'paused', note: 'browser_login', browserWait: parseJson<BrowserLoginView>(row.browser_wait) });
        this.h.repo.updateTask(row.task_id, { status: 'review' });
        this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
        this.emitView(wfId);
      } else this.finish(wfId, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  /** A run launched outside the engine (provider switch, undo) on a browser step also waits. */
  async holdForLogin(taskId: string, launch: BrowserLaunch): Promise<boolean> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row) return false;
    if (this.isBrowserLogin(row)) {
      // Already waiting (e.g. the switch countdown ended meanwhile): it goes on waiting, for the new model.
      const held = parseJson<BrowserLaunch>(row.browser_launch) ?? {};
      const note = [held.note, launch.note].filter(Boolean).join('\n\n') || undefined;
      this.h.repo.updateWorkflowRun(row.id, { browserLaunch: { ...held, model: launch.model ?? held.model, note } });
      return true;
    }
    if (row.status !== 'running' || !this.onBrowserStep(row)) return false;
    await this.waitForLogin(row.id, row.step, { ...launch, keepBase: true });
    return true;
  }

  isBrowserRun(runId: string): boolean {
    return !!this.h.repo.browserReport(runId);
  }

  /** The user picked the Arena winner: the flow goes on from its work. */
  arenaPicked(wfId: string, i: number): void {
    const row = this.h.repo.workflowRun(wfId);
    if (!row || row.status !== 'running' || row.step !== i) return;
    const flow = this.def(row);
    this.h.repo.updateWorkflowRun(wfId, { noteMsg: null });
    if (i + 1 < flow.steps.length) {
      this.h.track(this.startStep(wfId, i + 1).catch((err) => this.finish(wfId, 'failed', toErrorMsg(err))));
    } else {
      this.finish(wfId, 'done');
    }
  }

  private finish(wfId: string, status: 'done' | 'failed' | 'cancelled' | 'paused', note?: Msg): void {
    const row = this.h.repo.workflowRun(wfId)!;
    this.h.repo.updateWorkflowRun(wfId, { status, noteMsg: note ?? null, ended: status !== 'paused' });
    if (status === 'done') {
      const task = this.h.repo.taskRow(row.task_id);
      this.h.emit({ t: 'workflow.finished', id: wfId, taskId: row.task_id, module: task?.module ?? '', slug: row.slug });
    }
    if (status !== 'done' && !this.h.isRunning(row.task_id)) {
      this.h.repo.updateTask(row.task_id, { status: 'todo' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    }
    this.emitView(wfId);
    if (status !== 'paused') this.release(wfId, row.task_id);
  }

  /** An ended flow launches nothing more and needs no window. */
  private release(wfId: string, taskId: string): void {
    this.launches.delete(wfId);
    // Still opening: waitForLogin closes it, unless another flow of the task needs it.
    if (!this.openingLogin.has(wfId)) void this.h.browser?.close(taskId).catch(() => undefined);
  }

  /**
   * The task was marked done during a login wait: a logged-in window must not stay behind. The flow goes on waiting,
   * and opens it again if asked. One still opening belongs to a wait that puts the task back in review.
   */
  closeWaitingWindow(taskId: string): void {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (row && this.isBrowserLogin(row) && !this.openingLogin.has(row.id)) void this.h.browser?.close(taskId).catch(() => undefined);
  }

  /** The task was merged: its open flow ends with it. */
  onMerged(taskId: string): void {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row) return;
    this.h.repo.updateWorkflowRun(row.id, { status: 'done', ended: true });
    this.emitView(row.id);
    this.release(row.id, taskId);
  }

  async pause(taskId: string, note: Msg = msg('flow.pausedByUser')): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || row.status !== 'running') return;
    // Status first: the cancelled runs then read as a pause, not a failure.
    this.h.repo.updateWorkflowRun(row.id, { status: 'paused', noteMsg: note });
    const par = this.parallelRuns.get(row.id);
    this.parallelRuns.delete(row.id);
    for (const runId of this.h.activeRunIds(taskId)) await this.h.stopRun(runId);
    if (par) await this.h.cleanupWorktrees(par.keys);
    // The run may have finished the last step meanwhile (the flow is then done).
    if (this.h.repo.workflowRun(row.id)?.status !== 'paused') return this.emitView(row.id);
    this.finish(row.id, 'paused', note);
  }

  /**
   * Canvas, live view: one more step on a flow run. A running or paused flow
   * runs it when its turn comes; a finished one starts it right away, from the
   * last step's handoff, in the same worktree.
   */
  async addStep(wfId: string, raw: unknown, at?: number): Promise<void> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    const parsed = StepSchema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      // "Invalid step: <issue>": the issue's code and params travel too, so the UI can translate the inner part.
      const coded = issue && zodIssueMsg(issue);
      throw new HubError(
        msg('flow.invalidStep', {
          ...(coded?.params ?? {}),
          detail: coded?.message ?? issue?.message ?? 'check its fields',
          ...(coded ? { issueCode: coded.code } : {}),
        }),
      );
    }
    const step = parsed.data;
    if (step.role === 'arena') throw new HubError(msg('flow.arenaFromEditor'));
    if (step.model && !this.h.hasModel(step.model)) throw new HubError(msg('flow.unknownModel', { model: step.model }));
    if (step.fallback && !this.h.hasModel(step.fallback)) throw new HubError(msg('flow.unknownFallback', { model: step.fallback }));
    if (row.status === 'failed' || row.status === 'cancelled') throw new HubError(msg('flow.endedIncomplete'));
    const task = this.h.repo.taskRow(row.task_id);
    if (!task) throw new HubError(msg('flow.taskGone'));
    const flow = this.def(row);
    if (flow.steps.length >= 12) throw new HubError(msg('flow.maxSteps'));
    const finished = row.status === 'done';
    if (finished) {
      if (task.status === 'done') throw new HubError(msg('flow.taskMerged'));
      if (this.h.isRunning(row.task_id)) throw new HubError(msg('flow.taskBusy'));
      const other = this.h.repo.openWorkflowFor(row.task_id);
      if (other && other.id !== wfId) throw new HubError(msg('flow.otherFlowOpen'));
    }
    // Only pending positions: after the step running now (or after all, if finished).
    const first = finished ? flow.steps.length : row.step + 1;
    const index = Math.min(Math.max(at ?? flow.steps.length, first), flow.steps.length);
    flow.steps.splice(index, 0, step);
    this.h.repo.updateWorkflowDef(wfId, flow);
    if (!finished) return this.emitView(wfId);
    if (step.role !== 'approval') {
      this.h.repo.updateTask(row.task_id, { status: 'running' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    }
    this.h.emit(noticeEvent('info', msg('flow.stepAdded', { flow: flow.name, ...stepParams(step) })));
    await this.startStep(wfId, index, { note: AGENT.stepNotes.addedAfterFinish }).catch((err) => {
      this.finish(wfId, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  /** Canvas, live view: drop a step that hasn't started yet. */
  removeStep(wfId: string, index: number): void {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    const flow = this.def(row);
    const started = row.status === 'done' || row.status === 'failed' || row.status === 'cancelled' || index <= row.step;
    if (started || index >= flow.steps.length) throw new HubError(msg('flow.onlyPendingSteps'));
    flow.steps.splice(index, 1);
    this.h.repo.updateWorkflowDef(wfId, flow);
    this.emitView(wfId);
  }

  async resume(taskId: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || row.status !== 'paused') throw new HubError(msg('flow.notPaused'));
    if (this.h.isRunning(taskId)) throw new HubError(msg('flow.taskAlreadyRunning'));
    const noteMsg = noteMsgOf(row);
    // By code; rows paused before Fase 18 have no code and keep their stored Spanish note.
    const budgetStop = noteMsg ? noteMsg.code === 'flow.budgetExhausted' : typeof row.note === 'string' && row.note.startsWith('Presupuesto');
    const flow = this.def(row);
    if (this.isBrowserLogin(row)) throw new HubError(msg('flow.browserLoginFirst'));
    if (this.isPublish(row)) throw new HubError(msg('flow.publishFirst'));
    if (this.isWaitingApproval(row, flow)) throw new HubError(msg('flow.approveFirst'));
    if (budgetStop) {
      // +50 % of the original budget on top of what's already spent, at least +50 % of the limit.
      const spent = this.h.repo.workflowStepRuns(row.id).reduce((a, r) => a + r.tokens, 0);
      const base = flow.budget?.tokens;
      const needed = base ? spent / base - 1 + BOOST_STEP : 0;
      this.h.repo.updateWorkflowRun(row.id, { boost: Math.max((row.boost ?? 0) + BOOST_STEP, needed) });
    }
    const stepRuns = this.h.repo.workflowStepRuns(row.id);
    const last = stepRuns.filter((r) => r.step === row.step).at(-1);
    const model = last && this.sameModel(last.model, !!row.auto);
    // Stopped mid-step: the step's earlier work is in the worktree, so its base stays the original one.
    const sameStep = stepRuns.at(-1)?.step === row.step;
    this.h.emit(noticeEvent('info', msg(budgetStop ? 'flow.resumedBoost' : 'flow.resumed', { flow: flow.name })));
    // The browser step never started (no window, no quota, paused before): keep what it was going to start with (note, model).
    const held = parseJson<BrowserLaunch>(row.browser_launch);
    await this.startStep(row.id, row.step, held ?? { model, note: AGENT.stepNotes.resumed(budgetStop), keepBase: sameStep });
  }

  async approve(wfId: string, note?: string, opts: { nextInstructions?: string; skipNext?: boolean } = {}): Promise<void> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    const flow = this.def(row);
    if (this.isBrowserLogin(row)) throw new HubError(msg('flow.browserLoginFirst'));
    if (this.isPublish(row)) throw new HubError(msg('flow.publishFirst'));
    if (!this.isWaitingApproval(row, flow)) throw new HubError(msg('flow.notWaitingApproval'));
    if (this.h.isRunning(row.task_id)) throw new HubError(msg('flow.taskBusy'));
    if (this.isCheckpoint(row)) return this.approveCheckpoint(wfId, row, flow, note, opts);
    const next = row.step + 1;
    if (next < flow.steps.length) {
      const nextStep = flow.steps[next]!;
      if (isParallelStep(nextStep) || nextStep.role !== 'approval') {
        this.h.repo.updateTask(row.task_id, { status: 'running' });
        this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
      }
      this.h.emit(noticeEvent('info', msg('flow.approved', { flow: flow.name, ...stepParams(nextStep) })));
      await this.startStep(wfId, next, { note: note?.trim() ? AGENT.stepNotes.approvalNote(note.trim()) : undefined }).catch((err) => {
        this.finish(wfId, 'failed', toErrorMsg(err));
        throw err;
      });
      return;
    }
    this.finish(wfId, 'done');
  }

  /** Continue from a checkpoint: optionally with new instructions for the next step, or skipping it. */
  private async approveCheckpoint(
    wfId: string,
    row: Record<string, any>,
    flow: Flow,
    note: string | undefined,
    opts: { nextInstructions?: string; skipNext?: boolean },
  ): Promise<void> {
    const i: number = row.step;
    const edited = opts.nextInstructions !== undefined;
    const text = opts.nextInstructions?.trim();
    if (edited) {
      const nextStep = flow.steps[i + 1];
      if (!nextStep || isParallelStep(nextStep) || nextStep.role === 'approval' || nextStep.role === 'arena') {
        throw new HubError(msg('flow.onlyPendingSteps'));
      }
      if (text) flow.steps[i + 1] = { ...nextStep, instructions: text.slice(0, 4000) };
      else {
        const { instructions: _drop, ...rest } = nextStep;
        flow.steps[i + 1] = rest as typeof nextStep;
      }
      this.h.repo.updateWorkflowDef(wfId, flow);
    }
    const target = opts.skipNext ? i + 2 : i + 1;
    if (opts.skipNext && flow.steps[i + 1]) {
      this.h.emit(noticeEvent('info', msg('flow.stepSkipped', { flow: flow.name, ...stepParams(flow.steps[i + 1]!) })));
    }
    this.h.repo.updateWorkflowRun(wfId, { checkpoint: null });
    if (target >= flow.steps.length) {
      this.finish(wfId, 'done');
      return;
    }
    const targetStep = flow.steps[target]!;
    if (isParallelStep(targetStep) || targetStep.role !== 'approval') {
      this.h.repo.updateTask(row.task_id, { status: 'running' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    }
    await this.startStep(wfId, target, { note: note?.trim() ? AGENT.stepNotes.approvalNote(note.trim()) : undefined }).catch((err) => {
      this.finish(wfId, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  async reject(wfId: string, note: string): Promise<void> {
    const row = this.h.repo.workflowRun(wfId);
    if (!row) throw new HubError(msg('flow.runGone'));
    const flow = this.def(row);
    if (this.isBrowserLogin(row)) throw new HubError(msg('flow.browserLoginFirst'));
    if (this.isPublish(row)) throw new HubError(msg('flow.publishFirst'));
    if (!this.isWaitingApproval(row, flow)) throw new HubError(msg('flow.notWaitingApproval'));
    if (!note?.trim()) throw new HubError(msg('flow.changesMissing'));
    if (this.h.isRunning(row.task_id)) throw new HubError(msg('flow.taskBusy'));
    if (this.isCheckpoint(row)) {
      // Redo the step just reviewed, on top of its own work; its base stays the original one.
      const i: number = row.step;
      this.h.repo.updateWorkflowRun(wfId, { checkpoint: null });
      this.h.repo.updateTask(row.task_id, { status: 'running' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
      this.h.emit(noticeEvent('info', msg('flow.changesRequested', { flow: flow.name, ...stepParams(flow.steps[i]!) })));
      await this.startStep(wfId, i, { note: AGENT.stepNotes.redoStep(note.trim()), keepBase: true }).catch((err) => {
        this.finish(wfId, 'failed', toErrorMsg(err));
        throw err;
      });
      return;
    }
    let prev = row.step - 1;
    while (prev >= 0) {
      const candidate = flow.steps[prev];
      if (candidate && (isParallelStep(candidate) || candidate.role !== 'approval')) break;
      prev--;
    }
    if (prev < 0) throw new HubError(msg('flow.noPreviousStep'));
    this.h.repo.updateTask(row.task_id, { status: 'running' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    this.h.emit(noticeEvent('info', msg('flow.changesRequested', { flow: flow.name, ...stepParams(flow.steps[prev]!) })));
    await this.startStep(wfId, prev, { note: AGENT.stepNotes.changesRequested(note.trim()) }).catch((err) => {
      this.finish(wfId, 'failed', toErrorMsg(err));
      throw err;
    });
  }

  async cancel(taskId: string): Promise<void> {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row) return;
    this.h.repo.updateWorkflowRun(row.id, { status: 'cancelled' });
    const par = this.parallelRuns.get(row.id);
    this.parallelRuns.delete(row.id);
    for (const runId of this.h.activeRunIds(taskId)) await this.h.stopRun(runId);
    if (par) await this.h.cleanupWorktrees(par.keys);
    this.finish(row.id, 'cancelled', msg('flow.cancelledByUser'));
  }

  /** Applies step.onFail if configured; returns true if the flow retries or pauses, false if no onFail applies. */
  private handleOnFail(wfId: string, row: Record<string, any>, flow: Flow, i: number, reason: string): boolean {
    const step = flow.steps[i]!;
    if (!step.onFail) return false;
    const target = resolveGoto(flow.steps, i, step.onFail.goto);
    if (target === undefined) return false;
    const attempts = parseAttempts(row.attempts);
    const used = attempts[String(i)] ?? 0;
    if (used < step.onFail.max) {
      attempts[String(i)] = used + 1;
      this.h.repo.updateWorkflowRun(wfId, { attempts });
      this.h.emit(
        noticeEvent(
          'warn',
          msg('flow.retrying', { ...stepParams(step), ...stepParams(flow.steps[target]!, 'target'), reason, attempt: used + 1, max: step.onFail.max }),
        ),
      );
      this.h.track(
        this.startStep(wfId, target, {
          note: AGENT.stepNotes.retry(agentStepLabel(step), used + 1, step.onFail.max, reason),
        }).catch((err) => this.finish(wfId, 'failed', toErrorMsg(err))),
      );
      return true;
    }
    const times = step.onFail.max;
    this.finish(wfId, 'paused', msg('flow.failedTimes', { ...stepParams(step), times }));
    this.h.emit(noticeEvent('warn', msg('flow.pausedAfterRetries', { flow: flow.name, ...stepParams(step), times })));
    return true;
  }

  // ── Hooks from the run pump ────────────────────────────────────────────────

  /** Whether the user-configured project test command should run after this step (Fase 7.3). */
  shouldRunTests(runId: string, changedFiles: boolean): boolean {
    const runRow = this.h.repo.runRow(runId);
    const wfId: string | undefined = runRow?.workflow_run_id ?? undefined;
    if (!wfId) return false;
    const row = this.h.repo.workflowRun(wfId);
    if (!row || row.status !== 'running') return false;
    const flow = this.def(row);
    if (runRow!.role === 'tester') return true;
    return !!flow.options.runTests && changedFiles;
  }

  /**
   * Called when a run ends. Returns true when the flow continues (another run
   * starts right away), so the task stays "En curso".
   */
  onRunFinished(run: Run, outcome: Outcome): boolean {
    const runRow = this.h.repo.runRow(run.id);
    const wfId: string | undefined = runRow?.workflow_run_id ?? undefined;
    if (!wfId) return false;
    const row = this.h.repo.workflowRun(wfId);
    if (!row) return false;
    const flow = this.def(row);
    const i: number = runRow!.step_index;

    // Parallel step branch: wait until all branches finish, then merge and advance.
    const par = this.parallelRuns.get(wfId);
    if (par && par.stepIndex === i) {
      if (row.status !== 'running' || outcome.cancelled) return false;
      par.outcomes.set(run.id, outcome);
      this.emitView(wfId);
      if (par.launched && par.outcomes.size >= par.expected) {
        this.finishParallel(wfId, par);
      }
      // Keep task 'running' while sibling branches or worktree merge run.
      return true;
    }

    // It did run, even if it ended before startStep noticed: its launch is spent.
    if (row.browser_launch && i === row.step && !outcome.cancelled && !this.isBrowserLogin(row)) this.h.repo.updateWorkflowRun(wfId, { browserLaunch: null });

    // Paused (budget, user) while the step was finishing well: resume goes to the next step.
    if (row.status === 'paused' && outcome.ok && !outcome.browserBlocked && i === row.step) {
      // Its card was never shown: resuming drafts again instead of skipping the publication.
      if (this.onPublishStep(row)) return false;
      if (i + 1 < flow.steps.length) this.h.repo.updateWorkflowRun(wfId, { step: i + 1 });
      else this.finish(wfId, 'done');
      return false;
    }
    // Paused, cancelled or handed to another model: someone else already decided.
    if (row.status !== 'running' || outcome.cancelled) return false;
    if (i !== row.step) return false;

    if (outcome.browserBlocked) {
      // Not a failure of the change: never goes to onFail or the fallback model.
      const blocked = outcome.browserBlocked;
      const model = this.sameModel(run.model.model, !!row.auto);
      this.h.track(this.waitForLogin(wfId, i, { model, note: AGENT.stepNotes.browserBlocked(blocked.reason ?? ''), keepBase: true }, blocked));
      return true;
    }
    if (outcome.ok) {
      if (this.onPublishStep(row)) {
        this.waitForPublish(wfId, i);
        return false;
      }
      if (i + 1 < flow.steps.length) {
        if (this.wantsCheckpoint(row, flow, i)) {
          this.pauseAtCheckpoint(wfId, i);
          return false;
        }
        const nextItem = flow.steps[i + 1];
        const nextIsApproval = !!nextItem && !isParallelStep(nextItem) && nextItem.role === 'approval';
        this.h.track(this.startStep(wfId, i + 1).catch((err) => this.finish(wfId, 'failed', toErrorMsg(err))));
        return !nextIsApproval;
      }
      this.finish(wfId, 'done');
      return false;
    }
    // Out of quota: the provider-switch flow (with its notice) takes over.
    if (outcome.quotaExhausted) return true;
    // Per-step fallback (SPEC §8.5): one retry on the fallback model (skipped for explicit report_step_result failures).
    const step = flow.steps[i]!;
    if (!isParallelStep(step) && !outcome.reportedFailure) {
      const tried = new Set(this.h.repo.workflowStepRuns(wfId).filter((r) => r.step === i).map((r) => r.model));
      const fallback = step.fallback && !tried.has(step.fallback) ? this.pickModel({ ...step, model: step.fallback, fallback: undefined }) : undefined;
      if (fallback) {
        this.h.emit(
          noticeEvent('warn', msg('flow.fallbackAfterFailure', { ...stepParams(step), model: run.model.label, fallback: this.h.modelRef(fallback).label })),
        );
        this.h.track(
          this.startStep(wfId, i, { model: fallback, note: AGENT.stepNotes.modelFailed(outcome.error), keepBase: true }).catch((err) =>
            this.finish(wfId, 'failed', toErrorMsg(err)),
          ),
        );
        return true;
      }
    }
    // Conditional retry (Fase 6.3): jump back to an earlier step up to onFail.max times.
    if (this.handleOnFail(wfId, row, flow, i, outcome.error ?? NO_DETAIL)) {
      return this.h.repo.workflowRun(wfId)?.status === 'running';
    }
    this.finish(wfId, 'failed', stepFailedMsg(step, outcome.error));
    return false;
  }

  /** The switch found nowhere to go: the flow can't continue now. */
  onStuck(taskId: string, reason: Msg): void {
    const row = this.h.repo.openWorkflowFor(taskId);
    if (!row || row.status !== 'running' || this.h.isRunning(taskId)) return;
    this.finish(row.id, 'paused', msg('flow.noQuota', nestMsg('reason', reason)));
  }

  /** Budgets (SPEC §8.5): alert at 80 %; at 100 % pause or switch to the fallback. */
  onUsage(run: Run): void {
    // Arena contenders count towards the flow's tokens but are never switched or paused one by one.
    if (run.arenaId) return;
    const runRow = this.h.repo.runRow(run.id);
    const wfId: string | undefined = runRow?.workflow_run_id ?? undefined;
    if (!wfId) return;
    const row = this.h.repo.workflowRun(wfId);
    if (!row || row.status !== 'running') return;
    const flow = this.def(row);
    const i: number = runRow!.step_index;
    const step = flow.steps[i];
    if (!step) return;
    const boost = row.boost ?? 0;
    const runs = this.h.repo.workflowStepRuns(wfId);
    const stepTokens = runs.filter((r) => r.step === i).reduce((a, r) => a + r.tokens, 0);
    const flowTokens = runs.reduce((a, r) => a + r.tokens, 0);
    const stepMax = isParallelStep(step) ? undefined : step.maxTokens;
    const stepFallback = isParallelStep(step) ? undefined : step.fallback;
    // `step` is the 1-based step number, 0 for the whole flow (the templates pick the wording with it).
    const checks = [
      { scope: `step ${i + 1}`, step: i + 1, used: stepTokens, limit: stepMax && stepMax * (1 + boost) },
      { scope: 'flow', step: 0, used: flowTokens, limit: flow.budget && flow.budget.tokens * (1 + boost) },
    ];
    let changed = false;
    for (const c of checks) {
      const level = budgetLevel(c.used, c.limit);
      if (level === 'ok') continue;
      const key = `${wfId}:${c.scope}:${boost}:${level}`;
      if (this.alerted.has(key)) continue;
      this.alerted.add(key);
      changed = true;
      const pct = Math.round((c.used / c.limit!) * 100);
      if (level === 'warn') {
        this.h.emit(noticeEvent('warn', msg('flow.budgetWarning', { flow: flow.name, step: c.step, pct, used: fmt(c.used), limit: fmt(c.limit!) })));
        continue;
      }
      const useFallback =
        c.step !== 0 && flow.budget?.onExceed === 'fallback' && stepFallback && run.model.model !== stepFallback && this.h.routing.hasQuota(this.h.modelRef(stepFallback).provider);
      if (useFallback) {
        this.h.repo.updateWorkflowRun(wfId, { boost: boost + BOOST_STEP });
        this.h.emit(noticeEvent('warn', msg('flow.budgetFallback', { flow: flow.name, step: c.step, fallback: this.h.modelRef(stepFallback).label })));
        this.h.track(this.switchStepModel(wfId, i, stepFallback, AGENT.stepNotes.stepBudgetExhausted(run.model.label)));
      } else {
        const amounts = { step: c.step, used: fmt(c.used), limit: fmt(c.limit!) };
        this.h.emit(noticeEvent('warn', msg('flow.budgetPaused', { flow: flow.name, ...amounts })));
        this.h.track(this.pause(row.task_id, msg('flow.budgetExhausted', amounts)));
      }
      break;
    }
    if (changed) this.emitView(wfId);
  }

  private async switchStepModel(wfId: string, i: number, model: string, note: string): Promise<void> {
    const row = this.h.repo.workflowRun(wfId)!;
    // Mark paused while stopping, so the cancelled run isn't read as the step ending.
    this.h.repo.updateWorkflowRun(wfId, { status: 'paused' });
    const runId = this.h.activeRunId(row.task_id);
    if (runId) await this.h.stopRun(runId);
    const now = this.h.repo.workflowRun(wfId)!;
    if (now.status === 'done') return;
    // The step ended on its own meanwhile: carry on with the next one.
    if (now.step !== i) return this.startStep(wfId, now.step);
    await this.startStep(wfId, i, { model, note, keepBase: true });
  }

  // ── Triggers (SPEC §9.3) ───────────────────────────────────────────────────

  /** task_level_gte: a classified task that nobody started yet gets the matching flow. */
  autoApply(taskId: string, level: number): void {
    const task = this.h.repo.taskRow(taskId);
    if (!task || task.status !== 'todo' || this.h.isRunning(taskId) || this.h.repo.openWorkflowFor(taskId)) return;
    if (this.h.repo.lastRun(taskId)) return;
    const match = flowForLevel(this.h.library.valid(), level);
    if (!match) return;
    this.h.emit(noticeEvent('info', msg('flow.autoApplied', { level, flow: match.flow.name })));
    this.h.track(this.apply(taskId, match.slug, { auto: true }));
  }

  /** schedule: create the task and run the flow on it. */
  onSchedule(entry: LoadedFlow): void {
    if (entry.flow.trigger.type !== 'schedule') return;
    const description = SCHEDULED_TASK_DESCRIPTION[this.h.locale?.() ?? 'es'](entry.flow.name);
    const task = this.h.createTask(entry.flow.trigger.task, description, { skipTriggers: true });
    this.h.emit(noticeEvent('info', msg('flow.scheduledStarted', { flow: entry.flow.name })));
    this.h.track(this.apply(task.id, entry.slug, { auto: true }));
  }

  // ── Generation (SPEC §9.2, path 1) ─────────────────────────────────────────

  async generate(
    description: string,
    models: { id: string; label: string }[],
    extra?: { suggestedCommands?: string[]; source?: string },
  ): Promise<void> {
    const known = new Set(models.map((m) => m.id));
    const answer = await this.h.routing.structured(generatePrompt(description, models, this.h.locale?.() ?? 'es'), GENERATE_SCHEMA, (out) => {
      const r = validateFlow(extractFlowObject(out), known);
      return r.ok ? r : undefined;
    });
    if (!answer) throw new HubError(msg('flow.generateFailed'));
    const { value, usage, model } = answer;
    if (usage) this.h.repo.insertUsage({ runId: '', taskId: '', model, ...usage });
    if (!value.ok) return;
    this.h.emit({
      t: 'flow.generated',
      yaml: flowToYaml(value.flow),
      model: model.label,
      warnings: value.warnings.map((w) => `${w.path}: ${w.message}`),
      ...(value.warnings.length ? { issues: value.warnings } : {}),
      ...(extra?.suggestedCommands?.length ? { suggestedCommands: extra.suggestedCommands } : {}),
      ...(extra?.source ? { source: extra.source } : {}),
    });
  }
}

function fmt(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

/** `{ days, time }` for the `flow.*Quota` templates: days from today and a 24 h time, valid in both languages. */
export function whenParams(iso: string, now = new Date()): { days: number; time: string } {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  return { days: Math.max(0, Math.round((day(d) - day(now)) / 86_400_000)), time };
}

function stepFailedMsg(step: FlowStepItem, error?: string): Msg {
  return error ? msg('flow.stepFailed', { ...stepParams(step), error }) : msg('flow.stepFailedNoDetail', stepParams(step));
}
