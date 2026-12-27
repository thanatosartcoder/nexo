import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import type { Group } from 'three';
import type { Building, CityRoad, RankId } from '@hub/shared';
import { color } from '@hub/ui';
import { useBuildingTones } from './buildingTones';
import { buildingHeight, hash, prefersReducedMotion } from './constants';

/** Where the extras go: a plaza just outside the west edge of the city, a tower at the east corner. */
export function cityBounds(buildings: Building[]) {
  if (!buildings.length) return { minX: -3, maxX: 3, minZ: -3, maxZ: 3, cx: 0, cz: 0 };
  const xs = buildings.map((b) => b.position.x);
  const zs = buildings.map((b) => b.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minZ = Math.min(...zs);
  const maxZ = Math.max(...zs);
  return { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2 };
}

/** Statue of the first flow (first_floor): plinth + abstract figure in gold. */
function Statue() {
  const tn = useBuildingTones();
  return (
    <group>
      <mesh position={[0, 0.15, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.6, 0.3, 0.6]} />
        <meshStandardMaterial color={tn.left} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.55, 0]} castShadow>
        <cylinderGeometry args={[0.1, 0.16, 0.5, 12]} />
        <meshStandardMaterial color={color.gold} metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh position={[0, 0.9, 0]} castShadow>
        <sphereGeometry args={[0.12, 16, 12]} />
        <meshStandardMaterial color={color.gold} metalness={0.6} roughness={0.35} />
      </mesh>
      {/* One raised arm holding a "1". */}
      <mesh position={[0.14, 0.88, 0]} rotation-z={-0.5} castShadow>
        <boxGeometry args={[0.05, 0.32, 0.05]} />
        <meshStandardMaterial color={color.gold} metalness={0.6} roughness={0.35} />
      </mesh>
    </group>
  );
}

function Fountain() {
  const tn = useBuildingTones();
  const water = useRef<Group>(null);
  const still = prefersReducedMotion();
  useFrame(({ clock }) => {
    if (water.current && !still) water.current.scale.y = 1 + Math.sin(clock.elapsedTime * 3) * 0.15;
  });
  return (
    <group>
      <mesh position={[0, 0.08, 0]} receiveShadow castShadow>
        <cylinderGeometry args={[0.55, 0.6, 0.16, 24]} />
        <meshStandardMaterial color={tn.building} roughness={0.9} />
      </mesh>
      <mesh position={[0, 0.165, 0]} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[0.48, 24]} />
        <meshStandardMaterial color="#7FB6C9" roughness={0.2} metalness={0.1} />
      </mesh>
      <group ref={water} position={[0, 0.17, 0]}>
        <mesh position={[0, 0.18, 0]}>
          <cylinderGeometry args={[0.03, 0.07, 0.36, 10]} />
          <meshStandardMaterial color="#BFE3EE" transparent opacity={0.8} />
        </mesh>
      </group>
    </group>
  );
}

/** Park (saver): a lawn with a ring of trees. */
function Park() {
  const tn = useBuildingTones();
  const trees = useMemo(() => Array.from({ length: 7 }, (_, i) => ({ a: (i / 7) * Math.PI * 2 + 0.3, r: 1.05 + hash(i + 40) * 0.25, s: 0.8 + hash(i + 7) * 0.5 })), []);
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.004, 0]} receiveShadow>
        <circleGeometry args={[1.45, 32]} />
        <meshStandardMaterial color="#6E8A5C" roughness={1} />
      </mesh>
      {trees.map((t, i) => (
        <group key={i} position={[Math.cos(t.a) * t.r, 0, Math.sin(t.a) * t.r]} scale={t.s}>
          <mesh position={[0, 0.12, 0]} castShadow>
            <cylinderGeometry args={[0.03, 0.04, 0.24]} />
            <meshStandardMaterial color={tn.right} />
          </mesh>
          <mesh position={[0, 0.4, 0]} castShadow>
            <sphereGeometry args={[0.2, 12, 10]} />
            <meshStandardMaterial color="#86A06F" roughness={1} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

/** Watchtower (fresh_eyes). */
function Watchtower() {
  const tn = useBuildingTones();
  const light = useRef<Group>(null);
  const still = prefersReducedMotion();
  useFrame((_, dt) => {
    if (light.current && !still) light.current.rotation.y += dt * 1.2;
  });
  return (
    <group>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.22, 1.1, sz * 0.22]} rotation={[sz * 0.06, 0, -sx * 0.06]} castShadow>
            <boxGeometry args={[0.06, 2.2, 0.06]} />
            <meshStandardMaterial color={tn.right} />
          </mesh>
        )),
      )}
      <mesh position={[0, 2.3, 0]} castShadow>
        <boxGeometry args={[0.75, 0.4, 0.75]} />
        <meshStandardMaterial color={tn.building} />
      </mesh>
      <mesh position={[0, 2.62, 0]} castShadow>
        <coneGeometry args={[0.6, 0.35, 4]} />
        <meshStandardMaterial color={color.claude} roughness={0.8} />
      </mesh>
      <group ref={light} position={[0, 2.3, 0]}>
        <mesh position={[0.42, 0, 0]}>
          <boxGeometry args={[0.1, 0.12, 0.12]} />
          <meshStandardMaterial color={tn.glow} emissive={tn.buildingLit} emissiveIntensity={1.6} toneMapped={false} />
        </mesh>
      </group>
    </group>
  );
}

