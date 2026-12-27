import { describe, expect, it } from 'vitest';
import type { Building } from '@hub/shared';
import { CITY_MAX, COUNT_MS, ORBIT_GAP_MS, cityBars, countAt, revealDelays } from './sceneTiming';

const b = (module: string, baseHeight: number): Building =>
  ({ module, baseHeight, footprint: { w: 1, d: 1 }, floorsEarned: 0, churn30d: 0, position: { x: 0, y: 0 }, activeAgents: [] }) as Building;

describe('countAt', () => {
  it('starts at 0 and lands exactly on the target at COUNT_MS', () => {
    expect(countAt(14, 0)).toBe(0);
    expect(countAt(14, COUNT_MS)).toBe(14);
    expect(countAt(14, COUNT_MS * 3)).toBe(14);
  });
  it('climbs monotonically, ahead of linear (ease-out)', () => {
    const xs = [0, 150, 300, 450, 600, 750, 900].map((ms) => countAt(72, ms));
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(countAt(72, COUNT_MS / 2)).toBeGreaterThan(36);
  });
  it('counts about 900 ms', () => expect(COUNT_MS).toBe(900));
});

describe('revealDelays', () => {
  it('staggers items ORBIT_GAP_MS apart after a first pause', () => {
    expect(revealDelays(3)).toEqual([600, 600 + ORBIT_GAP_MS, 600 + 2 * ORBIT_GAP_MS]);
    expect(ORBIT_GAP_MS).toBe(700);
  });
  it('shows everything at once with reduced motion', () => expect(revealDelays(3, true)).toEqual([0, 0, 0]));
});

describe('cityBars', () => {
  it('keeps the CITY_MAX biggest buildings, in repo order, with heights proportional to size', () => {
    const bs = Array.from({ length: 14 }, (_, i) => b(`m${i}`, i + 1));
    const bars = cityBars(bs);
    expect(bars).toHaveLength(CITY_MAX);
    expect(bars.map((x) => x.module)).toEqual(['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11', 'm12', 'm13']);
    expect(bars.at(-1)!.h).toBe(1);
    expect(bars[0]!.h).toBeCloseTo(5 / 14);
    // Each one rises a little after the previous.
    expect(bars.map((x) => x.delay)).toEqual(bars.map((_, i) => i * 180));
  });
  it('handles an empty or single-building city', () => {
    expect(cityBars([])).toEqual([]);
    expect(cityBars([b('solo', 0)])).toEqual([{ module: 'solo', h: 1, delay: 0 }]);
  });
});
