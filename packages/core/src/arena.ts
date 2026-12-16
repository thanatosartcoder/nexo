import { newId, now, type HubDb } from '@hub/db';
import type { ArenaView, HubEvent, ModelRef, Run, TaskDiff } from '@hub/shared';
import { adoptArenaWorktree, headOf, removeTaskWorktree, taskDiff } from './git';
import type { CoreRepo } from './repo';
import type { StepContext } from './workflow-engine';

type Row = Record<string, any>;

export interface ArenaHost {
  db: HubDb;
  repo: CoreRepo;
  repoPath: string;
  emit(e: HubEvent): void;
  modelRef(id: string): ModelRef;
  hasQuota(model: string): boolean;
  startRun(taskId: string, opts: { model: string; prompt?: string; step?: StepContext; arena: { id: string; key: string } }): Promise<Run>;
  cancelRun(runId: string): Promise<void>;
  isRunning(taskId: string): boolean;
  /** A flow's Arena step got its winner: the flow moves on. */
  onPicked(arena: { workflowRunId?: string; step?: number; taskId: string }): void;
  /** Worktree key of each contender: <task>--<n>. */
  keyFor(taskId: string, n: number): string;
}

/**
 * Arena (SPEC §9.1, §12.1): the same task on 2–3 models at once, each in its own
 * worktree branched from the task's work so far. When all finish the user compares
 * them side by side and picks one; the winner becomes the task's worktree.
 */
export class Arenas {
  /** Arenas whose results are being computed: contenders finishing together must not race on git. */
  private readonly closing = new Set<string>();

  constructor(private readonly h: ArenaHost) {}

  private row(id: string): Row | undefined {
    return this.h.db.prepare('SELECT * FROM arenas WHERE id = ?').get(id) as Row | undefined;
  }

  openFor(taskId: string): Row | undefined {
    return this.h.db.prepare("SELECT * FROM arenas WHERE task_id = ? AND status IN ('running', 'choosing') ORDER BY started_at DESC LIMIT 1").get(taskId) as Row | undefined;
  }

  private runsOf(id: string): Row[] {
    return this.h.db.prepare('SELECT * FROM runs WHERE arena_id = ? ORDER BY started_at, id').all(id) as Row[];
  }

  view(id: string): ArenaView | undefined {
    const row = this.row(id);
    if (!row) return undefined;
    const stats = (row.stats ? JSON.parse(row.stats) : {}) as Record<string, { files: number; additions: number; deletions: number }>;
    const wf = row.workflow_run_id ? this.h.repo.workflowRun(row.workflow_run_id) : undefined;
    return {
      id: row.id,
      taskId: row.task_id,
      status: row.status,
      winnerRunId: row.winner_run_id ?? undefined,
      startedAt: row.started_at,
      ...(wf ? { workflow: { name: wf.name, step: (row.step ?? 0) + 1, total: JSON.parse(wf.def).steps.length } } : {}),
      entries: this.runsOf(id).map((r) => {
        const run = this.h.repo.run(r.id)!;
        return {
          runId: r.id,
          model: run.model,
          status: run.status,
          tokens: run.tokens,
          summary: run.summary,
          durationMs: r.ended_at ? Date.parse(r.ended_at) - Date.parse(r.started_at) : undefined,
          ...(stats[r.id] ?? {}),
        };
      }),
    };
  }

  views(limit = 20): ArenaView[] {
    return (this.h.db.prepare('SELECT id FROM arenas ORDER BY started_at DESC LIMIT ?').all(limit) as Row[]).map((r) => this.view(r.id)!);
  }

  private emitView(id: string): void {
    const arena = this.view(id);
    if (arena) this.h.emit({ t: 'arena.updated', arena });
  }

