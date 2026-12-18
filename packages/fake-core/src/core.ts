import {
  ListenerSet,
  msg,
  type ActiveAgent,
  type Building,
  type HubCommand,
  type HubEvent,
  type HubTransport,
  type ModelRef,
  type QuotaWindow,
  type Role,
  type Snapshot,
  type Task,
  type WorkflowView,
} from '@hub/shared';
import { MODELS, initialBuildings, initialQuotas, initialTasks } from './data';

export interface FakeCoreOptions {
  /** Milliseconds per workflow step. */
  stepMs?: number;
  /** Seconds before an unanswered provider switch happens on its own (SPEC §7.4). */
  switchCountdownS?: number;
  /** Start the demo workflow loop automatically. */
  autoplay?: boolean;
  now?: () => Date;
}

const WORKFLOW_STEPS: { role: Role; model: ModelRef; agents: number }[] = [
  { role: 'planner', model: MODELS.carbon, agents: 1 },
  { role: 'implementer', model: MODELS.neon, agents: 2 },
  { role: 'reviewer', model: MODELS.sonnet, agents: 1 },
  { role: 'tester', model: MODELS.hydrogen, agents: 1 },
];

const DEMO_TASK = 't5';
const DEMO_MODULE = 'reportes';
const MAX_DEMO_FLOORS = 3;

interface PendingSwitch {
  taskId: string;
  from: ModelRef;
  to: ModelRef;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Simulated orchestrator. Produces the same HubEvent stream the real core will,
 * so the UI can be built and demoed before any CLI is wired (PLAN Fase 0).
 */
export class FakeCore implements HubTransport {
  private listeners = new ListenerSet();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private tasks: Task[] = initialTasks();
  private buildings: Building[] = initialBuildings();
  private quotas: QuotaWindow[];
  private xp = 220 + 7 * 500;
  private streakDays = 6;
  private stepIndex = -1;
  private pending?: PendingSwitch;
  /** Last confirmed switch per task, so it can be undone. */
  private lastSwitch = new Map<string, { from: ModelRef; to: ModelRef }>();
  private readonly stepMs: number;
  private readonly switchCountdownS: number;
  private readonly now: () => Date;

  constructor(opts: FakeCoreOptions = {}) {
    this.stepMs = opts.stepMs ?? 7_000;
    this.switchCountdownS = opts.switchCountdownS ?? 6;
    this.now = opts.now ?? (() => new Date());
    this.quotas = initialQuotas(this.now());
    if (opts.autoplay ?? true) {
      this.later(2_000, () => this.advanceWorkflow());
      this.every(5_000, () => this.driftQuotas());
    }
  }

  subscribe(listener: (e: HubEvent) => void): () => void {
    return this.listeners.add(listener);
  }

  send(cmd: HubCommand): void {
    switch (cmd.c) {
      case 'hello':
        this.emit({ t: 'snapshot', snapshot: this.snapshot() });
        break;
      case 'dev.simulateQuota':
        this.simulateQuota(cmd.provider, cmd.pct);
        break;
      case 'switch.confirm':
        this.confirmSwitch(cmd.taskId);
        break;
      case 'switch.cancel':
        this.cancelSwitch(cmd.taskId);
        break;
      case 'switch.undo':
        this.undoSwitch(cmd.taskId);
        break;
      case 'task.update': {
        // Kanban moves in the simulator (running is owned by the agents).
        const t = this.tasks.find((x) => x.id === cmd.taskId);
        if (t && cmd.status && cmd.status !== 'running' && t.status !== 'running') {
          t.status = cmd.status;
          this.emit({ t: 'task.updated', task: structuredClone(t) });
        }
        break;
      }
    }
  }

  close(): void {
    for (const t of this.timers) {
      clearTimeout(t);
      clearInterval(t);
    }
    this.timers.clear();
    this.listeners.clear();
  }

  snapshot(): Snapshot {
    return {
      mode: 'simulated',
      models: Object.values(MODELS),
      runs: [],
      projectName: 'reservas-app',
      defaultModel: MODELS.neon,
      tasks: structuredClone(this.tasks),
      buildings: structuredClone(this.buildings),
      quotas: structuredClone(this.quotas),
      workflow: this.workflowView(),
      player: this.player(),
    };
  }

  // ── Workflow demo ─────────────────────────────────────────────────────────

  private workflowView(): WorkflowView {
    return {
      slug: 'feature-completa',
      name: 'Feature completa',
      module: DEMO_MODULE,
      taskId: DEMO_TASK,
      steps: WORKFLOW_STEPS.map((s, i) => ({
        role: s.role,
        model: s.model,
        state: i < this.stepIndex ? 'done' : i === this.stepIndex ? 'active' : 'pending',
      })),
    };
  }

