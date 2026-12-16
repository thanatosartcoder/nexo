/**
 * City layout (SPEC §10.1): a force layout over the import graph, snapped to a grid.
 * Coupled modules end up close and streets follow dependencies. Positions are
 * persisted by the caller and passed back as `previous`, so the city is stable:
 * existing buildings never move; new ones go to a free cell next to their neighbours.
 */
export const CELL = 3.4;

export interface Cell {
  x: number;
  y: number;
}

export interface LayoutNode {
  id: string;
  /** Larger nodes are placed first, closer to the centre. */
  size: number;
}

export interface LayoutEdge {
  from: string;
  to: string;
  weight: number;
}

const key = (c: Cell) => `${c.x},${c.y}`;

/** Undirected, merged edge weights. */
function neighbours(edges: LayoutEdge[]): Map<string, Map<string, number>> {
  const n = new Map<string, Map<string, number>>();
  const add = (a: string, b: string, w: number) => {
    if (a === b) return;
    const m = n.get(a) ?? new Map<string, number>();
    m.set(b, (m.get(b) ?? 0) + w);
    n.set(a, m);
  };
  for (const e of edges) {
    add(e.from, e.to, e.weight);
    add(e.to, e.from, e.weight);
  }
  return n;
}

/** Deterministic Fruchterman–Reingold; k = 1 cell. */
export function forceLayout(nodes: LayoutNode[], edges: LayoutEdge[], iterations = 400): Map<string, { x: number; y: number }> {
  const order = [...nodes].sort((a, b) => b.size - a.size || a.id.localeCompare(b.id));
  const pos = new Map<string, { x: number; y: number }>();
  // Golden-angle spiral start: deterministic and spread out.
  order.forEach((n, i) => {
    const r = Math.sqrt(i) * 0.9;
    const a = i * 2.39996;
    pos.set(n.id, { x: r * Math.cos(a), y: r * Math.sin(a) });
  });
  const nb = neighbours(edges);
  const ids = order.map((n) => n.id);
  for (let it = 0; it < iterations; it++) {
    const t = 0.6 * (1 - it / iterations) + 0.02;
    const disp = new Map(ids.map((id) => [id, { x: 0, y: 0 }]));
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos.get(ids[i]!)!;
        const b = pos.get(ids[j]!)!;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let d = Math.hypot(dx, dy);
        if (d < 1e-3) {
          dx = 0.01 * (i - j);
          dy = 0.01;
          d = Math.hypot(dx, dy);
        }
        const f = 1.4 / d; // k² / d with a little extra room between buildings
        const da = disp.get(ids[i]!)!;
        const db = disp.get(ids[j]!)!;
        da.x += (dx / d) * f;
        da.y += (dy / d) * f;
        db.x -= (dx / d) * f;
        db.y -= (dy / d) * f;
      }
    }
    for (const [a, m] of nb) {
      for (const [b, w] of m) {
        if (a > b) continue;
        const pa = pos.get(a);
        const pb = pos.get(b);
        if (!pa || !pb) continue;
        const dx = pa.x - pb.x;
        const dy = pa.y - pb.y;
        const d = Math.max(1e-3, Math.hypot(dx, dy));
        const f = d * d * 0.35 * (1 + Math.log2(w));
        disp.get(a)!.x -= (dx / d) * f;
        disp.get(a)!.y -= (dy / d) * f;
        disp.get(b)!.x += (dx / d) * f;
        disp.get(b)!.y += (dy / d) * f;
      }
    }
    for (const id of ids) {
      const p = pos.get(id)!;
      const v = disp.get(id)!;
      v.x -= p.x * 0.08; // gravity keeps unconnected modules from drifting away
      v.y -= p.y * 0.08;
      const len = Math.hypot(v.x, v.y);
      if (len > 0) {
        const step = Math.min(len, t);
        p.x += (v.x / len) * step;
        p.y += (v.y / len) * step;
      }
    }
  }
  return pos;
}

