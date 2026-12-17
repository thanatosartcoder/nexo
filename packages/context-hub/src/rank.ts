export interface RankNode {
  path: string;
  module: string | null;
  loc: number;
  churn30d: number;
  isEntry: boolean;
  isTest: boolean;
}
export interface RankEdge {
  from: string;
  to: string;
  weight: number;
}
export interface RankOptions {
  /** Building to rank; omitted = whole repo. */
  module?: string;
  /** Files touched by earlier tasks of the building (personalization weight 2). */
  seeds?: string[];
  limit: number;
  includeTests?: boolean;
}
export interface RankResult {
  path: string;
  score: number;
  outside: boolean;
}

const DAMPING = 0.85;
const MAX_ITER = 30;
const TOL = 1e-6;
const MAX_OUTSIDE = 3;

/** Personalized PageRank over `from → to` edges (a file passes importance to what it imports). */
export function pageRank(paths: string[], edges: RankEdge[], personalization: Map<string, number>): Map<string, number> {
  const n = paths.length;
  if (!n) return new Map();
  const idx = new Map(paths.map((p, i) => [p, i]));
  const out: { to: number; w: number }[][] = paths.map(() => []);
  const outW = new Float64Array(n);
  for (const e of edges) {
    const a = idx.get(e.from);
    const b = idx.get(e.to);
    if (a === undefined || b === undefined || a === b) continue;
    out[a]!.push({ to: b, w: e.weight });
    outW[a]! += e.weight;
  }
  const p = new Float64Array(n);
  let pSum = 0;
  for (const [path, w] of personalization) {
    const i = idx.get(path);
    if (i !== undefined && w > 0) (p[i]! += w), (pSum += w);
  }
  if (pSum === 0) p.fill(1 / n);
  else for (let i = 0; i < n; i++) p[i]! /= pSum;
  let r = Float64Array.from(p);
  for (let iter = 0; iter < MAX_ITER; iter++) {
    const next = new Float64Array(n);
    let dangling = 0;
    for (let i = 0; i < n; i++) {
      if (outW[i] === 0) dangling += r[i]!;
      else for (const { to, w } of out[i]!) next[to]! += (DAMPING * r[i]! * w) / outW[i]!;
    }
    let diff = 0;
    for (let i = 0; i < n; i++) {
      next[i]! += (1 - DAMPING) * p[i]! + DAMPING * dangling * p[i]!;
      diff += Math.abs(next[i]! - r[i]!);
    }
    r = next;
    if (diff < TOL) break;
  }
  return new Map(paths.map((path, i) => [path, r[i]!]));
}

/** Key files of a building (or of the repo): PageRank × churn × entry bonus, tests last, ≤ 3 central outsiders. */
export function rankFiles(nodes: RankNode[], edges: RankEdge[], opts: RankOptions): RankResult[] {
  const pers = new Map<string, number>();
  if (opts.module !== undefined) for (const n of nodes) if (n.module === opts.module) pers.set(n.path, 1);
  for (const s of opts.seeds ?? []) if (pers.has(s) || opts.module === undefined) pers.set(s, 2);
  if (opts.module !== undefined && !pers.size) return [];
  const pr = pageRank(nodes.map((n) => n.path), edges, pers);
  const scored = nodes.map((n) => ({
    n,
    score: (pr.get(n.path) ?? 0) * (1 + Math.log1p(n.churn30d) / 4) * (n.isEntry ? 1.5 : 1),
  }));
  const order = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    Number(a.n.isTest) - Number(b.n.isTest) || b.score - a.score || b.n.loc - a.n.loc || a.n.path.localeCompare(b.n.path);
  const usable = scored.filter((s) => opts.includeTests || !s.n.isTest || opts.module !== undefined);
  if (opts.module === undefined) return usable.sort(order).slice(0, opts.limit).map((s) => ({ path: s.n.path, score: s.score, outside: false }));
  const inside = usable.filter((s) => s.n.module === opts.module);
  const scores = inside.filter((s) => !s.n.isTest).map((s) => s.score).sort((a, b) => a - b);
  const median = scores.length ? scores[Math.floor((scores.length - 1) / 2)]! : 0;
  const outside = usable
    .filter((s) => s.n.module !== opts.module && !s.n.isTest && s.score > median)
    .sort(order)
    .slice(0, MAX_OUTSIDE);
  return [...inside.map((s) => ({ ...s, outside: false })), ...outside.map((s) => ({ ...s, outside: true }))]
    .sort(order)
    .slice(0, opts.limit)
    .map((s) => ({ path: s.n.path, score: s.score, outside: s.outside }));
}