/** Drone (perfect_relay) carrying handoffs between buildings. */
function Drone({ stops }: { stops: { x: number; z: number; h: number }[] }) {
  const ref = useRef<Group>(null);
  const still = prefersReducedMotion();
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g || stops.length < 2) return;
    const t = still ? 0 : clock.elapsedTime * 0.18;
    const i = Math.floor(t) % stops.length;
    const a = stops[i]!;
    const b = stops[(i + 1) % stops.length]!;
    const f = t - Math.floor(t);
    const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    g.position.set(a.x + (b.x - a.x) * e, Math.max(a.h, b.h) + 1.2 + Math.sin(f * Math.PI) * 0.6, a.z + (b.z - a.z) * e);
  });
  if (stops.length < 2) return null;
  return (
    <group ref={ref}>
      <mesh castShadow>
        <boxGeometry args={[0.28, 0.08, 0.28]} />
        <meshStandardMaterial color={color.text} />
      </mesh>
      {[-1, 1].flatMap((sx) =>
        [-1, 1].map((sz) => (
          <mesh key={`${sx}${sz}`} position={[sx * 0.2, 0.06, sz * 0.2]} rotation-x={-Math.PI / 2}>
            <circleGeometry args={[0.09, 12]} />
            <meshStandardMaterial color={color.textMuted} transparent opacity={0.6} side={2} />
          </mesh>
        )),
      )}
      {/* The handoff parcel */}
      <mesh position={[0, -0.16, 0]} castShadow>
        <boxGeometry args={[0.14, 0.14, 0.14]} />
        <meshStandardMaterial color={color.gold} />
      </mesh>
    </group>
  );
}

/** Metrópolis: a faint skyline around the city. */
function Skyline({ cx, cz }: { cx: number; cz: number }) {
  const tn = useBuildingTones();
  const towers = useMemo(
    () =>
      Array.from({ length: 22 }, (_, i) => {
        const a = (i / 22) * Math.PI * 2;
        const r = 17 + hash(i + 90) * 3;
        return { x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r, h: 2 + hash(i + 3) * 5, w: 0.8 + hash(i + 50) * 0.8 };
      }),
    [cx, cz],
  );
  return (
    <group>
      {towers.map((t, i) => (
        <mesh key={i} position={[t.x, t.h / 2, t.z]}>
          <boxGeometry args={[t.w, t.h, t.w]} />
          <meshStandardMaterial color={tn.trim} transparent opacity={0.55} />
        </mesh>
      ))}
    </group>
  );
}

export function Crown({ h }: { h: number }) {
  return (
    <group position={[0, h + 0.55, 0]}>
      <mesh castShadow>
        <cylinderGeometry args={[0.32, 0.28, 0.2, 10, 1, true]} />
        <meshStandardMaterial color={color.gold} metalness={0.7} roughness={0.3} side={2} />
      </mesh>
      {Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2;
        return (
          <mesh key={i} position={[Math.cos(a) * 0.3, 0.17, Math.sin(a) * 0.3]} castShadow>
            <coneGeometry args={[0.07, 0.16, 6]} />
            <meshStandardMaterial color={color.gold} metalness={0.7} roughness={0.3} />
          </mesh>
        );
      })}
    </group>
  );
}