/** Nearest free cell to a point, spiralling out; ties resolved deterministically. */
function nearestFree(target: { x: number; y: number }, taken: Set<string>): Cell {
  const cx = Math.round(target.x);
  const cy = Math.round(target.y);
  for (let r = 0; r < 200; r++) {
    const ring: Cell[] = [];
    for (let x = cx - r; x <= cx + r; x++) {
      for (let y = cy - r; y <= cy + r; y++) {
        if (Math.max(Math.abs(x - cx), Math.abs(y - cy)) === r) ring.push({ x, y });
      }
    }
    ring.sort((a, b) => Math.hypot(a.x - target.x, a.y - target.y) - Math.hypot(b.x - target.x, b.y - target.y) || a.x - b.x || a.y - b.y);
    const free = ring.find((c) => !taken.has(key(c)));
    if (free) return free;
  }
  throw new Error('city layout: no free cell');
}

/**
 * Grid cells for every node. `previous` (cells) are kept as they are; with no
 * previous positions at all the whole city is laid out from the force layout.
 */
export function layoutCity(nodes: LayoutNode[], edges: LayoutEdge[], previous: Map<string, Cell> = new Map()): Map<string, Cell> {
  const out = new Map<string, Cell>();
  const taken = new Set<string>();
  const order = [...nodes].sort((a, b) => b.size - a.size || a.id.localeCompare(b.id));
  for (const n of order) {
    const p = previous.get(n.id);
    if (!p) continue;
    const c = { x: Math.round(p.x), y: Math.round(p.y) };
    if (taken.has(key(c))) continue; // two modules on one cell (hand-edited DB): re-place the second
    out.set(n.id, c);
    taken.add(key(c));
  }
  const fresh = order.filter((n) => !out.has(n.id));
  if (!fresh.length) return out;

  if (out.size === 0) {
    const raw = forceLayout(nodes, edges);
    // Scale so the median distance to the nearest neighbour is one cell: compact,
    // whatever the balance of forces, while keeping who is next to whom.
    const pts = [...raw.values()];
    const nearest = pts
      .map((p) => Math.min(...pts.filter((q) => q !== p).map((q) => Math.hypot(p.x - q.x, p.y - q.y))))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    const median = nearest[Math.floor(nearest.length / 2)] ?? 1;
    const k = median > 1e-6 ? 1 / median : 1;
    const pos = new Map([...raw].map(([id, p]) => [id, { x: p.x * k, y: p.y * k }]));
    // Place from the centre outwards so the middle of the city is dense.
    const byDistance = [...order].sort((a, b) => {
      const pa = pos.get(a.id)!;
      const pb = pos.get(b.id)!;
      return Math.hypot(pa.x, pa.y) - Math.hypot(pb.x, pb.y) || b.size - a.size;
    });
    for (const n of byDistance) {
      const c = nearestFree(pos.get(n.id)!, taken);
      out.set(n.id, c);
      taken.add(key(c));
    }
    return out;
  }

  const nb = neighbours(edges);
  for (const n of fresh) {
    const placed = [...(nb.get(n.id) ?? new Map<string, number>())].filter(([id]) => out.has(id));
    let target: { x: number; y: number };
    if (placed.length) {
      const total = placed.reduce((s, [, w]) => s + w, 0);
      target = placed.reduce((acc, [id, w]) => ({ x: acc.x + (out.get(id)!.x * w) / total, y: acc.y + (out.get(id)!.y * w) / total }), { x: 0, y: 0 });
    } else {
      const cells = [...out.values()];
      target = { x: cells.reduce((s, c) => s + c.x, 0) / cells.length, y: cells.reduce((s, c) => s + c.y, 0) / cells.length };
    }
    const c = nearestFree(target, taken);
    out.set(n.id, c);
    taken.add(key(c));
  }
  return out;
}

/**
 * A street for a dependency: an L along the corridors between cells (cell ± ½),
 * in world units. Corridors are where the grid lines are, so streets never cross buildings.
 */
export function streetPath(a: Cell, b: Cell): { x: number; y: number }[] {
  const sx = Math.sign(b.x - a.x) || 1;
  const sy = Math.sign(b.y - a.y) || 1;
  const start = { x: a.x + 0.5 * sx, y: a.y + 0.5 * sy };
  const end = { x: b.x - 0.5 * sx, y: b.y - 0.5 * sy };
  const pts = [start, { x: end.x, y: start.y }, end];
  return pts
    .filter((p, i) => i === 0 || p.x !== pts[i - 1]!.x || p.y !== pts[i - 1]!.y)
    .map((p) => ({ x: p.x * CELL, y: p.y * CELL }));
}
