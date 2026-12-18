import { PLAN_DETAIL_ROOMS, PLAN_MAX_ROOMS, type CodeIndex } from '@hub/context-hub';
import type { HubDb } from '@hub/db';
import type { BuildingPlan, PlanDoor } from '@hub/shared';

/** Building plan (Fase 17b, §8.13: up to 3000 rooms, doc only for the top 600): the index's plan plus door directions from the city and the task overlay. */
export function buildingPlan(
  db: HubDb,
  index: CodeIndex,
  module: string,
  buildings: { module: string; position: { x: number; y: number } }[],
  taskId?: string,
): BuildingPlan {
  const base = index.plan(module, PLAN_MAX_ROOMS, PLAN_DETAIL_ROOMS);
  const me = buildings.find((b) => b.module === module)?.position;
  const dir = (other: string): { dx: number; dy: number } => {
    const o = buildings.find((b) => b.module === other)?.position;
    if (!me || !o) return { dx: 0, dy: 0 };
    const dx = o.x - me.x;
    const dy = o.y - me.y;
    const len = Math.hypot(dx, dy);
    return len ? { dx: dx / len, dy: dy / len } : { dx: 0, dy: 0 };
  };
  const doors = new Map<string, PlanDoor>(base.doors.map((d) => [d.module, { ...d, ...dir(d.module) }]));
  let task: BuildingPlan['task'];
  if (taskId) {
    const t = db.prepare('SELECT title FROM tasks WHERE id = ?').get(taskId) as { title: string } | undefined;
    if (t) {
      const edited = (db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
      const last = db
        .prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ? AND graph_paths IS NOT NULL ORDER BY at DESC LIMIT 1')
        .get(taskId) as { graph_paths: string } | undefined;
      let delivered: string[] | undefined;
      try {
        delivered = last ? (JSON.parse(last.graph_paths) as string[]) : undefined;
      } catch {
        delivered = undefined;
      }
      const moduleOf = db.prepare('SELECT module FROM code_files WHERE path = ?');
      for (const p of edited) {
        const m = (moduleOf.get(p) as { module: string | null } | undefined)?.module;
        if (!m || m === module) continue;
        const d = doors.get(m) ?? { module: m, out: 0, in: 0, ...dir(m) };
        doors.set(m, { ...d, edits: (d.edits ?? 0) + 1 });
      }
      task = { id: taskId, title: t.title, ...(delivered ? { delivered } : {}), edited };
    }
  }
  return { ...base, doors: [...doors.values()], ...(task ? { task } : {}) };
}
