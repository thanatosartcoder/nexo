import { now, type GlobalDb, type HubDb } from '@hub/db';
import type { BrowserReport, CheckpointView, FixRef, ModelPrice, ModelRef, Msg, PublishDraft, PublishFailure, QuotaWindow, ReviewDraft, Role, RouteStep, Run, RunStatus, Task, TaskStatus } from '@hub/shared';
import { parseBrowserChecks } from './browser-report';

type Row = Record<string, any>;

/** An error sent to an agent (Fase 22 §4). `auto` = launched by the automatic mode. */
export interface AutomationJob {
  errorKey: string;
  taskId: string;
  kind: FixRef['kind'];
  auto: boolean;
  createdAt: string;
}

/** The draft of a task's pull request with the person's choices and the last failed attempt. */
export interface StoredPublishDraft {
  draft: PublishDraft;
  at: string;
  base?: string;
  excluded?: string[];
  failure?: PublishFailure;
}

function toAutomationJob(r: Row): AutomationJob {
  return { errorKey: r.error_key, taskId: r.task_id, kind: r.kind, auto: r.auto === 1, createdAt: r.created_at };
}

/** Settings keys shared across all open repos in a Workspace (ADR-0022). */
const GLOBAL_SETTING_KEYS = new Set(['router', 'default_model']);

/** Typed access to the tables the orchestrator owns (SPEC §13). */
export class CoreRepo {
  constructor(
    private readonly db: HubDb,
    private readonly modelRef: (id: string) => ModelRef,
    private readonly globalDb: GlobalDb = db,
    private readonly tokensSinceFn?: (provider: string, since: number) => number,
  ) {}

