import type { Building } from '@hub/shared';
import { buildingSize } from '../../state/lumiExplore';

/** Step 4 counters run this long on requestAnimationFrame, then stop. */
export const COUNT_MS = 900;
/** Step 3: one AI pill every ORBIT_GAP_MS, after a short first pause (mockup timing). */
export const ORBIT_GAP_MS = 700;
/** The progress spark takes about this long to reach its step; scenes 3 and 4 start when it arrives. */
export const SCENE_LEAD_MS = 600;
const ORBIT_START_MS = SCENE_LEAD_MS;
/** Step 4 mini city: at most this many buildings, each rising this long after the previous one. */
export const CITY_MAX = 10;
const CITY_STAGGER_MS = 180;

/** Value of a counter `elapsed` ms after it started: ease-out, exactly `target` from COUNT_MS on. */
export function countAt(target: number, elapsed: number, ms = COUNT_MS): number {
  const p = Math.min(1, Math.max(0, elapsed / ms));
  return Math.round(target * (1 - (1 - p) ** 3));
}

/** When each of `n` staggered items appears; all at once with reduced motion. */
export function revealDelays(n: number, reduced = false): number[] {
  return Array.from({ length: n }, (_, i) => (reduced ? 0 : ORBIT_START_MS + i * ORBIT_GAP_MS));
}

/** The CITY_MAX biggest buildings, kept in repo order: height as a share (0..1] of the biggest, and rise delay. */
export function cityBars(buildings: Building[]): { module: string; h: number; delay: number }[] {
  const keep = new Set([...buildings].sort((a, b) => buildingSize(b) - buildingSize(a)).slice(0, CITY_MAX));
  const shown = buildings.filter((b) => keep.has(b));
  const max = Math.max(0, ...shown.map(buildingSize));
  return shown.map((b, i) => ({ module: b.module, h: max > 0 ? buildingSize(b) / max : 1, delay: i * CITY_STAGGER_MS }));
}

/** The user asked for less motion: no auto-advance, no staggered reveals, counters land at once. */
export function reducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** How long a scene waits for the spark before it starts: nothing with reduced motion. */
export const sceneLead = (reduced: boolean): number => (reduced ? 0 : SCENE_LEAD_MS);
