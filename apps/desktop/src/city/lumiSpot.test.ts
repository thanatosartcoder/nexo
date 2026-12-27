import { describe, expect, it } from 'vitest';
import { lumiSpot, POND_OUTER, ROAD_CLEARANCE } from './lumiSpot';

const b = (x: number, z: number, w = 1, d = 1) => ({ position: { x, y: z }, footprint: { w, d } });
const road = (...pts: [number, number][]) => ({ path: pts.map(([x, y]) => ({ x, y })) });

type Road = ReturnType<typeof road>;
function minRoadDist(p: { x: number; z: number }, roads: Road[]): number {
  let m = Infinity;
  for (const r of roads) {
    for (let i = 1; i < r.path.length; i++) {
      const a = r.path[i - 1]!;
      const c = r.path[i]!;
      m = Math.min(m, segDist(p.x, p.z, a.x, a.y, c.x, c.y));
    }
  }
  return m;
}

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

  it('keeps the stone ring off roads: clearance is the pond edge plus the widest half-road', () => {
    expect(POND_OUTER).toBeCloseTo(1.4, 9);
    expect(ROAD_CLEARANCE).toBeCloseTo(1.775, 9);
  });

  it('stays clear of every footprint (pond plus stones) and every road', () => {
    const buildings = [b(0, 0, 2, 2), b(3.4, 0, 1.5, 1.5), b(0, 3.4, 1.2, 1.8), b(3.4, 3.4)];
    const roads = [road([-6, 1.7], [9, 1.7]), road([1.7, -6], [1.7, 9]), road([-6, -1.7], [9, -1.7])];
    const spot = lumiSpot(buildings, roads);
    for (const x of buildings) {
      const outX = Math.abs(spot.x - x.position.x) >= x.footprint.w / 2 + POND_OUTER;
      const outZ = Math.abs(spot.z - x.position.y) >= x.footprint.d / 2 + POND_OUTER;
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
    // Bounds [-0.5, 0.5]; grid starts 6 cells (1.7) out: ..., -2.2, -0.5, 1.2, 2.9, ...
    // (-2.2, -0.5) and (-0.5, -2.2) tie on distance; the smaller x wins.
    const spot = lumiSpot([b(0, 0)], []);
    expect(spot.x).toBeCloseTo(-2.2, 6);
    expect(spot.z).toBeCloseTo(-0.5, 6);
  });

  it('skips candidates within the road clearance', () => {
    // A road on x = -2.2 rules out columns -3.9, -2.2 and -0.5 (1.7 < 1.775); next closest is (1.2, -2.2).
    const roads = [road([-2.2, -12], [-2.2, 12])];
    const spot = lumiSpot([b(0, 0)], roads);
    expect(spot.x).toBeCloseTo(1.2, 6);
    expect(spot.z).toBeCloseTo(-2.2, 6);
    expect(minRoadDist(spot, roads)).toBeGreaterThanOrEqual(ROAD_CLEARANCE);
  });

  it('keeps the clearance from roads that cross near the city centre', () => {
    const buildings = [b(-2, -2, 2, 2), b(2, -2, 1.5, 1.5), b(-2, 2), b(2, 2, 1.2, 1.8)];
    const roads = [road([-14, 0.3], [14, 0.3]), road([0.2, -14], [0.2, 14]), road([-2, -2], [-2, 2], [2, 2])];
    const spot = lumiSpot(buildings, roads);
    expect(minRoadDist(spot, roads)).toBeGreaterThanOrEqual(ROAD_CLEARANCE);
  });

  it('falls back to the bounds edge plus 3, stepped out on x past a road that sits where it would land', () => {
    // A road grid every 0.85 covers the whole ring (6 cells out reaches ±10.7) and the plain fallback (3.5, 0).
    const roads: Road[] = [];
    for (let k = 0; k <= 28; k++) {
      const v = -12 + k * 0.85;
      roads.push(road([v, -12], [v, 12]));
      roads.push(road([-12, v], [12, v]));
    }
    roads.push(road([3.5, -3], [3.5, 3])); // right on the plain fallback
    const spot = lumiSpot([b(0, 0)], roads);
    expect(spot.z).toBe(0);
    expect(spot.x).toBeGreaterThan(3.5);
    expect((spot.x - 3.5) % 2).toBeCloseTo(0, 9); // plain fallback + n bounded steps of 2
    expect(minRoadDist(spot, roads)).toBeGreaterThanOrEqual(ROAD_CLEARANCE);
  });

  it('is deterministic and independent of input order', () => {
    const buildings = [b(0, 0, 2, 2), b(5, 1), b(-3, 4, 1.4, 1)];
    const roads = [road([0, 0], [5, 0], [5, 1]), road([-3, 4], [0, 4], [0, 0])];
    const a = lumiSpot(buildings, roads);
    expect(lumiSpot(buildings, roads)).toEqual(a);
    expect(lumiSpot([...buildings].reverse(), [...roads].reverse())).toEqual(a);
  });
});
