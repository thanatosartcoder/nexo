import type { Building, CityRoad } from '@hub/shared';

/** Water radius. */
export const POND_RADIUS = 1.2;
/** Water plus the stone ring: the margin a candidate keeps from every footprint. */
export const POND_OUTER = POND_RADIUS + 0.2;
/** Minimum distance from a candidate to a road's centre line: pond edge plus the widest road's half-width (0.75 / 2). */
export const ROAD_CLEARANCE = POND_OUTER + 0.375;
/** City grid cell (matches the ground `Grid` cell size). */
const CELL = 1.7;
const RINGS = 6;
/** Fallback steps outward on x when the plain fallback sits on a road (bounded). */
const FALLBACK_STEP = 2;
const FALLBACK_TRIES = 64;

type SpotBuilding = Pick<Building, 'position' | 'footprint'>;
type SpotRoad = Pick<CityRoad, 'path'>;

function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const len = dx * dx + dz * dz;
  const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / len));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

/**
 * Where Lumi's pond goes: the free grid point closest to the city centre, on a
 * ring up to six cells outside the city's bounding box, clear of footprints
 * (by the pond radius) and roads. Pure and deterministic.
 */
export function lumiSpot(buildings: SpotBuilding[], roads: SpotRoad[]): { x: number; z: number } {
  if (!buildings.length) return { x: 0, z: 0 };
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const b of buildings) {
    minX = Math.min(minX, b.position.x - b.footprint.w / 2);
    maxX = Math.max(maxX, b.position.x + b.footprint.w / 2);
    minZ = Math.min(minZ, b.position.y - b.footprint.d / 2);
    maxZ = Math.max(maxZ, b.position.y + b.footprint.d / 2);
  }
  const cx = (minX + maxX) / 2;
  const cz = (minZ + maxZ) / 2;
  const x0 = minX - RINGS * CELL;
  const z0 = minZ - RINGS * CELL;
  const nx = Math.ceil((maxX + RINGS * CELL - x0) / CELL + 1e-9);
  const nz = Math.ceil((maxZ + RINGS * CELL - z0) / CELL + 1e-9);

  const blocked = (x: number, z: number) => {
    for (const b of buildings) {
      if (Math.abs(x - b.position.x) < b.footprint.w / 2 + POND_OUTER && Math.abs(z - b.position.y) < b.footprint.d / 2 + POND_OUTER) return true;
    }
    for (const r of roads) {
      for (let i = 1; i < r.path.length; i++) {
        const a = r.path[i - 1]!;
        const c = r.path[i]!;
        if (segmentDistance(x, z, a.x, a.y, c.x, c.y) < ROAD_CLEARANCE) return true;
      }
    }
    return false;
  };

  let best: { x: number; z: number; d: number } | undefined;
  for (let i = 0; i <= nx; i++) {
    const x = x0 + i * CELL;
    for (let j = 0; j <= nz; j++) {
      const z = z0 + j * CELL;
      if (x >= minX && x <= maxX && z >= minZ && z <= maxZ) continue; // inside the city box, not on the ring
      const d = (x - cx) ** 2 + (z - cz) ** 2;
      if (best && (d > best.d + 1e-9 || (Math.abs(d - best.d) <= 1e-9 && (x > best.x || (x === best.x && z >= best.z))))) continue;
      if (blocked(x, z)) continue;
      best = { x, z, d };
    }
  }
  if (best) return { x: best.x, z: best.z };
  let x = maxX + 3;
  for (let i = 0; i < FALLBACK_TRIES && blocked(x, cz); i++) x += FALLBACK_STEP;
  return { x, z: cz };
}
