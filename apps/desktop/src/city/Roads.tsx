import { useMemo } from 'react';
import type { CityRoad } from '@hub/shared';
import { useBuildingTones } from './buildingTones';
import { color } from '@hub/ui';

export interface Segment {
  x: number;
  z: number;
  len: number;
  horizontal: boolean;
  weight: number;
  highlighted?: boolean;
}

/** Splits street polylines into axis-aligned segments, merging duplicates (shared corridors). */
export function roadSegments(roads: CityRoad[], impactModules?: Set<string>): Segment[] {
  const out = new Map<string, Segment>();
  for (const r of roads) {
    const hit = Boolean(impactModules && (impactModules.has(r.from) || impactModules.has(r.to)));
    for (let i = 1; i < r.path.length; i++) {
      const a = r.path[i - 1]!;
      const b = r.path[i]!;
      const horizontal = a.y === b.y;
      const len = Math.abs(horizontal ? b.x - a.x : b.y - a.y);
      if (len < 1e-6) continue;
      const seg: Segment = { x: (a.x + b.x) / 2, z: (a.y + b.y) / 2, len, horizontal, weight: r.weight, highlighted: hit };
      const k = `${seg.x.toFixed(2)},${seg.z.toFixed(2)},${horizontal}`;
      const prev = out.get(k);
      if (prev) {
        prev.weight += r.weight;
        if (hit) prev.highlighted = true;
      } else {
        out.set(k, seg);
      }
    }
  }
  return [...out.values()];
}

/** Streets = dependencies (SPEC §10.1): wider when more imports cross them; lit in Impact X-Ray (Fase 10.2). */
export function Roads({ roads, lamps, impactModules }: { roads: CityRoad[]; lamps: boolean; impactModules?: Set<string> }) {
  const tn = useBuildingTones();
  const segments = useMemo(() => roadSegments(roads, impactModules), [roads, impactModules]);
  const hasImpact = Boolean(impactModules && impactModules.size > 0);
  return (
    <group>
      {segments.map((s, i) => {
        const width = Math.min(0.75, 0.38 + Math.log2(1 + s.weight) * 0.08);
        const lit = hasImpact && s.highlighted;
        return (
          <group key={i}>
            <mesh
              rotation-x={-Math.PI / 2}
              position={[s.x, (lit ? 0.011 : 0.006) + (i % 5) * 0.0004, s.z]}
              receiveShadow
            >
              <planeGeometry args={s.horizontal ? [s.len + width, width] : [width, s.len + width]} />
              {lit ? (
                <meshStandardMaterial color="#69B3F2" emissive="#4A90D9" emissiveIntensity={0.55} roughness={0.65} />
              ) : (
                <meshStandardMaterial color={tn.road} roughness={1} />
              )}
            </mesh>
            {lamps && <Lamp x={s.x + (s.horizontal ? 0 : width / 2 + 0.12)} z={s.z + (s.horizontal ? width / 2 + 0.12 : 0)} />}
          </group>
        );
      })}
    </group>
  );
}

/** Street lamp (rank Pueblo). */
function Lamp({ x, z }: { x: number; z: number }) {
  const tn = useBuildingTones();
  return (
    <group position={[x, 0, z]}>
      <mesh position={[0, 0.3, 0]} castShadow>
        <cylinderGeometry args={[0.018, 0.024, 0.6]} />
        <meshStandardMaterial color={tn.trim} />
      </mesh>
      <mesh position={[0, 0.62, 0]}>
        <sphereGeometry args={[0.055, 10, 8]} />
        <meshStandardMaterial color={tn.buildingLit} emissive={tn.buildingLit} emissiveIntensity={1.4} toneMapped={false} />
      </mesh>
    </group>
  );
}
