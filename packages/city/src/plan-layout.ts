import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';

/** Building plan layout (Fase 17b): pure and deterministic, shared by the desktop view and its tests. */
export type DoorSide = 'n' | 's' | 'e' | 'w';

export interface PlanLayoutInput {
  rooms: { path: string; wing: string; rank: number }[];
  corridors: { from: string; to: string; weight: number }[];
  doors: { module: string; dx: number; dy: number }[];
}

export interface PlanLayout {
  rooms: Record<string, { x: number; y: number; w: number; h: number }>;
  wings: { wing: string; x: number; y: number; w: number; h: number }[];
  doors: Record<string, { x: number; y: number; side: DoorSide }>;
  bounds: { x: number; y: number; w: number; h: number };
}

const ITERATIONS = 200;
const WING_PAD = 18;
const MARGIN = 72;

/** Three size steps by importance. */
export function roomSize(rank: number): { w: number; h: number } {
  if (rank >= 0.66) return { w: 176, h: 46 };
  if (rank >= 0.33) return { w: 152, h: 40 };
  return { w: 132, h: 34 };
}

/** Border side facing the other building; y grows southward like Building.position.y. */
export function doorSide(dx: number, dy: number): DoorSide {
  if (dx === 0 && dy === 0) return 's';
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'e' : 'w';
  return dy > 0 ? 's' : 'n';
}

function lcg(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

interface Node extends SimulationNodeDatum {
  id: string;
  wing: string;
  w: number;
  h: number;
}
interface Link extends SimulationLinkDatum<Node> {
  weight: number;
}

export function layoutPlan(input: PlanLayoutInput, seed = 1): PlanLayout {
  const wingNames = [...new Set(input.rooms.map((r) => r.wing))].sort();
  const radius = wingNames.length > 1 ? 150 + 45 * wingNames.length : 0;
  const centers = new Map(
    wingNames.map((w, i) => {
      const a = (2 * Math.PI * i) / wingNames.length;
      return [w, { x: radius * Math.cos(a), y: radius * Math.sin(a) }];
    }),
  );
  const nodes: Node[] = input.rooms.map((r) => ({ id: r.path, wing: r.wing, ...roomSize(r.rank) }));
  const ids = new Set(nodes.map((n) => n.id));
  const links: Link[] = input.corridors
    .filter((c) => c.from !== c.to && ids.has(c.from) && ids.has(c.to))
    .map((c) => ({ source: c.from, target: c.to, weight: c.weight }));

  const sim = forceSimulation<Node>(nodes)
    .randomSource(lcg(seed))
    .force(
      'link',
      forceLink<Node, Link>(links)
        .id((d) => d.id)
        .distance(110)
        .strength((l) => Math.min(0.12 + 0.04 * l.weight, 0.45)),
    )
    .force('charge', forceManyBody<Node>().strength(-320))
    .force('x', forceX<Node>((d) => centers.get(d.wing)!.x).strength(0.14))
    .force('y', forceY<Node>((d) => centers.get(d.wing)!.y).strength(0.14))
    .force('collide', forceCollide<Node>((d) => Math.hypot(d.w, d.h) / 2 + 8))
    .stop();
  for (let i = 0; i < ITERATIONS; i++) sim.tick();

  const rooms: PlanLayout['rooms'] = {};
  for (const n of nodes) rooms[n.id] = { x: Math.round((n.x ?? 0) - n.w / 2), y: Math.round((n.y ?? 0) - n.h / 2), w: n.w, h: n.h };

  const wings: PlanLayout['wings'] = [];
  for (const wing of wingNames) {
    if (!wing) continue;
    const rs = nodes.filter((n) => n.wing === wing).map((n) => rooms[n.id]!);
    const x0 = Math.min(...rs.map((r) => r.x)) - WING_PAD;
    const y0 = Math.min(...rs.map((r) => r.y)) - WING_PAD - 14;
    const x1 = Math.max(...rs.map((r) => r.x + r.w)) + WING_PAD;
    const y1 = Math.max(...rs.map((r) => r.y + r.h)) + WING_PAD;
    wings.push({ wing, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }

  const all = [...Object.values(rooms), ...wings];
  const bx0 = (all.length ? Math.min(...all.map((r) => r.x)) : 0) - MARGIN;
  const by0 = (all.length ? Math.min(...all.map((r) => r.y)) : 0) - MARGIN;
  const bx1 = (all.length ? Math.max(...all.map((r) => r.x + r.w)) : 0) + MARGIN;
  const by1 = (all.length ? Math.max(...all.map((r) => r.y + r.h)) : 0) + MARGIN;
  const bounds = { x: bx0, y: by0, w: bx1 - bx0, h: by1 - by0 };

  const doors: PlanLayout['doors'] = {};
  const bySide = new Map<DoorSide, PlanLayoutInput['doors']>();
  for (const d of input.doors) {
    const side = doorSide(d.dx, d.dy);
    bySide.set(side, [...(bySide.get(side) ?? []), d]);
  }
  for (const [side, list] of bySide) {
    const horizontal = side === 'n' || side === 's';
    const sorted = [...list].sort((a, b) => (horizontal ? a.dx - b.dx : a.dy - b.dy) || a.module.localeCompare(b.module));
    sorted.forEach((d, i) => {
      const t = (i + 1) / (sorted.length + 1);
      doors[d.module] = {
        side,
        x: Math.round(side === 'e' ? bounds.x + bounds.w : side === 'w' ? bounds.x : bounds.x + t * bounds.w),
        y: Math.round(side === 's' ? bounds.y + bounds.h : side === 'n' ? bounds.y : bounds.y + t * bounds.h),
      };
    });
  }
  return { rooms, wings, doors, bounds };
}
