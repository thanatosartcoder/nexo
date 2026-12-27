import { describe, expect, it } from 'vitest';
import { lumiSpot, POND_RADIUS, ROAD_CLEARANCE } from './lumiSpot';

const b = (x: number, z: number, w = 1, d = 1) => ({ position: { x, y: z }, footprint: { w, d } });
const road = (...pts: [number, number][]) => ({ path: pts.map(([x, y]) => ({ x, y })) });

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

describe('lumiSpot', () => {
  it('sits at the origin when there are no buildings', () => {
    expect(lumiSpot([], [])).toEqual({ x: 0, z: 0 });
  });

  it('stays clear of every footprint (pond radius) and every road', () => {
    const buildings = [b(0, 0, 2, 2), b(3.4, 0, 1.5, 1.5), b(0, 3.4, 1.2, 1.8), b(3.4, 3.4)];
    const roads = [road([-6, 1.7], [9, 1.7]), road([1.7, -6], [1.7, 9]), road([-6, -1.7], [9, -1.7])];
    const spot = lumiSpot(buildings, roads);
    for (const x of buildings) {
      const outX = Math.abs(spot.x - x.position.x) >= x.footprint.w / 2 + POND_RADIUS;
      const outZ = Math.abs(spot.z - x.position.y) >= x.footprint.d / 2 + POND_RADIUS;
      expect(outX || outZ).toBe(true);
    }
    for (const r of roads) {
      for (let i = 1; i < r.path.length; i++) {
        const a = r.path[i - 1]!;
        const c = r.path[i]!;
        expect(segDist(spot.x, spot.z, a.x, a.y, c.x, c.y)).toBeGreaterThanOrEqual(ROAD_CLEARANCE);
      }
    }
  });

  it('picks the valid grid candidate closest to the city centre, ties by (x, z)', () => {
    // Bounds [-0.5, 0.5]; grid starts 4 cells (1.7) out: ..., -2.2, -0.5, 1.2, 2.9, ...
    // (-2.2, -0.5) and (-0.5, -2.2) tie on distance; the smaller x wins.
    const spot = lumiSpot([b(0, 0)], []);
    expect(spot.x).toBeCloseTo(-2.2, 6);
    expect(spot.z).toBeCloseTo(-0.5, 6);
  });

  it('skips a candidate that sits on a road', () => {
    const spot = lumiSpot([b(0, 0)], [road([-2.2, -8], [-2.2, 8])]);
    expect(spot.x).toBeCloseTo(-0.5, 6);
    expect(spot.z).toBeCloseTo(-2.2, 6);
  });

  it('falls back to the bounds edge plus 3 when nothing is free', () => {
    // A road grid every 0.85 covers the whole ring.
    const roads = [] as ReturnType<typeof road>[];
    for (let v = -12; v <= 12; v += 0.85) {
      roads.push(road([v, -12], [v, 12]));
      roads.push(road([-12, v], [12, v]));
    }
    expect(lumiSpot([b(0, 0)], roads)).toEqual({ x: 3.5, z: 0 });
  });

  it('is deterministic and independent of input order', () => {
    const buildings = [b(0, 0, 2, 2), b(5, 1), b(-3, 4, 1.4, 1)];
    const roads = [road([0, 0], [5, 0], [5, 1]), road([-3, 4], [0, 4], [0, 0])];
    const a = lumiSpot(buildings, roads);
    expect(lumiSpot(buildings, roads)).toEqual(a);
    expect(lumiSpot([...buildings].reverse(), [...roads].reverse())).toEqual(a);
  });
});
