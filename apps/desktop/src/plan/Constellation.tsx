import { useEffect, useRef } from 'react';
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import type { PlanCorridor, PlanDoor, PlanRoom } from '@hub/shared';
import { hueOf } from './hue';
import { moduleLabel } from '../city/moduleLabel';
import { t, useLocale } from '../i18n';

/**
 * Constellation style of the building plan (§8.13): every file is a glowing point coloured by its import community,
 * drawn on a 2D canvas. The top CORE rooms settle live with d3-force; the rest orbit their best-connected placed
 * neighbour and fade in as the camera zooms closer. The render loop only runs while something moves.
 */
export interface ConstellationProps {
  module: string;
  /** Rooms in rank order (the core sends them ranked), up to 3000. */
  rooms: PlanRoom[];
  corridors: PlanCorridor[];
  doors: PlanDoor[];
  selected?: string;
  neighbors: { out: Set<string>; inn: Set<string> };
  matches?: Set<string>;
  edited: Set<string>;
  delivered: Set<string>;
  reduced: boolean;
  onSelect: (path: string | undefined) => void;
  onDoor: (module: string) => void;
}

const CORE = 600;
/** Satellite tiers: [first index, zoom ratio (vs. the overview zoom) at which it starts to fade in]. */
const TIERS: [number, number][] = [
  [CORE, 1.5],
  [1200, 2.3],
  [2000, 3.3],
];
const FADE = 0.35;
const KEY_LABELS = 12;
const MAX_LABELS = 140;
const MIN_COMMUNITY = 3;
const MIN_K = 0.08;
const MAX_K = 12;
const PRE_TICKS = 40;
const REDUCED_TICKS = 260;
const GOLDEN = Math.PI * (3 - Math.sqrt(5));
const INTRO_MS = 520;
/** Doors sit on a ring this far (world units) outside the core's extent. */
const DOOR_GAP = 46;
/** Minimum angle between two doors on the ring, and the most a door may slide from its neighbour's real direction. */
const DOOR_MIN_ARC = 0.14;
const DOOR_MAX_SLIDE = 1.1;
/** Linked rooms whose own point is not revealed yet draw their door edge to the nearest revealed ancestor. */
const REVEALED = 0.3;
/** Door-label nudges (×17 px along the outward normal), preferring outward. */
const LABEL_STEPS = [0, 1, 2, -1, 3, -2, 4, 5, 6, 7, 8, 9, 10];

/** Luminous pastel palette for communities on the dark sky. */
const COMMUNITY = ['#B79CFF', '#6FE3F0', '#B8F36B', '#FF8FC8', '#FFC966', '#7AA7FF', '#FFAD8A', '#7CF2B4', '#F2E36B', '#E08CFF'] as const;
const NEUTRAL = '#8C94A8';
const SKY_IN = '#0E1226';
const SKY_OUT = '#04050A';
const FONT = '500 11px "Inter Variable", Inter, system-ui, sans-serif';

interface Star extends SimulationNodeDatum {
  i: number;
  path: string;
  name: string;
  r: number;
  color: number;
  tier: number;
  anchor: number;
  ox: number;
  oy: number;
  lb: boolean;
}
type Link = SimulationLinkDatum<Star> & { same: boolean; w?: number };

/** A door to a neighbouring building: a fixed node of the simulation, placed on the outer ring every tick. */
interface DoorStar extends Star {
  di: number;
  module: string;
  /** Unit direction toward the neighbour (spread evenly when the city does not know it). */
  ux: number;
  uy: number;
  known: boolean;
  /** Linked rooms: room index, its simulated ancestor (-1 if none) and the summed edge weight. */
  links: { i: number; root: number; w: number }[];
  set: Set<number>;
}