  async start(taskId: string, models: string[], opts: { prompt?: string; step?: StepContext; workflowRunId?: string; stepIndex?: number } = {}): Promise<ArenaView> {
    const task = this.h.repo.taskRow(taskId);
    if (!task) throw new Error(`No existe la tarea ${taskId}`);
    const unique = [...new Set(models)];
    if (unique.length < 2 || unique.length > 3) throw new Error('La Arena necesita 2 o 3 modelos distintos.');
    if (this.h.isRunning(taskId)) throw new Error('Espera a que termine la ejecución en curso antes de abrir una Arena.');
    if (this.openFor(taskId)) throw new Error('Esta tarea ya tiene una Arena abierta.');
    const missing = unique.filter((m) => !this.h.hasQuota(m));
    if (missing.length) throw new Error(`Sin cuota ahora: ${missing.map((m) => this.h.modelRef(m).label).join(', ')}.`);

    const id = newId('arena');
    this.h.db
      .prepare('INSERT INTO arenas (id, task_id, workflow_run_id, step, models, status, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, taskId, opts.workflowRunId ?? null, opts.stepIndex ?? null, JSON.stringify(unique), 'running', now());
    const prompt =
      opts.prompt ??
      [
        'Arena: otros modelos resuelven esta misma tarea en paralelo y el usuario elegirá la mejor solución. Hazla completa y explica tus decisiones al final.',
        '',
        task.title,
        task.description,
      ]
        .filter((x) => x !== undefined && x !== null)
        .join('\n');
    try {
      for (const [n, model] of unique.entries()) {
        await this.h.startRun(taskId, { model, prompt, step: opts.step, arena: { id, key: this.h.keyFor(taskId, n + 1) } });
        if (n === 0) {
          // Every contender branches from the same commit: remember it for the diffs.
          const base = await headOf(this.h.repoPath, `hub/${this.h.keyFor(taskId, 1)}`);
          this.h.db.prepare('UPDATE arenas SET base_commit = ? WHERE id = ?').run(base, id);
        }
      }
    } catch (err) {
      await this.cancel(id);
      throw err;
    }
    const runs = this.runsOf(id);
    if (runs.every((r) => r.status !== 'running')) {
      // Everyone finished while the last ones were still being launched.
      await this.onRunFinished(this.h.repo.run(runs.at(-1)!.id)!);
    } else {
      this.h.repo.updateTask(taskId, { status: 'running' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(taskId)! });
    }
    this.emitView(id);
    return this.view(id)!;
  }

  /** A contender finished: once all did, compute their diffs and wait for the pick. */
  async onRunFinished(run: Run): Promise<void> {
    const id = run.arenaId;
    const row = id ? this.row(id) : undefined;
    if (!id || !row || row.status !== 'running' || this.closing.has(id)) return;
    const runs = this.runsOf(id);
    // A fast contender can finish before the others are even launched.
    const expected = (JSON.parse(row.models) as string[]).length;
    if (runs.length < expected || runs.some((r) => r.status === 'running')) return this.emitView(id);
    this.closing.add(id);
    try {
      await this.close(row, runs);
    } finally {
      this.closing.delete(id);
    }
  }

  private async close(row: Row, runs: Row[]): Promise<void> {
    const id = row.id as string;
    const stats: Record<string, { files: number; additions: number; deletions: number }> = {};
    for (const [n, r] of runs.entries()) {
      const diff = await this.diffFor(row, n + 1).catch(() => undefined);
      if (diff?.available) {
        stats[r.id] = {
          files: diff.files.length,
          additions: diff.files.reduce((s, f) => s + f.additions, 0),
          deletions: diff.files.reduce((s, f) => s + f.deletions, 0),
        };
      }
    }
    const anyOk = runs.some((r) => r.status === 'done');
    this.h.db.prepare('UPDATE arenas SET status = ?, stats = ? WHERE id = ?').run(anyOk ? 'choosing' : 'cancelled', JSON.stringify(stats), id);
    if (!anyOk) await this.cleanup(row);
    this.h.repo.updateTask(row.task_id, { status: anyOk ? 'review' : 'todo' });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    this.h.emit({
      t: 'notice',
      tone: anyOk ? 'info' : 'warn',
      message: anyOk ? 'Arena lista: compara las propuestas y elige la ganadora.' : 'Ninguna propuesta de la Arena terminó bien.',
    });
    this.emitView(id);
  }

  private diffFor(row: Row, n: number): Promise<TaskDiff> {
    return taskDiff(this.h.repoPath, this.h.keyFor(row.task_id, n), row.base_commit ?? undefined).then((d) => ({ ...d, taskId: row.task_id }));
  }

  async diff(id: string, runId: string): Promise<TaskDiff> {
    const row = this.row(id);
    if (!row) throw new Error('Esa Arena ya no existe.');
    const n = this.runsOf(id).findIndex((r) => r.id === runId) + 1;
    if (!n) throw new Error('Esa propuesta no es de esta Arena.');
    if (row.status === 'done' || row.status === 'cancelled') return { taskId: row.task_id, available: false, reason: 'La Arena ya terminó.', files: [] };
    return this.diffFor(row, n);
  }

  async pick(id: string, runId: string): Promise<void> {
    const row = this.row(id);
    if (!row) throw new Error('Esa Arena ya no existe.');
    if (row.status !== 'choosing') throw new Error(row.status === 'running' ? 'Espera a que terminen todas las propuestas.' : 'Esta Arena ya terminó.');
    const runs = this.runsOf(id);
    const n = runs.findIndex((r) => r.id === runId) + 1;
    if (!n) throw new Error('Esa propuesta no es de esta Arena.');
    if (runs[n - 1]!.status !== 'done') throw new Error('Esa propuesta no terminó bien: elige otra.');
    await adoptArenaWorktree(this.h.repoPath, row.task_id, this.h.keyFor(row.task_id, n));
    for (const [i] of runs.entries()) {
      if (i + 1 !== n) await removeTaskWorktree(this.h.repoPath, this.h.keyFor(row.task_id, i + 1)).catch(() => undefined);
    }
    this.h.db.prepare("UPDATE arenas SET status = 'done', winner_run_id = ?, ended_at = ? WHERE id = ?").run(runId, now(), id);
    const winner = this.h.repo.run(runId)!;
    this.h.repo.updateTask(row.task_id, { status: 'review', model: winner.model.model });
    this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    this.h.emit({ t: 'notice', tone: 'info', message: `Ganó ${winner.model.label}: su propuesta es ahora el trabajo de la tarea.` });
    this.emitView(id);
    this.h.onPicked({ workflowRunId: row.workflow_run_id ?? undefined, step: row.step ?? undefined, taskId: row.task_id });
  }

  async cancel(id: string): Promise<void> {
    const row = this.row(id);
    if (!row || row.status === 'done' || row.status === 'cancelled') return;
    this.h.db.prepare("UPDATE arenas SET status = 'cancelled', ended_at = ? WHERE id = ?").run(now(), id);
    for (const r of this.runsOf(id)) if (r.status === 'running') await this.h.cancelRun(r.id);
    await this.cleanup(row);
    if (!this.h.isRunning(row.task_id)) {
      this.h.repo.updateTask(row.task_id, { status: 'todo' });
      this.h.emit({ t: 'task.updated', task: this.h.repo.task(row.task_id)! });
    }
    this.emitView(id);
  }

  private async cleanup(row: Row): Promise<void> {
    const models = JSON.parse(row.models) as string[];
    for (let n = 1; n <= models.length; n++) await removeTaskWorktree(this.h.repoPath, this.h.keyFor(row.task_id, n)).catch(() => undefined);
  }
}