/** Small low-poly clay cars cruising along import streets in Ciudad / Metrópolis ranks (PLAN §1.1, Ideas 20–22). */
function RoadCars({ roads }: { roads: CityRoad[] }) {
  const routes = useMemo(() => roads.filter((r) => r.path.length >= 2).slice(0, 6), [roads]);
  if (!routes.length) return null;
  return (
    <group>
      {routes.map((r, i) => (
        <StreetCar key={`${r.from}-${r.to}`} path={r.path} seed={i} />
      ))}
    </group>
  );
}

function StreetCar({ path, seed }: { path: { x: number; y: number }[]; seed: number }) {
  const tn = useBuildingTones();
  const ref = useRef<Group>(null);
  const still = prefersReducedMotion();
  const bodyColor = seed % 3 === 0 ? tn.building : seed % 3 === 1 ? color.gold : color.blueprint;
  const speed = 0.22 + (seed % 3) * 0.06;

  useFrame(({ clock }) => {
    if (!ref.current || path.length < 2) return;
    const t = still ? 0.5 : (clock.elapsedTime * speed + seed * 0.37) % 2;
    const u = t <= 1 ? t : 2 - t;
    const segs = path.length - 1;
    const scaled = u * segs;
    const idx = Math.min(segs - 1, Math.floor(scaled));
    const local = scaled - idx;
    const a = path[idx]!;
    const b = path[idx + 1]!;
    const x = a.x + (b.x - a.x) * local;
    const z = a.y + (b.y - a.y) * local;
    const dir = t <= 1 ? 1 : -1;
    const dx = (b.x - a.x) * dir;
    const dz = (b.y - a.y) * dir;
    ref.current.position.set(x, 0.06, z);
    if (Math.abs(dx) + Math.abs(dz) > 0.001) {
      ref.current.rotation.y = Math.atan2(dx, dz);
    }
  });

  return (
    <group ref={ref}>
      <mesh position={[0, 0.05, 0]} castShadow>
        <boxGeometry args={[0.14, 0.07, 0.28]} />
        <meshStandardMaterial color={bodyColor} roughness={0.85} />
      </mesh>
      <mesh position={[0, 0.1, -0.02]} castShadow>
        <boxGeometry args={[0.11, 0.06, 0.14]} />
        <meshStandardMaterial color={tn.left} roughness={0.9} />
      </mesh>
    </group>
  );
}

/** Cosmetics equipped in Logros (SPEC §11.5) and rank decorations (§11.2, Ideas 20–22). */
export function CityExtras({
  buildings,
  roads = [],
  equipped,
  rank,
  lowGpu,
}: {
  buildings: Building[];
  roads?: CityRoad[];
  equipped: Set<string>;
  rank?: RankId;
  lowGpu?: boolean;
}) {
  const tn = useBuildingTones();
  const b = cityBounds(buildings);
  const plaza = { x: b.minX - 4.2, z: b.cz };
  const stops = useMemo(
    () =>
      [...buildings]
        .sort((x, y) => x.position.x - y.position.x || x.position.y - y.position.y)
        .slice(0, 6)
        .map((x) => ({ x: x.position.x, z: x.position.y, h: buildingHeight(x) })),
    [buildings],
  );
  const showPlaza = equipped.has('statue') || equipped.has('park') || rank === 'ciudad' || rank === 'metropolis';
  return (
    <group>
      {showPlaza && (
        <group position={[plaza.x, 0, plaza.z]}>
          <mesh rotation-x={-Math.PI / 2} position={[0, 0.003, 0]} receiveShadow>
            <circleGeometry args={[1.9, 36]} />
            <meshStandardMaterial color={tn.road} roughness={1} />
          </mesh>
          {equipped.has('park') && <Park />}
          {(rank === 'ciudad' || rank === 'metropolis') && (
            <group position={equipped.has('statue') ? [0, 0, 0.85] : [0, 0, 0]}>
              <Fountain />
            </group>
          )}
          {equipped.has('statue') && (
            <group position={rank === 'ciudad' || rank === 'metropolis' ? [0, 0, -0.75] : [0, 0, 0]}>
              <Statue />
            </group>
          )}
        </group>
      )}
      {equipped.has('watchtower') && (
        <group position={[b.maxX + 4, 0, b.minZ - 2]}>
          <Watchtower />
        </group>
      )}
      {equipped.has('drone') && <Drone stops={stops} />}
      {!lowGpu && (rank === 'ciudad' || rank === 'metropolis') && <RoadCars roads={roads} />}
      {rank === 'metropolis' && <Skyline cx={b.cx} cz={b.cz} />}
    </group>
  );
}
