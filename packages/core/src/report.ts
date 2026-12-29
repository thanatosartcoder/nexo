import type { HubDb } from '@hub/db';
import { blockedRuns } from './browser-report';
import type { DailyUsagePoint, ModelRef, ProjectUsageRow, Provider, ReportTip, RoleStat, WeeklyReport } from '@hub/shared';

const DAY = 86_400_000;
/** Finished runs a model needs in a role before it is compared. */
export const MIN_RUNS = 2;

/** Spanish role labels, only for the deprecated `tips` fallback; the report itself sends role ids. */
const ROLE_ES: Record<string, string> = {
  planner: 'Planner',
  investigator: 'Investigador',
  implementer: 'Implementer',
  reviewer: 'Reviewer',
  tester: 'Tester',
  docs: 'Docs',
  arena: 'Arena',
  approval: 'Aprobación',
  custom: 'Personalizado',
};

type Row = Record<string, any>;

/** Leaves blocked browser checks out of a query (Fase 27); its first parameter is `blockedIds(db)`. */
const WITH_BLOCKED = 'WITH blocked AS (SELECT value AS id FROM json_each(?))';
const blockedIds = (db: HubDb) => JSON.stringify([...blockedRuns(db)]);

export type ReportSource = HubDb | { name?: string; db: HubDb };

/** A source without a name is identified by its 1-based position; the desktop words it ("Project N"). */
type Source = { db: HubDb } & ({ name: string; projectIndex?: undefined } | { name?: undefined; projectIndex: number });

function normalizeSources(sources: ReportSource[]): Source[] {
  return sources.map((s, idx) => ('db' in s && s.name ? { name: s.name, db: s.db } : { projectIndex: idx + 1, db: 'db' in s ? s.db : s }));
}

/**
 * Savings & quality-vs-cost report (Plan 2 Fase 5.4–5.5 + Plan 4 Fase 13.1):
 * compares the last 7 or 30 days against the preceding period, computes daily
 * series, per-project totals, first-try success rate, waste and role efficiency.
 * Pure SQL over what Nexo already records; no model is called.
 */
export function weeklyReport(
  db: HubDb,
  modelRef: (id: string) => ModelRef,
  at = Date.now(),
  days: 7 | 30 = 7,
  projectName?: string,
): WeeklyReport {
  return weeklyReportMulti([{ name: projectName, db }], modelRef, at, days);
}

/**
 * Multi-repo report (Plan 2 Fase 9.4 + Plan 4 Fase 13.1): sums usage, daily
 * series, project breakdown, merged tasks, first-try rate, waste and 30-day
 * role stats across all open repos in the Workspace.
 */