interface Graph {
  stars: Star[];
  /** Directed corridors as index pairs. */
  es: Int32Array;
  et: Int32Array;
  /** Edge indices bucketed by [tier][colour]. */
  buckets: number[][][];
  colors: string[];
  sprites: HTMLCanvasElement[];
  index: Map<string, number>;
  sim?: Simulation<Star, Link>;
  doors: DoorStar[];
  nCore: number;
  communities: number;
  buildMs: number;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function lcg(seed: number): () => number {
  let s = seed || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}
function rgba(hex: string, a: number): string {
  const n = parseInt(hex.slice(1, 7), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
function cssColor(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
}

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;
const wrap = (a: number) => norm(a + Math.PI) - Math.PI;

/** Centre and radius of the simulated core (points included). */
function extent(stars: Star[], nCore: number): { cx: number; cy: number; R: number } {
  let sx = 0;
  let sy = 0;
  for (let i = 0; i < nCore; i++) {
    sx += stars[i]!.x!;
    sy += stars[i]!.y!;
  }
  const cx = nCore ? sx / nCore : 0;
  const cy = nCore ? sy / nCore : 0;
  let R = 20;
  for (let i = 0; i < nCore; i++) {
    const s = stars[i]!;
    R = Math.max(R, Math.hypot(s.x! - cx, s.y! - cy) + s.r);
  }
  return { cx, cy, R };
}

/**
 * Puts every door on the outer ring: at its neighbour's direction, slid toward the weighted centroid of its linked
 * rooms (more when that centroid is clearly off-centre, at most DOOR_MAX_SLIDE), then spread so no two doors are
 * closer than DOOR_MIN_ARC. Pure function of the room positions, so it is deterministic. Returns the ring radius.
 */
function layoutDoors(stars: Star[], nCore: number, doors: DoorStar[]): number {
  const { cx, cy, R } = extent(stars, nCore);
  const rho = R + DOOR_GAP;
  const m = doors.length;
  const th = new Float64Array(m);
  for (let d = 0; d < m; d++) {
    const ds = doors[d]!;
    const base = Math.atan2(ds.uy, ds.ux);
    let sx = 0;
    let sy = 0;
    let sw = 0;
    for (const l of ds.links) {
      if (l.root < 0) continue;
      const s = stars[l.root]!;
      sx += (s.x! - cx) * l.w;
      sy += (s.y! - cy) * l.w;
      sw += l.w;
    }
    let t = base;
    if (sw > 0) {
      const mx = sx / sw;
      const my = sy / sw;
      const f = Math.min(1, Math.hypot(mx, my) / (0.35 * R));
      const diff = wrap(Math.atan2(my, mx) - base);
      t = ds.known ? base + Math.max(-DOOR_MAX_SLIDE, Math.min(DOOR_MAX_SLIDE, diff * 0.6 * f)) : base + diff * f;
    }
    th[d] = t;
  }
  if (m > 1) {
    const gap = Math.min(DOOR_MIN_ARC, (TAU / m) * 0.95);
    const ord = Array.from({ length: m }, (_, d) => d);
    for (let it = 0; it < 60; it++) {
      ord.sort((a, b) => norm(th[a]!) - norm(th[b]!) || a - b);
      let moved = false;
      for (let j = 0; j < m; j++) {
        const a = ord[j]!;
        const b = ord[(j + 1) % m]!;
        const g = norm(th[b]! - th[a]!);
        if (g < gap - 1e-9) {
          const push = (gap - g) / 2;
          th[a] = th[a]! - push;
          th[b] = th[b]! + push;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  for (let d = 0; d < m; d++) {
    const ds = doors[d]!;
    ds.x = ds.fx = cx + Math.cos(th[d]!) * rho;
    ds.y = ds.fy = cy + Math.sin(th[d]!) * rho;
    ds.vx = ds.vy = 0;
  }
  return rho;
}

function sprite(color: string): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, rgba(color, 0.9));
  grad.addColorStop(0.22, rgba(color, 0.38));
  grad.addColorStop(0.55, rgba(color, 0.1));
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

/** Louvain local-moving phase over nodes 0..n-1 in index order (deterministic). */
function localMove(n: number, nbr: number[][], nw: number[][], k: Float64Array, m2: number): Int32Array {
  const comm = new Int32Array(n);
  const tot = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    comm[i] = i;
    tot[i] = k[i]!;
  }
  const wc = new Map<number, number>();
  for (let pass = 0; pass < 16; pass++) {
    let moved = 0;
    for (let i = 0; i < n; i++) {
      const ni = nbr[i]!;
      if (!ni.length) continue;
      wc.clear();
      for (let j = 0; j < ni.length; j++) {
        const c = comm[ni[j]!]!;
        wc.set(c, (wc.get(c) ?? 0) + nw[i]![j]!);
      }
      const c0 = comm[i]!;
      tot[c0] = tot[c0]! - k[i]!;
      let best = c0;
      let gain = (wc.get(c0) ?? 0) - (tot[c0]! * k[i]!) / m2;
      for (const [c, w] of wc) {
        const g = w - (tot[c]! * k[i]!) / m2;
        if (g > gain + 1e-12) {
          gain = g;
          best = c;
        }
      }
      tot[best] = tot[best]! + k[i]!;
      if (best !== c0) {
        comm[i] = best;
        moved++;
      }
    }
    if (!moved) break;
  }
  return comm;
}

/**
 * Louvain (local moving + aggregation, a few levels) on the undirected weighted import graph. Nodes are visited in
 * rank order so the same building always yields the same communities.
 */
function louvain(n: number, nbr: number[][], nw: number[][]): Int32Array {
  const member = new Int32Array(n);
  for (let i = 0; i < n; i++) member[i] = i;
  let k = new Float64Array(n);
  let m2 = 0;
  for (let i = 0; i < n; i++) {
    for (const w of nw[i]!) k[i] = k[i]! + w;
    m2 += k[i]!;
  }
  if (!m2) return member;
  let gn = n;
  let gNbr = nbr;
  let gNw = nw;
  for (let level = 0; level < 6; level++) {
    const comm = localMove(gn, gNbr, gNw, k, m2);
    const id = new Map<number, number>();
    for (let i = 0; i < gn; i++) if (!id.has(comm[i]!)) id.set(comm[i]!, id.size);
    const cn = id.size;
    for (let i = 0; i < n; i++) member[i] = id.get(comm[member[i]!]!)!;
    if (cn === gn) break;
    const nk = new Float64Array(cn);
    const agg: Map<number, number>[] = Array.from({ length: cn }, () => new Map());
    for (let i = 0; i < gn; i++) {
      const ci = id.get(comm[i]!)!;
      nk[ci] = nk[ci]! + k[i]!;
      const ni = gNbr[i]!;
      for (let j = 0; j < ni.length; j++) {
        const cj = id.get(comm[ni[j]!]!)!;
        if (cj !== ci) agg[ci]!.set(cj, (agg[ci]!.get(cj) ?? 0) + gNw[i]![j]!);
      }
    }
    gn = cn;
    gNbr = agg.map((m) => [...m.keys()]);
    gNw = agg.map((m) => [...m.values()]);
    k = nk;
  }
  return member;
}

function buildGraph(
  module: string,
  rooms: PlanRoom[],
  corridors: PlanCorridor[],
  planDoors: PlanDoor[],
  reduced: boolean,
  carry: Map<string, { x: number; y: number }>,
): Graph {
  const t0 = performance.now();
  const n = rooms.length;
  const index = new Map<string, number>();
  rooms.forEach((r, i) => index.set(r.path, i));
  const es: number[] = [];
  const et: number[] = [];
  const und = new Map<number, number>();
  for (const c of corridors) {
    const a = index.get(c.from);
    const b = index.get(c.to);
    if (a === undefined || b === undefined || a === b) continue;
    es.push(a);
    et.push(b);
    const key = a < b ? a * n + b : b * n + a;
    und.set(key, (und.get(key) ?? 0) + c.weight);
  }
  const nbr: number[][] = Array.from({ length: n }, () => []);
  const nw: number[][] = Array.from({ length: n }, () => []);
  for (const [key, w] of und) {
    const a = Math.floor(key / n);
    const b = key % n;
    nbr[a]!.push(b);
    nw[a]!.push(w);
    nbr[b]!.push(a);
    nw[b]!.push(w);
  }

  // Communities: Louvain, then tiny ones fold into a neutral «otros»; colours go by size.
  const raw = louvain(n, nbr, nw);
  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) size.set(raw[i]!, (size.get(raw[i]!) ?? 0) + 1);
  const ordered = [...size.entries()].filter(([, s]) => s >= MIN_COMMUNITY).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  const colorOf = new Map(ordered.map(([c], i) => [c, i % COMMUNITY.length]));
  const colors = [...COMMUNITY, NEUTRAL];
  const neutral = COMMUNITY.length;

  const nCore = Math.min(n, CORE);
  const tierOf = (i: number) => (i < CORE ? 0 : i < TIERS[1]![0] ? 1 : i < TIERS[2]![0] ? 2 : 3);
  const rnd = lcg(hash(module));
  const stars: Star[] = rooms.map((r, i) => {
    const core = i < nCore;
    const rr = Math.sqrt(Math.max(r.rank, 0));
    return {
      i,
      path: r.path,
      name: r.path.split('/').at(-1) ?? r.path,
      r: core ? 2.2 + 8.5 * rr : 1.3 + 2.4 * rr,
      color: colorOf.get(raw[i]!) ?? neutral,
      tier: tierOf(i),
      anchor: -1,
      ox: 0,
      oy: 0,
      lb: r.loadBearing,
    };
  });

  // Seed core positions: previous ones when the same rooms come back, else one cluster per community.
  const clusters = new Map<number, { x: number; y: number; s: number }>();
  ordered.forEach(([c, s], k) => {
    const d = 34 * Math.sqrt(k + 0.6);
    clusters.set(c, { x: Math.cos(k * GOLDEN) * d, y: Math.sin(k * GOLDEN) * d, s });
  });
  let reused = 0;
  for (let i = 0; i < nCore; i++) {
    const st = stars[i]!;
    const prev = carry.get(st.path);
    if (prev) {
      st.x = prev.x;
      st.y = prev.y;
      reused++;
      continue;
    }
    const cl = clusters.get(raw[i]!);
    const a = rnd() * Math.PI * 2;
    if (cl) {
      const d = Math.sqrt(rnd()) * (6 + Math.sqrt(cl.s) * 5);
      st.x = cl.x + Math.cos(a) * d;
      st.y = cl.y + Math.sin(a) * d;
    } else {
      const d = 60 + Math.sqrt(nCore) * 4 + rnd() * 40;
      st.x = Math.cos(a) * d;
      st.y = Math.sin(a) * d;
    }
  }

  // Satellites orbit their heaviest already-placed neighbour (deterministic, in rank order).
  const kids = new Int32Array(n);
  for (let i = nCore; i < n; i++) {
    const st = stars[i]!;
    let best = -1;
    let bw = 0;
    const ni = nbr[i]!;
    for (let j = 0; j < ni.length; j++) {
      const o = ni[j]!;
      const w = nw[i]![j]!;
      if (o < i && (w > bw || (w === bw && o < best))) {
        best = o;
        bw = w;
      }
    }
    const h = hash(st.path);
    if (best >= 0) {
      const kk = kids[best]!;
      kids[best] = kk + 1;
      const a = (h % 6283) / 1000 + kk * GOLDEN;
      const d = stars[best]!.r + 4 + 3.4 * Math.sqrt(kk + 1);
      st.anchor = best;
      st.ox = Math.cos(a) * d;
      st.oy = Math.sin(a) * d;
      if (st.color === neutral) st.color = stars[best]!.color;
    } else {
      const a = (h % 6283) / 1000;
      st.ox = Math.cos(a);
      st.oy = Math.sin(a);
      st.anchor = -1 - ((h >>> 13) % 60);
    }
  }

  // Doors: fixed simulation nodes after the core, linked to the rooms that talk to that neighbour.
  const unknown = planDoors.filter((d) => !d.dx && !d.dy).length;
  let u = 0;
  const doorStars: DoorStar[] = planDoors.map((d, di) => {
    let ux = d.dx;
    let uy = d.dy;
    const known = !!(ux || uy);
    if (!known) {
      const a = -Math.PI / 2 + (u++ * TAU) / Math.max(unknown, 1);
      ux = Math.cos(a);
      uy = Math.sin(a);
    }
    const links: DoorStar['links'] = [];
    for (const l of d.links ?? []) {
      const i = index.get(l.path);
      if (i === undefined) continue;
      let root = i;
      while (root >= nCore) root = stars[root]!.anchor;
      links.push({ i, root: root >= 0 ? root : -1, w: Math.max(l.out + l.in, 1e-3) });
    }
    return {
      i: nCore + di,
      path: `door:${d.module}`,
      name: d.module,
      r: 0,
      color: 0,
      tier: 0,
      anchor: -1,
      ox: 0,
      oy: 0,
      lb: false,
      di,
      module: d.module,
      ux,
      uy,
      known,
      links,
      set: new Set(links.map((l) => l.i)),
    };
  });

  const buckets: number[][][] = [0, 1, 2, 3].map(() => colors.map(() => []));
  for (let e = 0; e < es.length; e++) {
    const s = stars[es[e]!]!;
    const t = stars[et[e]!]!;
    buckets[Math.max(s.tier, t.tier)]![s.color]!.push(e);
  }

  let sim: Simulation<Star, Link> | undefined;
  if (nCore) {
    const coreStars = stars.slice(0, nCore);
    const deg = new Int32Array(nCore);
    const links: Link[] = [];
    for (let e = 0; e < es.length; e++) {
      const a = es[e]!;
      const b = et[e]!;
      if (a >= nCore || b >= nCore) continue;
      deg[a] = deg[a]! + 1;
      deg[b] = deg[b]! + 1;
      links.push({ source: a, target: b, same: raw[a] === raw[b] });
    }
    // Door → core-room springs: weak, scaled by the link's weight within that door, so the rooms that talk to a
    // neighbour lean toward its door without tearing their community apart. Satellites only get a drawn edge.
    const ring = { rho: layoutDoors(stars, nCore, doorStars) };
    const doorLinks: Link[] = [];
    for (const ds of doorStars) {
      const maxW = ds.links.reduce((mm, l) => Math.max(mm, l.w), 1e-9);
      for (const l of ds.links) if (l.i < nCore) doorLinks.push({ source: ds.i, target: l.i, same: false, w: l.w / maxW });
    }
    const doorDist = () => ring.rho * 0.6;
    const doorForce = forceLink<Star, Link>(doorLinks)
      .distance(doorDist)
      .strength((l) => 0.012 + 0.05 * (l.w ?? 0));
    const ringForce = () => {
      const rho = layoutDoors(stars, nCore, doorStars);
      if (Math.abs(rho - ring.rho) > ring.rho * 0.08) {
        ring.rho = rho;
        doorForce.distance(doorDist);
      }
    };
    sim = forceSimulation<Star, Link>([...coreStars, ...doorStars])
      .randomSource(lcg(hash(module) ^ 0x9e3779b9))
      .alpha(reused > nCore / 2 ? 0.25 : 1)
      .alphaDecay(reduced ? 0.022 : 0.042)
      .velocityDecay(0.36)
      .force(
        'link',
        forceLink<Star, Link>(links)
          .distance((l) => {
            const s = l.source as Star;
            const t = l.target as Star;
            return (l.same ? 14 : 60) + s.r + t.r;
          })
          .strength((l) => (l.same ? 0.9 : 0.25) / Math.max(1, Math.min(deg[(l.source as Star).i]!, deg[(l.target as Star).i]!))),
      )
      .force('doors', doorForce)
      .force('ring', ringForce)
      .force('charge', forceManyBody<Star>().strength((d) => (d.i >= nCore ? 0 : -10 - d.r * 5)).distanceMax(320).theta(0.95))
      .force('collide', forceCollide<Star>((d) => (d.i >= nCore ? 0 : d.r + 1.6)).strength(0.8))
      .force('x', forceX<Star>(0).strength(0.045))
      .force('y', forceY<Star>(0).strength(0.045))
      .stop();
    sim.tick(reduced ? REDUCED_TICKS : PRE_TICKS);
    if (reduced) sim.alpha(0);
  }

  return {
    stars,
    es: Int32Array.from(es),
    et: Int32Array.from(et),
    buckets,
    colors,
    sprites: colors.map(sprite),
    index,
    sim,
    doors: doorStars,
    nCore,
    communities: ordered.length,
    buildMs: performance.now() - t0,
  };
}

interface Cam {
  x: number;
  y: number;
  k: number;
}
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export function Constellation(props: ConstellationProps) {
  const locale = useLocale((s) => s.locale); // re-render the label and redraw the canvas text on a language change
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const kickRef = useRef<() => void>(() => {});
  const focusRef = useRef<(path: string, minRatio?: number) => void>(() => {});
  const carryRef = useRef(new Map<string, { x: number; y: number }>());

  const { module, rooms, corridors, reduced } = props;
  // Door geometry is part of the graph (fixed simulation nodes); the edit counts on doors only need a redraw.
  const doorKey = props.doors.map((d) => `${d.module}:${d.links?.length ?? 0}:${d.links?.[0]?.path ?? ''}`).join(',');
  const graphKey = `${module}|${rooms.length}|${rooms[0]?.path ?? ''}|${rooms.at(-1)?.path ?? ''}|${corridors.length}|${doorKey}`;

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const mountedAt = performance.now();
    const p0 = propsRef.current;
    const g = buildGraph(p0.module, p0.rooms, p0.corridors, p0.doors, p0.reduced, carryRef.current);
    const { stars, es, et, buckets, colors, sprites, nCore } = g;
    const doorStars = g.doors;
    const doorHues = doorStars.map((d) => hueOf(d.module));
    const n = stars.length;
    const BLUE = cssColor('--color-blueprint', '#7B9BD1');
    const AMBER = cssColor('--color-warning', '#E3B25E');
    const CTA = cssColor('--color-cta', '#F4EDE4');
    const TEXT = cssColor('--color-text', '#F4EDE4');
    const vis = new Float32Array(n);
    const labelW = new Map<number, number>();
    const doorSprites = new Map<string, HTMLCanvasElement>();
    const doorSprite = (hue: string) => doorSprites.get(hue) ?? (doorSprites.set(hue, sprite(hue)), doorSprites.get(hue)!);

    let w = 0;
    let h = 0;
    let dpr = 1;
    let sky: HTMLCanvasElement | undefined;
    const cam: Cam = { x: 0, y: 0, k: 1 };
    let fitK = 1;
    let userCam = false;
    let tween: { from: Cam; to: Cam; t0: number; ms: number } | undefined;
    let simActive = !!g.sim && !p0.reduced;
    let raf = 0;
    let firstPaint = 0;
    let hovered = -1;
    let hoverDoor = -1;
    let hoverT = 0;
    let dragging = -1;
    let cx = 0;
    let cy = 0;
    let R = 1;
    /** Point scale: past ~2× the overview zoom points stop growing on screen so close-ups stay readable. */
    let rs = 1;
    const frameMs: number[] = [];
    const tickMs: number[] = [];
    let frames = 0;

    const bounds = () => {
      ({ cx, cy, R } = extent(stars, nCore));
    };
    const place = () => {
      for (let i = nCore; i < n; i++) {
        const s = stars[i]!;
        if (s.anchor >= 0) {
          const a = stars[s.anchor]!;
          s.x = a.x! + s.ox;
          s.y = a.y! + s.oy;
        } else {
          const d = R + 14 + (-1 - s.anchor) * 1.6;
          s.x = cx + s.ox * d;
          s.y = cy + s.oy * d;
        }
      }
      // Doors move with the simulation (ring force); without a live simulation they are placed here.
      if (!simActive) layoutDoors(stars, nCore, doorStars);
    };
    /** Room a door edge ends at: the room itself once revealed, else its nearest revealed ancestor (-1: skip). */
    const endpoint = (i: number) => {
      let j = i;
      while (j >= 0 && vis[j]! < REVEALED) j = j >= nCore ? stars[j]!.anchor : -1;
      return j;
    };
    /** Camera that frames the core (and the doors) inside the free area right of the card. */
    const fitCam = (): Cam => {
      const left = w > 900 ? 330 : 24;
      const aw = Math.max(w - left - 40, 80);
      const ah = Math.max(h - 80, 80);
      const span = (R + 70) * 2;
      // Door labels sit outside the ring: keep screen room on the side(s) that have side labels.
      const lab = Math.min(140, aw * 0.22);
      let ll = 0;
      let rl = 0;
      for (const ds of doorStars) {
        const ux = ds.x! - cx;
        const ul = Math.hypot(ux, ds.y! - cy) || 1;
        if (ux / ul <= -0.38) ll = lab;
        else if (ux / ul >= 0.38) rl = lab;
      }
      const bw = aw - ll - rl;
      const k = Math.min(Math.max(Math.min(bw / span, ah / span), MIN_K), 3);
      return { k, x: left + ll + bw / 2 - cx * k, y: 40 + ah / 2 - cy * k };
    };

    const ratio = () => cam.k / fitK;
    const forced = (i: number) => {
      const p = propsRef.current;
      const path = stars[i]!.path;
      return (
        i === hovered ||
        (hoverDoor >= 0 && !!doorStars[hoverDoor]?.set.has(i)) ||
        path === p.selected ||
        p.neighbors.out.has(path) ||
        p.neighbors.inn.has(path) ||
        !!p.matches?.has(path) ||
        p.edited.has(path) ||
        p.delivered.has(path)
      );
    };
    const tierAlpha = (t: number) => {
      if (!t) return 1;
      const z = TIERS[t - 1]![1];
      return Math.min(Math.max((ratio() - z) / (z * FADE), 0), 1);
    };

    const drawSky = () => {
      sky = document.createElement('canvas');
      sky.width = Math.max(1, Math.round(w * dpr));
      sky.height = Math.max(1, Math.round(h * dpr));
      const s = sky.getContext('2d')!;
      const grad = s.createRadialGradient(sky.width * 0.58, sky.height * 0.45, 0, sky.width * 0.58, sky.height * 0.45, Math.max(sky.width, sky.height) * 0.75);
      grad.addColorStop(0, SKY_IN);
      grad.addColorStop(1, SKY_OUT);
      s.fillStyle = grad;
      s.fillRect(0, 0, sky.width, sky.height);
      const r = lcg(hash(p0.module) ^ 0x51ed);
      for (let i = 0; i < 160; i++) {
        s.fillStyle = `rgba(220,228,255,${0.05 + r() * 0.22})`;
        const d = (0.4 + r() * 1.1) * dpr;
        s.fillRect(r() * sky.width, r() * sky.height, d, d);
      }
    };

    const draw = (now: number) => {
      const t0 = performance.now();
      const p = propsRef.current;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      if (sky) ctx.drawImage(sky, 0, 0);
      const intro = p.reduced ? 1 : Math.min((now - mountedAt) / INTRO_MS, 1);
      const k = cam.k;
      const door = hoverDoor >= 0 ? doorStars[hoverDoor] : undefined;
      const x0 = -cam.x / k - 20;
      const y0 = -cam.y / k - 20;
      const x1 = (w - cam.x) / k + 20;
      const y1 = (h - cam.y) / k + 20;
      const sel = p.selected !== undefined ? (g.index.get(p.selected) ?? -1) : -1;
      const focus = door ? -1 : sel >= 0 ? sel : hovered;
      const tiers = [1, tierAlpha(1), tierAlpha(2), tierAlpha(3)];
      rs = Math.min(1, (2.2 * fitK) / k);
      for (let i = 0; i < n; i++) {
        const s = stars[i]!;
        const a = tiers[s.tier]!;
        vis[i] = a >= 1 || !s.tier ? 1 : forced(i) ? 1 : a;
      }
      const dimOf = (i: number) => {
        const path = stars[i]!.path;
        if (door) return door.set.has(i) ? 1 : 0.12;
        if (sel >= 0) return i === sel || p.neighbors.out.has(path) || p.neighbors.inn.has(path) ? 1 : 0.12;
        if (p.matches) return p.matches.has(path) ? 1 : 0.2;
        return 1;
      };

      ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * cam.x, dpr * cam.y);
      ctx.lineCap = 'round';
      // Corridors, batched per tier and colour.
      const baseEdge = (sel >= 0 || door ? 0.05 : p.matches ? 0.07 : hovered >= 0 ? 0.11 : 0.2) * intro;
      ctx.lineWidth = 1 / k;
      for (let t = 0; t < 4; t++) {
        const ta = tiers[t]!;
        if (ta <= 0.01 && t) {
          // Forced satellites (search hits, selection) still show their own corridors below.
          continue;
        }
        const row = buckets[t]!;
        for (let c = 0; c < row.length; c++) {
          const list = row[c]!;
          if (!list.length) continue;
          ctx.beginPath();
          let any = false;
          for (const e of list) {
            const a = stars[es[e]!]!;
            const b = stars[et[e]!]!;
            if (vis[a.i]! < 0.02 || vis[b.i]! < 0.02) continue;
            if ((a.x! < x0 && b.x! < x0) || (a.x! > x1 && b.x! > x1) || (a.y! < y0 && b.y! < y0) || (a.y! > y1 && b.y! > y1)) continue;
            ctx.moveTo(a.x!, a.y!);
            ctx.lineTo(b.x!, b.y!);
            any = true;
          }
          if (!any) continue;
          ctx.strokeStyle = colors[c]!;
          ctx.globalAlpha = baseEdge * (t ? ta : 1);
          ctx.stroke();
        }
      }
      // Focus corridors: outgoing blue, incoming amber when selected; community colour on hover.
      if (focus >= 0) {
        ctx.lineWidth = (sel >= 0 ? 1.6 : 1.3) / k;
        ctx.globalAlpha = (sel >= 0 ? 0.9 : 0.75) * intro;
        for (const [dir, col] of [
          [0, sel >= 0 ? BLUE : colors[stars[focus]!.color]!],
          [1, sel >= 0 ? AMBER : colors[stars[focus]!.color]!],
        ] as const) {
          ctx.beginPath();
          for (let e = 0; e < es.length; e++) {
            const from = es[e]!;
            const to = et[e]!;
            if ((dir === 0 ? from : to) !== focus) continue;
            const a = stars[from]!;
            const b = stars[to]!;
            ctx.moveTo(a.x!, a.y!);
            ctx.lineTo(b.x!, b.y!);
          }
          ctx.strokeStyle = col;
          ctx.stroke();
        }
      }

      // Door edges in the door's colour: which files talk to each neighbouring building. Hovering a door lights its
      // edges; a selected (or hovered) room lights its own door edges.
      const hotRoom = door ? -1 : sel >= 0 ? sel : hovered;
      const doorBase = (door ? 0.035 : sel >= 0 ? 0.05 : p.matches ? 0.08 : hovered >= 0 ? 0.13 : 0.24) * intro;
      const ends = new Set<number>();
      for (const ds of doorStars) {
        const on = ds === door;
        ctx.beginPath();
        ends.clear();
        let hot = false;
        for (const l of ds.links) {
          const j = endpoint(l.i);
          if (j < 0 || ends.has(j)) continue;
          ends.add(j);
          if (j === hotRoom) {
            hot = true;
            continue;
          }
          ctx.moveTo(ds.x!, ds.y!);
          ctx.lineTo(stars[j]!.x!, stars[j]!.y!);
        }
        ctx.strokeStyle = doorHues[ds.di]!;
        ctx.lineWidth = (on ? 1.5 : 1.1) / k;
        ctx.globalAlpha = on ? 0.8 * intro : doorBase;
        ctx.stroke();
        if (hot) {
          ctx.beginPath();
          ctx.moveTo(ds.x!, ds.y!);
          ctx.lineTo(stars[hotRoom]!.x!, stars[hotRoom]!.y!);
          ctx.lineWidth = 1.6 / k;
          ctx.globalAlpha = 0.9 * intro;
          ctx.stroke();
        }
      }

      // Glow: pre-rendered radial sprites, additive.
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const s = stars[i]!;
        const v = vis[i]!;
        if (v < 0.02 || s.x! < x0 || s.x! > x1 || s.y! < y0 || s.y! > y1) continue;
        const grow = i === hovered ? 1 + 0.45 * hoverT : 1;
        const gr = s.r * rs * grow * (s.lb ? 4.6 : 3.2);
        ctx.globalAlpha = v * dimOf(i) * intro * (s.lb ? 0.95 : 0.6);
        ctx.drawImage(sprites[s.color]!, s.x! - gr, s.y! - gr, gr * 2, gr * 2);
      }
      ctx.globalCompositeOperation = 'source-over';

      // Points.
      const pulse = p.reduced ? 0 : (now % 1600) / 1600;
      for (let i = 0; i < n; i++) {
        const s = stars[i]!;
        const v = vis[i]!;
        if (v < 0.02 || s.x! < x0 || s.x! > x1 || s.y! < y0 || s.y! > y1) continue;
        const dim = dimOf(i);
        const r = s.r * rs * (i === hovered ? 1 + 0.45 * hoverT : 1);
        ctx.globalAlpha = v * dim * intro;
        ctx.fillStyle = colors[s.color]!;
        ctx.beginPath();
        ctx.arc(s.x!, s.y!, r, 0, Math.PI * 2);
        ctx.fill();
        if (r * k > 3.5) {
          ctx.fillStyle = 'rgba(255,255,255,0.8)';
          ctx.beginPath();
          ctx.arc(s.x!, s.y!, r * 0.38, 0, Math.PI * 2);
          ctx.fill();
        }
        const ring = (rad: number, col: string, lw: number, alpha = 1) => {
          ctx.globalAlpha = v * alpha * intro;
          ctx.strokeStyle = col;
          ctx.lineWidth = lw / k;
          ctx.beginPath();
          ctx.arc(s.x!, s.y!, rad, 0, Math.PI * 2);
          ctx.stroke();
        };
        if (s.lb) ring(r + 2.2 / k + 1, colors[s.color]!, 1, 0.55 * dim);
        if (p.delivered.has(s.path)) ring(r + 3.5 / k + 1.5, CTA, 1.6);
        if (p.edited.has(s.path)) {
          ring(r + 2 / k, AMBER, 1.4);
          if (pulse) ring(r + (2 + 14 * pulse) / k, AMBER, 1.4, 1 - pulse);
        }
        if (i === sel) ring(r + 3 / k, TEXT, 1.8);
        else if (p.matches?.has(s.path)) ring(r + 2.5 / k, TEXT, 1.2, 0.8);
      }

      // Screen-space overlay: doors and labels.
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.font = FONT;
      ctx.textBaseline = 'middle';
      const taken: [number, number, number, number][] = [];
      const free = (a: number, b: number, c: number, d: number) => !taken.some(([e, f, gg, hh]) => a < gg && c > e && b < hh && d > f);
      // Doors: label on the outward side (left half → left, right half → right, top/bottom → above/below), nudged
      // outward along the ring's normal until it no longer overlaps another door label.
      const scx = cx * k + cam.x;
      const scy = cy * k + cam.y;
      let hint: { x: number; y: number; text: string; hue: string } | undefined;
      p.doors.forEach((d, di) => {
        const ds = doorStars[di];
        if (!ds || ds.module !== d.module) return;
        const sx = ds.x! * k + cam.x;
        const sy = ds.y! * k + cam.y;
        const hue = doorHues[di]!;
        const over = di === hoverDoor;
        const linkedToSel = sel >= 0 && ds.set.has(sel);
        const faded = (door && !over) || (!door && sel >= 0 && !linkedToSel);
        ctx.globalAlpha = intro * (faded ? 0.35 : 1);
        ctx.globalCompositeOperation = 'lighter';
        const gr = over ? 30 : 22;
        ctx.drawImage(doorSprite(hue), sx - gr, sy - gr, gr * 2, gr * 2);
        ctx.globalCompositeOperation = 'source-over';
        if (!ds.links.length) {
          // No linked room to draw to: keep a short tail pointing back at the building.
          const tx = scx - sx;
          const ty = scy - sy;
          const tl = Math.hypot(tx, ty) || 1;
          ctx.strokeStyle = rgba(hue, 0.35);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(sx + (tx / tl) * 10, sy + (ty / tl) * 10);
          ctx.lineTo(sx + (tx / tl) * 46, sy + (ty / tl) * 46);
          ctx.stroke();
        }
        ctx.fillStyle = hue;
        ctx.beginPath();
        ctx.arc(sx, sy, over ? 7.5 : 6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rgba(hue, 0.6);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx, sy, over ? 12 : 10, 0, Math.PI * 2);
        ctx.stroke();
        const text = d.edits
          ? t('plan.doorLabelEdits', { module: moduleLabel(d.module, t), count: d.out + d.in, edits: d.edits })
          : t('plan.doorLabel', { module: moduleLabel(d.module, t), count: d.out + d.in });
        const tw = ctx.measureText(text).width;
        const ux = ds.x! - cx;
        const uy = ds.y! - cy;
        const ul = Math.hypot(ux, uy) || 1;
        const side = Math.abs(ux / ul) >= 0.38;
        const lx = side ? (ux > 0 ? sx + 16 : sx - 16 - tw) : sx - tw / 2;
        const ly0 = side ? sy : sy + (uy < 0 ? -20 : 20);
        const dir = uy < 0 ? -1 : 1;
        let ly = ly0;
        for (const o of LABEL_STEPS) {
          const y = ly0 + o * 17 * dir;
          if (free(lx - 4, y - 9, lx + tw + 4, y + 9)) {
            ly = y;
            break;
          }
        }
        ctx.globalAlpha = intro * (faded ? 0.45 : 1);
        if (Math.abs(ly - ly0) > 1) {
          // Nudged: a thin leader keeps the label tied to its door.
          ctx.strokeStyle = rgba(hue, 0.5);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.lineTo(side ? (ux > 0 ? lx - 3 : lx + tw + 3) : sx, ly);
          ctx.stroke();
        }
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(4,5,10,0.85)';
        ctx.strokeText(text, lx, ly);
        ctx.fillStyle = over ? TEXT : hue;
        ctx.fillText(text, lx, ly);
        taken.push([lx - 4, ly - 9, lx + tw + 4, ly + 9]);
        if (over) {
          const nLinked = ds.links.length;
          hint = {
            x: lx,
            y: ly + 16,
            hue,
            text: nLinked ? t('plan.clickToEnterLinked', { n: nLinked }) : t('plan.clickToEnter'),
          };
        }
      });
      if (hint) {
        ctx.globalAlpha = intro;
        const hw = ctx.measureText(hint.text).width;
        ctx.fillStyle = 'rgba(4,5,10,0.82)';
        ctx.fillRect(hint.x - 5, hint.y - 9, hw + 10, 18);
        ctx.fillStyle = rgba(hint.hue, 0.95);
        ctx.fillText(hint.text, hint.x, hint.y);
        taken.push([hint.x - 5, hint.y - 9, hint.x + hw + 5, hint.y + 9]);
      }

      const order: number[] = [];
      const seen = new Set<number>();
      const push = (i: number) => {
        if (i >= 0 && i < n && !seen.has(i)) {
          seen.add(i);
          order.push(i);
        }
      };
      push(sel);
      push(hovered);
      if (door) for (const l of door.links) if (order.length < 42) push(l.i);
      // i18n-ignore scanner false positive: comparison, no text
      if (sel >= 0) for (const path of [...p.neighbors.out, ...p.neighbors.inn]) if (order.length < 40) push(g.index.get(path) ?? -1);
      if (p.matches) for (const path of p.matches) if (order.length < 60) push(g.index.get(path) ?? -1);
      for (const path of p.edited) push(g.index.get(path) ?? -1);
      const forcedCount = order.length;
      if (sel < 0 && !p.matches && !door) for (let i = 0; i < Math.min(KEY_LABELS, n); i++) push(i);
      const zr = ratio();
      if (zr > 1.6 && sel < 0 && !door) for (let i = 0; i < n && order.length < MAX_LABELS; i++) {
          const st = stars[i]!;
          if (vis[i]! > 0.6 && st.r * rs * k > 3 && st.x! > x0 && st.x! < x1 && st.y! > y0 && st.y! < y1) push(i);
        }
      for (let o = 0; o < order.length; o++) {
        const i = order[o]!;
        const s = stars[i]!;
        if (vis[i]! < 0.3 && o >= forcedCount) continue;
        const sx = s.x! * k + cam.x;
        const sy = s.y! * k + cam.y;
        if (sx < -50 || sx > w + 50 || sy < -20 || sy > h + 20) continue;
        let tw = labelW.get(i);
        if (tw === undefined) {
          tw = ctx.measureText(s.name).width;
          labelW.set(i, tw);
        }
        const lx = sx + s.r * rs * k * (i === hovered ? 1.45 : 1) + 5;
        const box: [number, number, number, number] = [lx - 2, sy - 8, lx + tw + 2, sy + 8];
        const must = i === sel || i === hovered;
        if (door && !door.set.has(i) && !must) continue;
        if (!must && !free(...box)) continue;
        taken.push(box);
        const strong = must || p.matches?.has(s.path);
        ctx.globalAlpha = intro * (strong ? 1 : Math.min(vis[i]!, 0.85) * dimOf(i));
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(4,5,10,0.8)';
        ctx.strokeText(s.name, lx, sy);
        ctx.fillStyle = strong ? TEXT : rgba(colors[s.color]!, 0.95);
        ctx.fillText(s.name, lx, sy);
      }
      ctx.globalAlpha = 1;
      const dt = performance.now() - t0;
      frameMs.push(dt);
      frames++;
      if (frameMs.length > 120) frameMs.shift();
      if (!firstPaint) {
        firstPaint = performance.now() - mountedAt;
        if (import.meta.env.DEV) {
          (window as unknown as { __nexoConstellation?: unknown }).__nexoConstellation = stats;
        }
      }
    };
    const stats = {
      get rooms() {
        return n;
      },
      get core() {
        return nCore;
      },
      get communities() {
        return g.communities;
      },
      get buildMs() {
        return Math.round(g.buildMs * 10) / 10;
      },
      get firstPaintMs() {
        return Math.round(firstPaint * 10) / 10;
      },
      get drawMsAvg() {
        return frameMs.length ? Math.round((frameMs.reduce((a, b) => a + b, 0) / frameMs.length) * 100) / 100 : 0;
      },
      get drawMsMax() {
        return Math.round(Math.max(0, ...frameMs) * 100) / 100;
      },
      get frames() {
        return frames;
      },
      get tickMsAvg() {
        return tickMs.length ? Math.round((tickMs.reduce((a, b) => a + b, 0) / tickMs.length) * 100) / 100 : 0;
      },
      get zoomRatio() {
        return Math.round(ratio() * 100) / 100;
      },
      zoomTo(r: number) {
        tween = undefined;
        userCam = true;
        const f = fitCam();
        cam.k = f.k * r;
        cam.x = w / 2 - cx * cam.k;
        cam.y = h / 2 - cy * cam.k;
        frameMs.length = 0;
        kick();
      },
      /** Redraws `frames` times back to back and returns the average draw time (ms). */
      bench(frames = 60) {
        const t = performance.now();
        for (let i = 0; i < frames; i++) draw(performance.now());
        return Math.round(((performance.now() - t) / frames) * 100) / 100;
      },
    };

    const frame = (now: number) => {
      raf = 0;
      let busy = false;
      if (simActive && g.sim) {
        const tt = performance.now();
        g.sim.tick();
        tickMs.push(performance.now() - tt);
        if (tickMs.length > 120) tickMs.shift();
        if (g.sim.alpha() < g.sim.alphaMin() && dragging < 0) simActive = false;
        else busy = true;
        bounds();
      }
      fitK = fitCam().k;
      if (tween) {
        const t = Math.min((now - tween.t0) / tween.ms, 1);
        const e = ease(t);
        cam.k = tween.from.k + (tween.to.k - tween.from.k) * e;
        cam.x = tween.from.x + (tween.to.x - tween.from.x) * e;
        cam.y = tween.from.y + (tween.to.y - tween.from.y) * e;
        if (t < 1) busy = true;
        else tween = undefined;
      } else if (!userCam) {
        const f = fitCam();
        const d = Math.abs(f.k - cam.k) / f.k + (Math.abs(f.x - cam.x) + Math.abs(f.y - cam.y)) / 400;
        if (d > 0.002 && !propsRef.current.reduced) {
          cam.k += (f.k - cam.k) * 0.12;
          cam.x += (f.x - cam.x) * 0.12;
          cam.y += (f.y - cam.y) * 0.12;
          busy = true;
        } else Object.assign(cam, f);
      }
      if (hovered >= 0 && hoverT < 1) {
        hoverT = propsRef.current.reduced ? 1 : Math.min(1, hoverT + 0.18);
        busy = true;
      }
      if (now - mountedAt < INTRO_MS && !propsRef.current.reduced) busy = true;
      const p = propsRef.current;
      if (!p.reduced && p.edited.size && [...p.edited].some((x) => g.index.has(x))) busy = true;
      place();
      draw(now);
      if (busy) raf = requestAnimationFrame(frame);
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    kickRef.current = kick;

    const focusOn = (path: string, minRatio = 0) => {
      const i = g.index.get(path);
      if (i === undefined || !w) return;
      const s = stars[i]!;
      const need = s.tier ? TIERS[s.tier - 1]![1] * (1 + FADE) : 0;
      const k = Math.min(Math.max(cam.k, fitK * Math.max(need, minRatio)), MAX_K);
      const sx = s.x! * cam.k + cam.x;
      const sy = s.y! * cam.k + cam.y;
      const right = propsRef.current.selected ? 340 : 0;
      const inView = sx > 340 && sx < w - right - 40 && sy > 40 && sy < h - 40 && k === cam.k;
      if (inView) return kick();
      const to = { k, x: (w - right + (w > 900 ? 330 : 0)) / 2 - s.x! * k, y: h / 2 - s.y! * k };
      userCam = true;
      if (propsRef.current.reduced) {
        Object.assign(cam, to);
        tween = undefined;
      } else tween = { from: { ...cam }, to, t0: performance.now(), ms: 480 };
      kick();
    };
    focusRef.current = focusOn;

    // Initial layout of satellites and camera.
    bounds();
    place();

    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      w = r.width;
      h = r.height;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      drawSky();
      if (!userCam) Object.assign(cam, fitCam());
      fitK = fitCam().k;
      kick();
    });
    ro.observe(wrap);

    // Pointer interaction: hover, click, node drag (re-heats the simulation), pan and wheel zoom at the cursor.
    const toWorld = (ex: number, ey: number) => {
      const r = canvas.getBoundingClientRect();
      const sx = ex - r.left;
      const sy = ey - r.top;
      return { sx, sy, x: (sx - cam.x) / cam.k, y: (sy - cam.y) / cam.k };
    };
    const hit = (ex: number, ey: number): { star: number; door: number } => {
      const { sx, sy, x, y } = toWorld(ex, ey);
      for (let d = 0; d < doorStars.length; d++) {
        const ds = doorStars[d]!;
        if (Math.hypot(ds.x! * cam.k + cam.x - sx, ds.y! * cam.k + cam.y - sy) < 14) return { star: -1, door: d };
      }
      let best = -1;
      let bd = Infinity;
      const slack = 5 / cam.k;
      for (let i = 0; i < n; i++) {
        if (vis[i]! < 0.3) continue;
        const s = stars[i]!;
        const sr = s.r * rs;
        const d = Math.hypot(s.x! - x, s.y! - y);
        if (d < sr + slack && d - sr < bd) {
          bd = d - sr;
          best = i;
        }
      }
      return { star: best, door: -1 };
    };
    let down: { x: number; y: number; star: number; door: number; cam: Cam; moved: boolean } | undefined;
    const setCursor = () => {
      canvas.style.cursor = down && down.moved ? 'grabbing' : hovered >= 0 || hoverDoor >= 0 ? 'pointer' : 'default';
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      canvas.setPointerCapture(e.pointerId);
      const h0 = hit(e.clientX, e.clientY);
      down = { x: e.clientX, y: e.clientY, ...h0, cam: { ...cam }, moved: false };
      tween = undefined;
    };
    const onMove = (e: PointerEvent) => {
      if (down) {
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        if (!down.moved && Math.hypot(dx, dy) < 4) return;
        down.moved = true;
        if (down.star >= 0 && down.star < nCore) {
          const s = stars[down.star]!;
          const { x, y } = toWorld(e.clientX, e.clientY);
          if (dragging < 0 && g.sim && !propsRef.current.reduced) {
            g.sim.alphaTarget(0.28);
            if (g.sim.alpha() < 0.28) g.sim.alpha(0.28);
            simActive = true;
          }
          dragging = down.star;
          s.fx = x;
          s.fy = y;
          if (propsRef.current.reduced) {
            s.x = x;
            s.y = y;
          }
        } else if (down.star < 0 && down.door < 0) {
          userCam = true;
          cam.x = down.cam.x + dx;
          cam.y = down.cam.y + dy;
        }
        setCursor();
        kick();
        return;
      }
      const h1 = hit(e.clientX, e.clientY);
      if (h1.star !== hovered || h1.door !== hoverDoor) {
        hovered = h1.star;
        hoverDoor = h1.door;
        hoverT = 0;
        setCursor();
        kick();
      }
    };
    const onUp = (e: PointerEvent) => {
      const d = down;
      down = undefined;
      if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
      if (dragging >= 0) {
        const s = stars[dragging]!;
        s.fx = null;
        s.fy = null;
        dragging = -1;
        g.sim?.alphaTarget(0);
        bounds();
        kick();
      }
      setCursor();
      if (!d || d.moved) return;
      const p = propsRef.current;
      if (d.door >= 0) p.onDoor(doorStars[d.door]!.module);
      else if (d.star >= 0) {
        const path = stars[d.star]!.path;
        p.onSelect(path === p.selected ? undefined : path);
      } else p.onSelect(undefined);
    };
    const onLeave = () => {
      if (down) return;
      if (hovered >= 0 || hoverDoor >= 0) {
        hovered = -1;
        hoverDoor = -1;
        setCursor();
        kick();
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { sx, sy } = toWorld(e.clientX, e.clientY);
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      const f = Math.exp(-dy * (e.ctrlKey ? 0.01 : 0.0016));
      const k = Math.min(Math.max(cam.k * f, Math.max(MIN_K, fitK * 0.4)), MAX_K);
      cam.x = sx - ((sx - cam.x) * k) / cam.k;
      cam.y = sy - ((sy - cam.y) * k) / cam.k;
      cam.k = k;
      tween = undefined;
      userCam = true;
      kick();
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      g.sim?.stop();
      // Keep core positions so a reload of the same building does not re-scatter it.
      const carry = new Map<string, { x: number; y: number }>();
      for (let i = 0; i < nCore; i++) carry.set(stars[i]!.path, { x: stars[i]!.x!, y: stars[i]!.y! });
      carryRef.current = carry;
      kickRef.current = () => {};
      focusRef.current = () => {};
    };
    // graphKey captures the rooms/corridors identity; other props are read through propsRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graphKey, reduced]);

  // Overlay changes only need a redraw.
  const { selected, neighbors, matches, edited, delivered, doors } = props;
  useEffect(() => kickRef.current(), [selected, neighbors, matches, edited, delivered, doors, locale]);

  // Search centres the camera on the best hit; a selection made elsewhere (side panel) comes into view.
  useEffect(() => {
    if (!matches?.size) return;
    let first: string | undefined;
    for (const r of propsRef.current.rooms) if (matches.has(r.path)) {
      first = r.path;
      break;
    }
    if (first) focusRef.current(first);
  }, [matches]);
  useEffect(() => {
    if (selected) focusRef.current(selected);
  }, [selected]);

  return (
    <div ref={wrapRef} className="absolute inset-0" style={{ background: SKY_OUT, touchAction: 'none' }}>
      <canvas ref={canvasRef} aria-label={t('plan.constellationLabel')} role="img" />
    </div>
  );
}
