import { now, type HubDb } from '@hub/db';
import type { CodeGraphGroupStats, CodeGraphStats } from '@hub/shared';

export type ToolCategory = 'explore' | 'edit' | 'graph' | 'other';

const EXPLORE = new Set(['read', 'grep', 'glob', 'ls', 'read_file', 'list', 'search', 'list_directory', 'find']);
const EDIT = new Set(['edit', 'write', 'multiedit', 'notebookedit', 'apply_patch', 'write_file', 'replace']);
const SHELL = new Set(['bash', 'shell', 'run_shell_command', 'exec']);
const SHELL_EXPLORE = /^\s*(ls|find|rg|grep|cat|head|tail|tree)\b/;
const GRAPH = /(^|__)(key_files|find_files|related_files)$/;

function commandOf(input: unknown): string {
  const c = (input as { command?: unknown } | null)?.command;
  return Array.isArray(c) ? c.join(' ') : typeof c === 'string' ? c : '';
}

export function classifyTool(name: string, input: unknown): ToolCategory {
  if (GRAPH.test(name)) return 'graph';
  const n = name.toLowerCase();
  if (EXPLORE.has(n)) return 'explore';
  if (EDIT.has(n)) return 'edit';
  if (SHELL.has(n)) return SHELL_EXPLORE.test(commandOf(input)) ? 'explore' : 'other';
  return 'other';
}

/** Per-run exploration counters (Plan 5, Fase 17 §7). */
export class RunMetricsTracker {
  private edited = false;
  private exploreBeforeEdit = 0;
  private exploreTotal = 0;
  private toolTotal = 0;
  private graphToolCalls = 0;

  constructor(private readonly init: { graphInjected: boolean; graphFiles: number; graphPaths?: string[] }) {}

  onTool(name: string, input: unknown): void {
    this.toolTotal++;
    const cat = classifyTool(name, input);
    if (cat === 'graph') this.graphToolCalls++;
    else if (cat === 'explore') {
      this.exploreTotal++;
      if (!this.edited) this.exploreBeforeEdit++;
    } else if (cat === 'edit') this.edited = true;
  }

  /** Some CLIs only report file changes, not the edit tool itself. */
  onEdit(): void {
    this.edited = true;
  }

  row() {
    return {
      graphInjected: this.init.graphInjected,
      graphFiles: this.init.graphFiles,
      graphPaths: this.init.graphPaths,
      exploreBeforeEdit: this.exploreBeforeEdit,
      exploreTotal: this.exploreTotal,
      toolTotal: this.toolTotal,
      graphToolCalls: this.graphToolCalls,
    };
  }
}

export function writeRunMetrics(db: HubDb, run: { id: string; taskId: string; module?: string; status: string }, m: RunMetricsTracker): void {
  const r = m.row();
  db.prepare(
    `INSERT INTO run_metrics (run_id, task_id, module, graph_injected, graph_files, graph_paths, explore_before_edit, explore_total, tool_total, graph_tool_calls, status, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, explore_before_edit = excluded.explore_before_edit,
       explore_total = excluded.explore_total, tool_total = excluded.tool_total, graph_tool_calls = excluded.graph_tool_calls`,
  ).run(
    run.id,
    run.taskId,
    run.module ?? null,
    r.graphInjected ? 1 : 0,
    r.graphFiles,
    r.graphPaths?.length ? JSON.stringify(r.graphPaths) : null,
    r.exploreBeforeEdit,
    r.exploreTotal,
    r.toolTotal,
    r.graphToolCalls,
    run.status,
    now(),
  );
}

/** Averages of successful runs of tasks with a building, split by whether key files were injected. */
export function codeGraphStats(db: HubDb): CodeGraphStats {
  const rows = db
    .prepare(
      `SELECT m.graph_injected AS g, COUNT(*) AS runs,
              AVG(m.explore_before_edit) AS ebe, AVG(m.tool_total) AS tt, AVG(m.graph_tool_calls) AS gtc,
              AVG((SELECT COALESCE(SUM(u.input_tokens), 0) FROM usage_events u WHERE u.run_id = m.run_id)) AS tok
       FROM run_metrics m WHERE m.status = 'done' AND m.module IS NOT NULL GROUP BY m.graph_injected`,
    )
    .all() as { g: number; runs: number; ebe: number; tt: number; gtc: number; tok: number }[];
  const pick = (g: number): CodeGraphGroupStats => {
    const r = rows.find((x) => x.g === g);
    const round = (v: number | undefined) => Math.round((v ?? 0) * 10) / 10;
    return { runs: r?.runs ?? 0, exploreBeforeEdit: round(r?.ebe), toolTotal: round(r?.tt), graphToolCalls: round(r?.gtc), inputTokens: Math.round(r?.tok ?? 0) };
  };
  return { withGraph: pick(1), withoutGraph: pick(0) };
}