  /**
   * One-time migration from a single-repo DB into the shared global DB (ADR-0022).
   * Copies existing quotas, history, prices and global settings without overwriting
   * values already present in globalDb.
   */
  migrateToGlobal(): void {
    if (this.globalDb === this.db) return;

    const hasQuotas = ((this.globalDb.prepare('SELECT COUNT(*) AS n FROM quota_windows').get() as Row)?.n ?? 0) > 0;
    if (!hasQuotas) {
      for (const r of this.db.prepare('SELECT * FROM quota_windows').all() as Row[]) {
        this.globalDb
          .prepare(
            `INSERT OR IGNORE INTO quota_windows (provider, model, window, used_pct, resets_at, source, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(r.provider, r.model, r.window, r.used_pct, r.resets_at, r.source, r.updated_at);
      }
    }

    const hasSamples = ((this.globalDb.prepare('SELECT COUNT(*) AS n FROM quota_samples').get() as Row)?.n ?? 0) > 0;
    if (!hasSamples) {
      for (const r of this.db.prepare('SELECT * FROM quota_samples').all() as Row[]) {
        this.globalDb
          .prepare('INSERT INTO quota_samples (provider, window, used_pct, at) VALUES (?, ?, ?, ?)')
          .run(r.provider, r.window, r.used_pct, r.at);
      }
    }

    for (const r of this.db.prepare('SELECT * FROM model_prices').all() as Row[]) {
      this.globalDb
        .prepare(
          `INSERT OR IGNORE INTO model_prices (model, input_per_mtok, output_per_mtok, updated_at)
           VALUES (?, ?, ?, ?)`,
        )
        .run(r.model, r.input_per_mtok, r.output_per_mtok, r.updated_at);
    }

    for (const key of GLOBAL_SETTING_KEYS) {
      const local = (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined)?.value as
        | string
        | undefined;
      if (!local) continue;
      if (key === 'router') {
        // Keep repo-specific testCommand in the repo DB before copying router settings globally.
        try {
          const parsed = JSON.parse(local) as Record<string, unknown>;
          if (typeof parsed.testCommand === 'string' && parsed.testCommand && !this.setting('test_command')) {
            this.setSetting('test_command', parsed.testCommand);
          }
          delete parsed.testCommand;
          this.globalDb
            .prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)')
            .run(key, JSON.stringify(parsed));
        } catch {
          this.globalDb.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, local);
        }
      } else {
        this.globalDb.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, local);
      }
    }
  }

  ensureProject(id: string, name: string, repoPath: string): void {
    this.db.prepare('INSERT OR IGNORE INTO projects (id, name, repo_path, created_at) VALUES (?, ?, ?, ?)').run(id, name, repoPath, now());
  }

  // ── Tasks ──────────────────────────────────────────────────────────────────

  insertTask(t: {
    id: string;
    projectId: string;
    title: string;
    description?: string;
    baseBranch?: string;
    model: string;
    manual: boolean;
    ruleSlugs?: string[];
  }): void {
    const at = now();
    this.db
      .prepare(
        `INSERT INTO tasks (id, project_id, title, description, base_branch, level, status, module, assigned_model, manual_override, rule_slugs, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, NULL, 'todo', NULL, ?, ?, ?, ?, ?)`,
      )
      .run(t.id, t.projectId, t.title, t.description ?? null, t.baseBranch ?? null, t.model, t.manual ? 1 : 0, ruleSlugsJson(t.ruleSlugs), at, at);
  }

  updateTask(
    id: string,
    patch: {
      title?: string;
      description?: string | null;
      baseBranch?: string | null;
      status?: TaskStatus;
      module?: string;
      model?: string;
      manual?: boolean;
      level?: number;
      reasons?: string[];
      /** Coded heuristic reasons: stored instead of `reasons` when given (same column, Fase 18). */
      reasonMsgs?: Msg[];
      estimatedTokens?: number;
      ruleSlugs?: string[] | null;
      routeSteps?: RouteStep[];
      testUrl?: string | null;
    },
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const vals: (string | number | null)[] = [now()];
    if (patch.title !== undefined) (sets.push('title = ?'), vals.push(patch.title));
    if (patch.description !== undefined) (sets.push('description = ?'), vals.push(patch.description));
    if (patch.baseBranch !== undefined) (sets.push('base_branch = ?'), vals.push(patch.baseBranch));
    if (patch.status) (sets.push('status = ?'), vals.push(patch.status));
    if (patch.module) (sets.push('module = ?'), vals.push(patch.module));
    if (patch.model) (sets.push('assigned_model = ?'), vals.push(patch.model));
    if (patch.manual !== undefined) (sets.push('manual_override = ?'), vals.push(patch.manual ? 1 : 0));
    if (patch.level !== undefined) (sets.push('level = ?'), vals.push(patch.level));
    const reasons = patch.reasonMsgs ?? patch.reasons;
    if (reasons) (sets.push('level_reasons = ?'), vals.push(JSON.stringify(reasons)));
    if (patch.estimatedTokens !== undefined) (sets.push('estimated_tokens = ?'), vals.push(patch.estimatedTokens));
    if (patch.routeSteps !== undefined) (sets.push('route_steps = ?'), vals.push(JSON.stringify(patch.routeSteps)));
    if (patch.ruleSlugs !== undefined) (sets.push('rule_slugs = ?'), vals.push(ruleSlugsJson(patch.ruleSlugs)));
    if (patch.testUrl !== undefined) (sets.push('test_url = ?'), vals.push(patch.testUrl));
    this.db.prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  }

  taskRow(id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
  }

  task(id: string): Task | undefined {
    const r = this.taskRow(id);
    return r ? this.toTask(r) : undefined;
  }

  tasks(): Task[] {
    return (this.db.prepare('SELECT * FROM tasks ORDER BY created_at').all() as Row[]).map((r) => this.toTask(r));
  }

  prForTask(taskId: string): { number: number; url: string } | undefined {
    const r = this.db.prepare('SELECT number, url FROM pull_requests WHERE task_id = ? ORDER BY seen_at DESC LIMIT 1').get(taskId) as
      | { number: number; url: string }
      | undefined;
    return r ? { number: r.number, url: r.url } : undefined;
  }

  reviewDraft(taskId: string): ReviewDraft | undefined {
    const r = this.db.prepare('SELECT * FROM review_drafts WHERE task_id = ?').get(taskId) as Row | undefined;
    if (!r) return undefined;
    const pr = this.prForTask(taskId);
    return {
      taskId: r.task_id,
      summary: r.summary,
      comments: JSON.parse(r.comments || '[]'),
      ...(pr ? { prNumber: pr.number, prUrl: pr.url } : {}),
      ...(r.author_model ? { authorModel: r.author_model } : {}),
      at: r.at,
    };
  }

  publishDraft(taskId: string): StoredPublishDraft | undefined {
    const r = this.db.prepare('SELECT * FROM publish_drafts WHERE task_id = ?').get(taskId) as Row | undefined;
    if (!r) return undefined;
    return {
      draft: { title: r.title, body: r.body, commitMessage: r.commit_message, branch: r.branch },
      at: r.at,
      ...(r.base ? { base: r.base } : {}),
      ...(r.excluded ? { excluded: JSON.parse(r.excluded) as string[] } : {}),
      ...(r.failure ? { failure: JSON.parse(r.failure) as PublishFailure } : {}),
    };
  }

  /** The person's edits: `at` stays, because it tells the card when an agent wrote a new draft. */
  savePublishDraft(taskId: string, d: PublishDraft & { base?: string; excluded?: string[] }): void {
    this.db
      .prepare(
        `INSERT INTO publish_drafts (task_id, title, body, commit_message, branch, base, excluded, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET title = excluded.title, body = excluded.body, commit_message = excluded.commit_message,
           branch = excluded.branch, base = COALESCE(excluded.base, base), excluded = COALESCE(excluded.excluded, publish_drafts.excluded)`,
      )
      .run(taskId, d.title, d.body, d.commitMessage, d.branch, d.base ?? null, d.excluded ? JSON.stringify(d.excluded) : null, now());
  }

  setPublishFailure(taskId: string, failure: PublishFailure | null): void {
    this.db.prepare('UPDATE publish_drafts SET failure = ? WHERE task_id = ?').run(failure ? JSON.stringify(failure) : null, taskId);
  }

  deletePublishDraft(taskId: string): void {
    this.db.prepare('DELETE FROM publish_drafts WHERE task_id = ?').run(taskId);
  }

  /** Created when the agent starts; its `write_browser_report` fills summary and checks (Fase 27). */
  insertBrowserReport(r: { runId: string; url: string; fromRepo: boolean }): void {
    this.db.prepare('INSERT OR REPLACE INTO browser_reports (run_id, url, from_repo, at) VALUES (?, ?, ?, ?)').run(r.runId, r.url, r.fromRepo ? 1 : 0, now());
  }

  browserReport(runId: string): BrowserReport | undefined {
    return toBrowserReport(this.db.prepare('SELECT * FROM browser_reports WHERE run_id = ?').get(runId) as Row | undefined);
  }

  lastBrowserReport(taskId: string): BrowserReport | undefined {
    return toBrowserReport(
      this.db
        .prepare('SELECT b.* FROM browser_reports b JOIN runs r ON r.id = b.run_id WHERE r.task_id = ? ORDER BY b.at DESC, b.rowid DESC LIMIT 1')
        .get(taskId) as Row | undefined,
    );
  }

  private toTask(r: Row): Task {
    const tokens = this.db
      .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS n FROM usage_events WHERE task_id = ?')
      .get(r.id) as { n: number };
    const reviewDraft = this.reviewDraft(r.id);
    const browserReport = this.lastBrowserReport(r.id);
    const ruleSlugs = parseRuleSlugs(r.rule_slugs);
    const routeSteps = parseRouteSteps(r.route_steps);
    return {
      id: r.id,
      title: r.title,
      ...(r.description ? { description: r.description } : {}),
      ...(r.base_branch ? { baseBranch: r.base_branch } : {}),
      level: r.level ?? 3,
      status: r.status,
      module: r.module ?? '—',
      model: this.modelRef(r.assigned_model),
      tokens: tokens.n,
      workflowSlug: r.workflow_slug ?? undefined,
      manual: !!r.manual_override,
      ...levelReasons(r.level_reasons),
      estimatedTokens: r.estimated_tokens ?? undefined,
      queuedAt: r.queued_at ?? undefined,
      ...(ruleSlugs.length ? { ruleSlugs } : {}),
      ...(routeSteps ? { routeSteps } : {}),
      ...(reviewDraft ? { reviewDraft } : {}),
      ...(r.test_url ? { testUrl: r.test_url } : {}),
      ...(browserReport ? { browserReport } : {}),
    };
  }

  // ── Runs ───────────────────────────────────────────────────────────────────

  insertRun(r: {
    id: string;
    taskId: string;
    model: ModelRef;
    worktree: string;
    handoffFrom?: string;
    role?: Role;
    workflow?: { runId: string; slug: string; step: number };
    budgetTokens?: number;
    arenaId?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO runs (id, task_id, role, provider, model, worktree, status, started_at, handoff_id, workflow_run_id, workflow_slug, step_index, budget_tokens, arena_id)
         VALUES (?, ?, ?, ?, ?, ?, 'running', ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        r.id,
        r.taskId,
        r.role ?? 'implementer',
        r.model.provider,
        r.model.model,
        r.worktree,
        now(),
        r.handoffFrom ?? null,
        r.workflow?.runId ?? null,
        r.workflow?.slug ?? null,
        r.workflow?.step ?? null,
        r.budgetTokens ?? null,
        r.arenaId ?? null,
      );
  }

  runRow(id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
  }

  runStepResult(id: string): { ok: boolean; reason?: string } | undefined {
    const r = this.db.prepare('SELECT step_result FROM runs WHERE id = ?').get(id) as { step_result: string | null } | undefined;
    if (!r?.step_result) return undefined;
    try {
      return JSON.parse(r.step_result) as { ok: boolean; reason?: string };
    } catch {
      return undefined;
    }
  }

  insertTestRun(t: { runId: string; ok: boolean; durationMs: number; tail?: string }): void {
    this.db
      .prepare('INSERT OR REPLACE INTO test_runs (run_id, ok, duration_ms, tail, at) VALUES (?, ?, ?, ?, ?)')
      .run(t.runId, t.ok ? 1 : 0, t.durationMs, t.tail ?? null, now());
  }

  /** The task's most recent failed project test run (Fase 22: `testsFailed` fixes). */
  lastFailedTestRun(taskId: string): { runId: string; durationMs: number; tail?: string } | undefined {
    const r = this.db
      .prepare(
        `SELECT t.run_id, t.duration_ms, t.tail FROM test_runs t JOIN runs r ON r.id = t.run_id
         WHERE r.task_id = ? AND t.ok = 0 ORDER BY t.at DESC, r.started_at DESC LIMIT 1`,
      )
      .get(taskId) as { run_id: string; duration_ms: number; tail: string | null } | undefined;
    return r ? { runId: r.run_id, durationMs: r.duration_ms, ...(r.tail ? { tail: r.tail } : {}) } : undefined;
  }

  // ── Automation jobs (Fase 22): one row per error sent to an agent ─────────

  automationJob(errorKey: string): AutomationJob | undefined {
    const r = this.db.prepare('SELECT * FROM automation_jobs WHERE error_key = ?').get(errorKey) as Row | undefined;
    return r ? toAutomationJob(r) : undefined;
  }

  automationJobsForTask(taskId: string): AutomationJob[] {
    return (this.db.prepare('SELECT * FROM automation_jobs WHERE task_id = ? ORDER BY created_at, rowid').all(taskId) as Row[]).map(toAutomationJob);
  }

  /**
   * Records the job for an error key, replacing any earlier one's task, kind and time. `auto` is sticky: a manual
   * re-send never erases an automatic launch, which the loop guard relies on.
   */
  insertAutomationJob(j: { errorKey: string; taskId: string; kind: FixRef['kind']; auto: boolean }): void {
    this.db
      .prepare(
        `INSERT INTO automation_jobs (error_key, task_id, kind, auto, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(error_key) DO UPDATE SET task_id = excluded.task_id, kind = excluded.kind,
           auto = MAX(automation_jobs.auto, excluded.auto), created_at = excluded.created_at`,
      )
      .run(j.errorKey, j.taskId, j.kind, j.auto ? 1 : 0, now());
  }

  workflowTestRuns(workflowRunId: string): Map<string, { ok: boolean; durationMs: number; tail?: string }> {
    const rows = this.db
      .prepare(
        `SELECT t.run_id, t.ok, t.duration_ms, t.tail
         FROM test_runs t JOIN runs r ON r.id = t.run_id
         WHERE r.workflow_run_id = ?`,
      )
      .all(workflowRunId) as { run_id: string; ok: number; duration_ms: number; tail: string | null }[];
    return new Map(
      rows.map((r) => [r.run_id, { ok: r.ok === 1, durationMs: r.duration_ms, ...(r.tail ? { tail: r.tail } : {}) }]),
    );
  }

  runTokens(runId: string): number {
    return (this.db.prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS n FROM usage_events WHERE run_id = ?').get(runId) as { n: number }).n;
  }

  // ── Workflow executions (SPEC §9) ──────────────────────────────────────────

  insertWorkflowRun(w: { id: string; taskId: string; slug: string; name: string; def: unknown; auto?: boolean; supervised?: boolean }): void {
    this.db
      .prepare(
        `INSERT INTO workflow_runs (id, task_id, slug, name, def, step, status, started_at, auto, supervised) VALUES (?, ?, ?, ?, ?, 0, 'running', ?, ?, ?)`,
      )
      .run(w.id, w.taskId, w.slug, w.name, JSON.stringify(w.def), now(), w.auto ? 1 : 0, w.supervised ? 1 : 0);
    this.db.prepare('UPDATE tasks SET workflow_slug = ?, updated_at = ? WHERE id = ?').run(w.slug, now(), w.taskId);
  }

  updateWorkflowRun(
    id: string,
    patch: {
      step?: number;
      status?: string;
      boost?: number;
      /** Internal marker (e.g. 'approval') or legacy text; clears any coded note. Prefer `noteMsg`. */
      note?: string | null;
      /** Coded note: stored as JSON in note_msg, its English text in note. */
      noteMsg?: Msg | null;
      ended?: boolean;
      waitUntil?: string | null;
      attempts?: Record<string, number>;
      /** Worktree tree id at the start of each step, keyed by step index (Fase 26). */
      stepBases?: Record<string, string>;
      /** Supervised-flow checkpoint card; null clears it (Fase 26). */
      checkpoint?: CheckpointView | null;
      /** How to start the browser step once the person confirms the login; null clears it (Fase 27). */
      browserLaunch?: object | null;
      /** The stored part of BrowserLoginView (all but `opening`); null clears it. */
      browserWait?: object | null;
    },
  ): void {
    const sets: string[] = [];
    const vals: (string | number | null)[] = [];
    if (patch.step !== undefined) (sets.push('step = ?'), vals.push(patch.step));
    if (patch.status) (sets.push('status = ?'), vals.push(patch.status));
    if (patch.boost !== undefined) (sets.push('boost = ?'), vals.push(patch.boost));
    if (patch.noteMsg !== undefined) {
      sets.push('note = ?', 'note_msg = ?');
      vals.push(patch.noteMsg?.message ?? null, patch.noteMsg ? JSON.stringify(patch.noteMsg) : null);
    } else if (patch.note !== undefined) (sets.push('note = ?', 'note_msg = ?'), vals.push(patch.note, null));
    if (patch.ended) (sets.push('ended_at = ?'), vals.push(now()));
    if (patch.waitUntil !== undefined) (sets.push('wait_until = ?'), vals.push(patch.waitUntil));
    if (patch.attempts !== undefined) (sets.push('attempts = ?'), vals.push(JSON.stringify(patch.attempts)));
    if (patch.stepBases !== undefined) (sets.push('step_bases = ?'), vals.push(JSON.stringify(patch.stepBases)));
    if (patch.checkpoint !== undefined) (sets.push('checkpoint = ?'), vals.push(patch.checkpoint ? JSON.stringify(patch.checkpoint) : null));
    if (patch.browserLaunch !== undefined) (sets.push('browser_launch = ?'), vals.push(patch.browserLaunch ? JSON.stringify(patch.browserLaunch) : null));
    if (patch.browserWait !== undefined) (sets.push('browser_wait = ?'), vals.push(patch.browserWait ? JSON.stringify(patch.browserWait) : null));
    if (sets.length) this.db.prepare(`UPDATE workflow_runs SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  }

  /** The flow a run follows, e.g. after a step was added from the canvas. */
  updateWorkflowDef(id: string, def: unknown): void {
    this.db.prepare('UPDATE workflow_runs SET def = ?, ended_at = NULL WHERE id = ?').run(JSON.stringify(def), id);
  }

  workflowRun(id: string): Row | undefined {
    return this.db.prepare('SELECT * FROM workflow_runs WHERE id = ?').get(id) as Row | undefined;
  }

  /** The running or paused flow of a task, if any. */
  /** Paused flows waiting for quota (ADR-0017). */
  waitingWorkflows(): Row[] {
    return this.db.prepare(`SELECT * FROM workflow_runs WHERE status = 'paused' AND wait_until IS NOT NULL`).all() as Row[];
  }

  setQueued(taskId: string, queued: boolean): void {
    this.db.prepare('UPDATE tasks SET queued_at = ?, updated_at = ? WHERE id = ?').run(queued ? now() : null, now(), taskId);
  }

  taskRows(): Row[] {
    return this.db.prepare('SELECT * FROM tasks ORDER BY created_at').all() as Row[];
  }

  queuedTasks(): Row[] {
    return this.db.prepare('SELECT * FROM tasks WHERE queued_at IS NOT NULL ORDER BY queued_at').all() as Row[];
  }

  openWorkflowFor(taskId: string): Row | undefined {
    return this.db
      .prepare(`SELECT * FROM workflow_runs WHERE task_id = ? AND status IN ('running', 'paused') ORDER BY started_at DESC, rowid DESC LIMIT 1`)
      .get(taskId) as Row | undefined;
  }

  workflowRuns(limit = 30): Row[] {
    return this.db.prepare('SELECT * FROM workflow_runs ORDER BY started_at DESC, rowid DESC LIMIT ?').all(limit) as Row[];
  }

  /** Runs of a flow execution with their tokens, oldest first. */
  workflowStepRuns(workflowRunId: string): { id: string; step: number; model: string; status: string; worktree?: string | null; tokens: number }[] {
    return this.db
      .prepare(
        `SELECT r.id, r.step_index AS step, r.model, r.status, r.worktree,
                (SELECT COALESCE(SUM(input_tokens + output_tokens), 0) FROM usage_events u WHERE u.run_id = r.id) AS tokens
         FROM runs r WHERE r.workflow_run_id = ? ORDER BY r.started_at, r.rowid`,
      )
      .all(workflowRunId) as { id: string; step: number; model: string; status: string; worktree?: string | null; tokens: number }[];
  }

  finishRun(id: string, status: RunStatus, summary?: string, error?: string): void {
    this.db
      .prepare('UPDATE runs SET status = ?, ended_at = ?, summary = COALESCE(?, summary), error = ? WHERE id = ?')
      .run(status, now(), summary ?? null, error ?? null, id);
  }

  setRunSession(id: string, sessionId: string): void {
    this.db.prepare('UPDATE runs SET session_id = ? WHERE id = ?').run(sessionId, id);
  }

  run(id: string): Run | undefined {
    const r = this.db.prepare('SELECT * FROM runs WHERE id = ?').get(id) as Row | undefined;
    return r ? this.toRun(r) : undefined;
  }

  runs(limit = 50): Run[] {
    return (this.db.prepare('SELECT * FROM runs ORDER BY started_at DESC LIMIT ?').all(limit) as Row[]).map((r) => this.toRun(r));
  }

  /** `skipCancelled`: the latest run that was not cancelled (a cancel is the person's choice, not an outcome). */
  lastRun(taskId: string, opts: { skipCancelled?: boolean } = {}): Run | undefined {
    const where = opts.skipCancelled ? "task_id = ? AND status != 'cancelled'" : 'task_id = ?';
    const r = this.db.prepare(`SELECT * FROM runs WHERE ${where} ORDER BY started_at DESC, rowid DESC LIMIT 1`).get(taskId) as Row | undefined;
    return r ? this.toRun(r) : undefined;
  }

  private toRun(r: Row): Run {
    const u = this.db
      .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens, COALESCE(SUM(equiv_cost_usd), 0) AS cost FROM usage_events WHERE run_id = ?')
      .get(r.id) as { tokens: number; cost: number };
    return {
      id: r.id,
      taskId: r.task_id,
      role: r.role,
      model: this.modelRef(r.model),
      startedAt: r.started_at,
      status: r.status,
      endedAt: r.ended_at ?? undefined,
      tokens: u.tokens,
      costUsd: u.cost,
      handoffFrom: r.handoff_id ?? undefined,
      arenaId: r.arena_id ?? undefined,
      summary: r.summary ?? undefined,
      error: r.error ?? undefined,
    };
  }

  // ── Output, usage, quotas ──────────────────────────────────────────────────

  appendOutput(runId: string, chunk: string): void {
    this.db
      .prepare('INSERT INTO run_output (run_id, seq, chunk) VALUES (?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM run_output WHERE run_id = ?), ?)')
      .run(runId, runId, chunk);
  }

  output(runId: string): string[] {
    return (this.db.prepare('SELECT chunk FROM run_output WHERE run_id = ? ORDER BY seq').all(runId) as { chunk: string }[]).map((r) => r.chunk);
  }

  insertUsage(u: { runId: string; taskId: string; model: ModelRef; input: number; output: number; reasoning?: number; cached?: number; costUsd?: number }): void {
    this.db
      .prepare(
        `INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, equiv_cost_usd, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(u.runId, u.taskId, u.model.provider, u.model.model, u.input, u.output, u.reasoning ?? 0, u.cached ?? 0, u.costUsd ?? this.priceFallback(u.model.model, u.input, u.output + (u.reasoning ?? 0), u.cached ?? 0), now());
  }

  /**
   * Equivalent cost from model_prices when the CLI doesn't report one (SPEC §8.2).
   * Reasoning tokens bill as output; cache reads at 10 % of the input price.
   */
  private priceFallback(model: string, input: number, output: number, cached = 0): number | null {
    const p = this.globalDb.prepare('SELECT input_per_mtok, output_per_mtok FROM model_prices WHERE model = ?').get(model) as Row | undefined;
    return p ? ((input + cached * 0.1) * p.input_per_mtok + output * p.output_per_mtok) / 1e6 : null;
  }

  upsertQuota(q: QuotaWindow): void {
    this.globalDb
      .prepare(
        `INSERT INTO quota_windows (provider, model, window, used_pct, resets_at, source, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(provider, model, window) DO UPDATE SET used_pct = excluded.used_pct, resets_at = excluded.resets_at, source = excluded.source, updated_at = excluded.updated_at`,
      )
      .run(q.provider, q.model, q.window, q.usedPct, q.resetsAt, q.source, now());
  }

  quotas(at = Date.now()): QuotaWindow[] {
    return (this.globalDb.prepare('SELECT * FROM quota_windows').all() as Row[]).map((r) => {
      // A window past its reset time starts again from zero, even if no CLI has reported since.
      const expired = r.resets_at && Date.parse(r.resets_at) <= at;
      return {
        provider: r.provider,
        model: r.model,
        window: r.window,
        usedPct: expired ? 0 : r.used_pct,
        resetsAt: expired ? '' : (r.resets_at ?? ''),
        source: expired ? 'estimated' : r.source,
        ...(expired ? { stale: true } : {}),
      };
    });
  }

  /** Windows whose reset time passed since the last check: the UI must hear they are back to zero. */
  expiredQuotas(since: number, at = Date.now()): QuotaWindow[] {
    return (this.globalDb.prepare('SELECT provider, model, window, resets_at FROM quota_windows WHERE resets_at IS NOT NULL').all() as Row[])
      .filter((r) => {
        const t = Date.parse(r.resets_at);
        return t > since && t <= at;
      })
      .map((r) => ({ provider: r.provider, model: r.model, window: r.window, usedPct: 0, resetsAt: '', source: 'estimated' as const, stale: true }));
  }

  setting(key: string): string | undefined {
    const target = GLOBAL_SETTING_KEYS.has(key) ? this.globalDb : this.db;
    return (target.prepare('SELECT value FROM settings WHERE key = ?').get(key) as Row | undefined)?.value;
  }

  setSetting(key: string, value: string): void {
    const target = GLOBAL_SETTING_KEYS.has(key) ? this.globalDb : this.db;
    target.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  // ── Quota history and prices (Fase 2) ──────────────────────────────────────

  insertQuotaSample(provider: string, window: string, usedPct: number, at = Date.now()): void {
    this.globalDb.prepare('INSERT INTO quota_samples (provider, window, used_pct, at) VALUES (?, ?, ?, ?)').run(provider, window, usedPct, at);
    // Two weeks of history: projections use the last week, weekly goals the current and the previous one.
    this.globalDb.prepare('DELETE FROM quota_samples WHERE at < ?').run(at - 15 * 86_400_000);
  }

  quotaSamples(provider: string, window: string, since: number): { at: number; usedPct: number }[] {
    return (
      this.globalDb.prepare('SELECT at, used_pct FROM quota_samples WHERE provider = ? AND window = ? AND at >= ? ORDER BY at').all(provider, window, since) as Row[]
    ).map((r) => ({ at: r.at, usedPct: r.used_pct }));
  }

  /** Tokens (input + output + reasoning) a provider used in this repo since an epoch ms. */
  localTokensSince(provider: string, since: number): number {
    const r = this.db
      .prepare('SELECT COALESCE(SUM(input_tokens + output_tokens + reasoning_tokens), 0) AS n FROM usage_events WHERE provider = ? AND at >= ?')
      .get(provider, new Date(since).toISOString()) as { n: number };
    return r.n;
  }

  /** Tokens (input + output + reasoning) a provider used since an epoch ms (workspace-wide when in a Workspace). */
  tokensSince(provider: string, since: number): number {
    return this.tokensSinceFn ? this.tokensSinceFn(provider, since) : this.localTokensSince(provider, since);
  }

  prices(): ModelPrice[] {
    return (this.globalDb.prepare('SELECT * FROM model_prices ORDER BY model').all() as Row[]).map((r) => ({
      model: r.model,
      inputPerMtok: r.input_per_mtok,
      outputPerMtok: r.output_per_mtok,
    }));
  }

  setPrice(p: ModelPrice): void {
    this.globalDb
      .prepare(
        `INSERT INTO model_prices (model, input_per_mtok, output_per_mtok, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(model) DO UPDATE SET input_per_mtok = excluded.input_per_mtok, output_per_mtok = excluded.output_per_mtok, updated_at = excluded.updated_at`,
      )
      .run(p.model, p.inputPerMtok, p.outputPerMtok, now());
  }

  handoffFromModel(handoffId: string): string | undefined {
    return (this.db.prepare('SELECT from_model FROM handoffs WHERE id = ?').get(handoffId) as Row | undefined)?.from_model ?? undefined;
  }

  /** Provider of the last finished run that wrote code before `runId` (for cross reviews). */
  lastAuthorProvider(taskId: string, runId: string): string | undefined {
    const row = this.db
      .prepare(
        `SELECT provider FROM runs WHERE task_id = ? AND id != ? AND status = 'done'
           AND COALESCE(role, 'implementer') NOT IN ('reviewer', 'tester', 'planner', 'investigator', 'docs')
           AND started_at <= (SELECT started_at FROM runs WHERE id = ?)
         ORDER BY started_at DESC LIMIT 1`,
      )
      .get(taskId, runId, runId) as Row | undefined;
    return row?.provider ?? undefined;
  }

  markHandoffOk(handoffId: string, ok: boolean): void {
    this.db.prepare('UPDATE handoffs SET ok = ? WHERE id = ?').run(ok ? 1 : 0, handoffId);
  }
}

function toBrowserReport(r: Row | undefined): BrowserReport | undefined {
  if (!r) return undefined;
  return {
    runId: r.run_id,
    url: r.url,
    fromRepo: r.from_repo === 1,
    ...(r.summary ? { summary: r.summary } : {}),
    checks: parseBrowserChecks(r.checks),
    at: r.at,
  };
}

/** Defensive read of the `route_steps` column: bad JSON or a non-array gives undefined; elements without a string `model` are dropped. */
export function parseRouteSteps(raw: string | null | undefined): RouteStep[] | undefined {
  if (!raw) return undefined;
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return undefined;
    const steps = v.filter((s): s is RouteStep => !!s && typeof s === 'object' && typeof (s as any).model === 'string');
    return steps.length ? steps : undefined;
  } catch {
    return undefined;
  }
}

/** tasks.rule_slugs: JSON array, or NULL when empty (Plan 5, Fase 16). */
function ruleSlugsJson(slugs: string[] | null | undefined): string | null {
  const clean = [...new Set((slugs ?? []).map((s) => s.trim()).filter(Boolean))];
  return clean.length ? JSON.stringify(clean) : null;
}

export function parseRuleSlugs(raw: unknown): string[] {
  if (typeof raw !== 'string' || !raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * `level_reasons` holds either plain labels (LLM, or rows from before Fase 18) or coded
 * heuristic reasons (`Msg[]`); the view always has `reasons` (English for coded ones).
 */
export function levelReasons(raw: string | null | undefined): { reasons?: string[]; reasonMsgs?: Msg[] } {
  if (!raw) return {};
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!Array.isArray(list)) return {};
  const coded = list.filter((x): x is Msg => !!x && typeof x === 'object' && typeof (x as Msg).code === 'string' && typeof (x as Msg).message === 'string');
  if (coded.length && coded.length === list.length) return { reasons: coded.map((m) => m.message), reasonMsgs: coded };
  return { reasons: list.filter((x): x is string => typeof x === 'string') };
}