export function weeklyReportMulti(
  rawSources: ReportSource[],
  modelRef: (id: string) => ModelRef,
  at = Date.now(),
  days: 7 | 30 = 7,
): WeeklyReport {
  const sources = normalizeSources(rawSources);
  const dbs = sources.map((s) => s.db);
  const iso = (t: number) => new Date(t).toISOString();
  const from = iso(at - days * DAY);
  const prev = iso(at - 2 * days * DAY);
  const to = iso(at);

  const nowMap = new Map<Provider, { tokens: number; runs: number; usd: number }>();
  const beforeMap = new Map<Provider, { tokens: number; usd: number }>();
  const dailyMap = new Map<string, DailyUsagePoint>();
  for (let i = days - 1; i >= 0; i--) {
    const dayKey = new Date(at - i * DAY).toISOString().slice(0, 10);
    dailyMap.set(dayKey, { date: dayKey, claude: 0, gemini: 0, opencode: 0, local: 0, equivUsd: 0 });
  }
  const projects: ProjectUsageRow[] = [];

  const sumUsage = (db: HubDb, a: string, b: string) =>
    db
      .prepare(
        `SELECT provider, COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens, COUNT(DISTINCT run_id) AS runs, COALESCE(SUM(equiv_cost_usd), 0) AS usd
         FROM usage_events WHERE at >= ? AND at < ? GROUP BY provider`,
      )
      .all(a, b) as Row[];

  let merged = 0;
  let mergedTokens = 0;
  let wasteTokens = 0;
  let wasteFailed = 0;
  let wasteCancelled = 0;
  let firstTryTotal = 0;
  let firstTryOk = 0;

  for (const { name, projectIndex, db } of sources) {
    let projTokens = 0;
    let projUsd = 0;
    let projRuns = 0;

    for (const r of sumUsage(db, from, to)) {
      const p = r.provider as Provider;
      const cur = nowMap.get(p) ?? { tokens: 0, runs: 0, usd: 0 };
      const t = r.tokens ?? 0;
      const u = r.usd ?? 0;
      const rn = r.runs ?? 0;
      cur.tokens += t;
      cur.runs += rn;
      cur.usd += u;
      nowMap.set(p, cur);
      projTokens += t;
      projUsd += u;
      projRuns += rn;
    }
    if (projTokens > 0 || projRuns > 0) {
      projects.push({ ...(name ? { name } : { projectIndex }), tokens: projTokens, equivUsd: round(projUsd), runs: projRuns });
    }

    for (const r of sumUsage(db, prev, from)) {
      const p = r.provider as Provider;
      const cur = beforeMap.get(p) ?? { tokens: 0, usd: 0 };
      cur.tokens += r.tokens ?? 0;
      cur.usd += r.usd ?? 0;
      beforeMap.set(p, cur);
    }

    // Daily stacked usage series (SQLite aggregation, O(rows) in a single pass).
    const dailyRows = db
      .prepare(
        `SELECT substr(at, 1, 10) AS day, provider,
                COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens,
                COALESCE(SUM(equiv_cost_usd), 0) AS usd
         FROM usage_events WHERE at >= ? AND at < ?
         GROUP BY day, provider`,
      )
      .all(from, to) as Row[];
    for (const r of dailyRows) {
      const pt = dailyMap.get(String(r.day));
      if (!pt) continue;
      const t = Number(r.tokens ?? 0);
      if (r.provider === 'claude') pt.claude += t;
      else if (r.provider === 'gemini') pt.gemini += t;
      else if (r.provider === 'opencode') pt.opencode += t;
      else if (r.provider === 'local') pt.local += t;
      pt.equivUsd = round(pt.equivUsd + Number(r.usd ?? 0), 4);
    }

    // First-try success rate: tasks whose first completed/failed run in this window succeeded cleanly.
    const firstRuns = db
      .prepare(
        `${WITH_BLOCKED} SELECT r.task_id, r.status, COALESCE(t.ok, 1) AS test_ok
         FROM runs r
         LEFT JOIN test_runs t ON t.run_id = r.id
         WHERE r.arena_id IS NULL AND r.started_at >= ? AND r.status IN ('done', 'failed')
           AND r.id = (
             SELECT r2.id FROM runs r2
             WHERE r2.task_id = r.task_id AND r2.arena_id IS NULL AND r2.status IN ('done', 'failed') AND r2.id NOT IN (SELECT id FROM blocked)
             ORDER BY r2.started_at ASC LIMIT 1
           )`,
      )
      .all(blockedIds(db), from) as Row[];
    for (const fr of firstRuns) {
      firstTryTotal++;
      if (fr.status === 'done' && Number(fr.test_ok) === 1) firstTryOk++;
    }

    merged += (db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE status = 'done' AND updated_at >= ?`).get(from) as Row).n as number;
    mergedTokens += (
      db
        .prepare(
          `SELECT COALESCE(SUM(u.input_tokens + u.output_tokens), 0) AS n FROM usage_events u JOIN tasks t ON t.id = u.task_id WHERE t.status = 'done' AND t.updated_at >= ?`,
        )
        .get(from) as Row
    ).n as number;

    const waste = db
      .prepare(
        `SELECT r.status, COUNT(DISTINCT r.id) AS runs, COALESCE(SUM(u.input_tokens + u.output_tokens), 0) AS tokens
         FROM runs r LEFT JOIN usage_events u ON u.run_id = r.id
         WHERE r.started_at >= ? AND r.status IN ('failed', 'cancelled') GROUP BY r.status`,
      )
      .all(from) as Row[];
    for (const r of waste) {
      wasteTokens += r.tokens ?? 0;
      if (r.status === 'failed') wasteFailed += r.runs ?? 0;
      if (r.status === 'cancelled') wasteCancelled += r.runs ?? 0;
    }
  }

  const providers = [...new Set([...nowMap.keys(), ...beforeMap.keys()])].map((provider) => {
    const n = nowMap.get(provider);
    const b = beforeMap.get(provider);
    return {
      provider,
      tokens: n?.tokens ?? 0,
      runs: n?.runs ?? 0,
      equivUsd: round(n?.usd ?? 0),
      prevTokens: b?.tokens ?? 0,
    };
  });

  const prevEquivUsd = round([...beforeMap.values()].reduce((s, r) => s + r.usd, 0));
  const roles = roleStatsMulti(dbs, modelRef, iso(at - 30 * DAY));
  const report: WeeklyReport = {
    from,
    to,
    days,
    providers,
    equivUsd: round(providers.reduce((s, p) => s + p.equivUsd, 0)),
    prevEquivUsd,
    merged,
    tokensPerMerged: merged ? Math.round(mergedTokens / merged) : undefined,
    ...(firstTryTotal > 0 ? { firstTryPct: Math.round((100 * firstTryOk) / firstTryTotal) } : {}),
    waste: {
      tokens: wasteTokens,
      failed: wasteFailed,
      cancelled: wasteCancelled,
    },
    daily: [...dailyMap.values()],
    projects: projects.sort((a, b) => b.tokens - a.tokens || (a.name ?? '').localeCompare(b.name ?? '') || (a.projectIndex ?? 0) - (b.projectIndex ?? 0)),
    roles,
    tipItems: [],
    tips: [],
  };
  report.tipItems = tipItemsFor(report);
  report.tips = tipsFor(report);
  return report;
}

export function roleStats(db: HubDb, modelRef: (id: string) => ModelRef, since: string): RoleStat[] {
  return roleStatsMulti([db], modelRef, since);
}

export function roleStatsMulti(dbs: HubDb[], modelRef: (id: string) => ModelRef, since: string): RoleStat[] {
  const acc = new Map<
    string,
    { role: string; model: string; done: number; failed: number; firstOk: number; firstTotal: number; tokens: number; usd: number; hasUsd: boolean }
  >();
  for (const db of dbs) {
    const rows = db
      .prepare(
        `${WITH_BLOCKED} SELECT r.role, r.model,
                SUM(r.status = 'done' AND COALESCE(t.ok, 1) = 1) AS done,
                SUM(r.status = 'failed' OR (r.status = 'done' AND t.ok = 0)) AS failed,
                SUM(CASE WHEN r.status = 'done' AND COALESCE(t.ok, 1) = 1 AND r.id = (
                  SELECT r2.id FROM runs r2 WHERE r2.task_id = r.task_id AND r2.role = r.role AND r2.arena_id IS NULL AND r2.id NOT IN (SELECT id FROM blocked) ORDER BY r2.started_at ASC LIMIT 1
                ) THEN 1 ELSE 0 END) AS first_ok,
                SUM(CASE WHEN r.status IN ('done', 'failed') AND r.id = (
                  SELECT r2.id FROM runs r2 WHERE r2.task_id = r.task_id AND r2.role = r.role AND r2.arena_id IS NULL AND r2.id NOT IN (SELECT id FROM blocked) ORDER BY r2.started_at ASC LIMIT 1
                ) THEN 1 ELSE 0 END) AS first_total,
                COALESCE(SUM(CASE WHEN r.status = 'done' AND COALESCE(t.ok, 1) = 1 THEN u.tokens END), 0) AS tokens,
                SUM(CASE WHEN r.status = 'done' AND COALESCE(t.ok, 1) = 1 THEN u.usd END) AS usd
         FROM runs r
         LEFT JOIN test_runs t ON t.run_id = r.id
         LEFT JOIN (SELECT run_id, SUM(input_tokens + output_tokens) AS tokens, SUM(equiv_cost_usd) AS usd FROM usage_events GROUP BY run_id) u ON u.run_id = r.id
         WHERE r.role IS NOT NULL AND r.started_at >= ? AND r.arena_id IS NULL AND r.id NOT IN (SELECT id FROM blocked)
         GROUP BY r.role, r.model`,
      )
      .all(blockedIds(db), since) as Row[];
    for (const r of rows) {
      const key = `${r.role}\0${r.model}`;
      const cur = acc.get(key) ?? {
        role: r.role as string,
        model: r.model as string,
        done: 0,
        failed: 0,
        firstOk: 0,
        firstTotal: 0,
        tokens: 0,
        usd: 0,
        hasUsd: false,
      };
      cur.done += r.done ?? 0;
      cur.failed += r.failed ?? 0;
      cur.firstOk += r.first_ok ?? 0;
      cur.firstTotal += r.first_total ?? 0;
      cur.tokens += r.tokens ?? 0;
      if (r.usd != null) {
        cur.usd += r.usd;
        cur.hasUsd = true;
      }
      acc.set(key, cur);
    }
  }
  return [...acc.values()]
    .filter((r) => r.done + r.failed > 0)
    .map((r) => ({
      role: r.role,
      model: modelRef(r.model),
      runs: r.done + r.failed,
      okPct: Math.round((100 * r.done) / (r.done + r.failed)),
      ...(r.firstTotal > 0 ? { firstTryPct: Math.round((100 * r.firstOk) / r.firstTotal) } : {}),
      avgTokens: r.done ? Math.round(r.tokens / r.done) : 0,
      ...(r.hasUsd && r.done ? { avgUsd: round(r.usd / r.done, 4) } : {}),
    }))
    .sort((a, b) => a.role.localeCompare(b.role) || cost(a) - cost(b));
}

/** What a finished run costs: equivalent USD when known, else tokens. */
const cost = (s: RoleStat) => s.avgUsd ?? s.avgTokens / 1e6;

/**
 * Cheaper model, same results (Fase 5.5): for each role, the most used model
 * against a cheaper one that finishes as often (within 10 points). Returned as
 * data (Fase 18 §4.2): role ids and numbers; the desktop words them.
 */
export function tipItemsFor(r: Pick<WeeklyReport, 'roles' | 'waste' | 'providers' | 'days'>): ReportTip[] {
  const tips: ReportTip[] = [];
  const byRole = new Map<string, RoleStat[]>();
  for (const s of r.roles) if (s.runs >= MIN_RUNS) byRole.set(s.role, [...(byRole.get(s.role) ?? []), s]);
  for (const [role, stats] of byRole) {
    const base = [...stats].sort((a, b) => b.runs - a.runs)[0]!;
    const better = stats
      .filter((s) => s !== base && cost(s) <= cost(base) * 0.6 && s.okPct >= base.okPct - 10)
      .sort((a, b) => cost(a) - cost(b))[0];
    if (!better) continue;
    tips.push({
      kind: 'cheaperModel',
      role,
      model: better.model,
      okPct: better.okPct,
      costPct: Math.round((cost(better) / cost(base)) * 100),
      baseModel: base.model,
      baseOkPct: base.okPct,
    });
  }
  const total = r.providers.reduce((s, p) => s + p.tokens, 0);
  if (total > 0 && r.waste.tokens / total >= 0.15) {
    tips.push({ kind: 'waste', pct: Math.round((100 * r.waste.tokens) / total), days: r.days === 30 ? 30 : 7 });
  }
  return tips;
}

/** @deprecated Spanish wording of `tipItemsFor`, kept as the `tips` fallback for older desktops. */
export function tipsFor(r: Pick<WeeklyReport, 'roles' | 'waste' | 'providers' | 'days'>): string[] {
  return tipItemsFor(r).map((t) =>
    t.kind === 'cheaperModel'
      ? `${ROLE_ES[t.role] ?? t.role}: ${t.model.label} termina el ${t.okPct} % de los pasos con ${t.costPct < 20 ? 'menos de 1/5' : `~${t.costPct} %`} del costo de ${t.baseModel.label} (${t.baseOkPct} %). Pruébalo en tus flujos.`
      : `El ${t.pct} % de los tokens ${t.days === 30 ? 'del periodo' : 'de la semana'} fue a ejecuciones fallidas o detenidas. Revisa qué las corta (permisos, presupuesto, instrucciones).`,
  );
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