  private advanceWorkflow(): void {
    this.stepIndex += 1;
    const building = this.building(DEMO_MODULE);
    const task = this.task(DEMO_TASK);

    if (this.stepIndex >= WORKFLOW_STEPS.length) {
      building.activeAgents = [];
      building.currentStage = undefined;
      building.floorsEarned = building.floorsEarned >= MAX_DEMO_FLOORS ? 0 : building.floorsEarned + 1;
      task.status = 'done';
      this.emit({ t: 'task.updated', task: { ...task } });
      this.emit({ t: 'workflow.updated', workflow: this.workflowView() });
      this.emit({ t: 'workflow.finished', id: 'wf_demo', taskId: DEMO_TASK, module: DEMO_MODULE, slug: 'feature-completa' });
      this.gainXp(120, 'Flujo terminado: Feature completa');
      this.emitCity();
      // Restart the demo after a pause.
      this.later(6_000, () => {
        this.stepIndex = -1;
        task.status = 'todo';
        task.tokens = 0;
        this.emit({ t: 'task.updated', task: { ...task } });
        this.emit({ t: 'workflow.updated', workflow: this.workflowView() });
        this.later(2_000, () => this.advanceWorkflow());
      });
      return;
    }

    const step = WORKFLOW_STEPS[this.stepIndex]!;
    building.activeAgents = Array.from({ length: step.agents }, (_, i): ActiveAgent => ({
      runId: `demo-${this.stepIndex}-${i}`,
      provider: step.model.provider,
      model: step.model.model,
      role: step.role,
      file: i === 0 ? 'src/reportes/export-csv.ts' : 'src/reportes/csv.spec.ts',
    }));
    building.currentStage = {
      workflow: 'Feature completa',
      step: this.stepIndex + 1,
      total: WORKFLOW_STEPS.length,
      role: step.role,
    };
    task.status = 'running';
    task.model = step.model;
    task.tokens += 18_000 + Math.round(Math.random() * 9_000);

    this.emit({ t: 'task.updated', task: { ...task } });
    this.emit({
      t: 'workflow.step',
      taskId: DEMO_TASK,
      module: DEMO_MODULE,
      step: this.stepIndex + 1,
      total: WORKFLOW_STEPS.length,
      role: step.role,
    });
    this.emit({ t: 'workflow.updated', workflow: this.workflowView() });
    this.emitCity();
    this.later(this.stepMs, () => this.advanceWorkflow());
  }

  // ── Quotas and provider switch ────────────────────────────────────────────

  private driftQuotas(): void {
    for (const q of this.quotas) {
      if (q.window !== '5h' || q.usedPct >= 94) continue;
      q.usedPct = Math.min(94, +(q.usedPct + Math.random() * 0.6).toFixed(1));
      this.emit({ t: 'quota.updated', window: { ...q } });
    }
  }

  private simulateQuota(provider: 'claude' | 'gemini', pct: number): void {
    const task = this.tasks.find((t) => t.status === 'running' && t.model.provider === provider);
    const quota = this.quotas.find(
      (q) => q.window === '5h' && q.provider === provider && (!task || q.model === task.model.model),
    );
    if (quota) {
      quota.usedPct = pct;
      this.emit({ t: 'quota.updated', window: { ...quota } });
    }
    if (!task || pct < 95 || this.pending) return;

    const to = provider === 'claude' ? MODELS.neon : MODELS.sonnet;
    const autoAt = new Date(this.now().getTime() + this.switchCountdownS * 1_000);
    const timer = this.later(this.switchCountdownS * 1_000, () => this.confirmSwitch(task.id));
    this.pending = { taskId: task.id, from: task.model, to, timer };
    // Coded like the real core, so the notice is painted in the UI language.
    const reasonMsg = msg('quota.switch.sessionAt', { model: task.model.label, pct });
    this.emit({
      t: 'switch.proposed',
      taskId: task.id,
      from: task.model,
      to,
      reason: reasonMsg.message,
      reasonMsg,
      autoAt: autoAt.toISOString(),
    });
  }

  private confirmSwitch(taskId: string): void {
    const p = this.pending;
    if (!p || p.taskId !== taskId) return;
    this.clear(p.timer);
    this.pending = undefined;
    this.applyModel(taskId, p.to);
    this.lastSwitch.set(taskId, { from: p.from, to: p.to });
    this.emit({ t: 'switch.confirmed', taskId });
    this.emit({ t: 'handoff.written', taskId, handoffId: `h-${taskId}-${Date.now()}` });
  }

  private cancelSwitch(taskId: string): void {
    const p = this.pending;
    if (!p || p.taskId !== taskId) return;
    this.clear(p.timer);
    this.pending = undefined;
    this.emit({ t: 'switch.cancelled', taskId });
  }

  private undoSwitch(taskId: string): void {
    const last = this.lastSwitch.get(taskId);
    if (!last) return;
    this.lastSwitch.delete(taskId);
    this.applyModel(taskId, last.from);
    this.emit({ t: 'switch.undone', taskId });
  }

  private applyModel(taskId: string, model: ModelRef): void {
    const task = this.task(taskId);
    task.model = model;
    const building = this.buildings.find((x) => x.module === task.module);
    if (building) {
      building.activeAgents = building.activeAgents.map((a) => ({
        ...a,
        provider: model.provider,
        model: model.model,
      }));
    }
    this.emit({ t: 'task.updated', task: { ...task } });
    this.emitCity();
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private gainXp(amount: number, reason: string): void {
    this.xp += amount;
    this.emit({ t: 'xp.gained', amount, reason });
  }

  private player() {
    return { xp: this.xp, level: Math.floor(this.xp / 500) + 1, streakDays: this.streakDays };
  }

  private emitCity(): void {
    this.emit({ t: 'city.updated', buildings: structuredClone(this.buildings) });
  }

  private emit(e: HubEvent): void {
    this.listeners.emit(e);
  }

  private task(id: string): Task {
    const t = this.tasks.find((x) => x.id === id);
    if (!t) throw new Error(`unknown task ${id}`);
    return t;
  }

  private building(module: string): Building {
    const bld = this.buildings.find((x) => x.module === module);
    if (!bld) throw new Error(`unknown module ${module}`);
    return bld;
  }

  private later(ms: number, fn: () => void): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => {
      this.timers.delete(t);
      fn();
    }, ms);
    this.timers.add(t);
    return t;
  }

  private every(ms: number, fn: () => void): void {
    this.timers.add(setInterval(fn, ms));
  }

  private clear(t: ReturnType<typeof setTimeout>): void {
    clearTimeout(t);
    this.timers.delete(t);
  }
}

export function createFakeCore(opts?: FakeCoreOptions): FakeCore {
  return new FakeCore(opts);
}
