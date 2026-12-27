import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Line } from '@react-three/drei';
import type { Group, Mesh, MeshStandardMaterial } from 'three';
import type { Building } from '@hub/shared';
import { useBuildingTones } from './buildingTones';
import { color } from '@hub/ui';
import { prefersReducedMotion } from './constants';

/** What happens on the building for the current workflow step (SPEC §10.4). */
export function StageProps({ building, w, d, h }: { building: Building; w: number; d: number; h: number }) {
  const role = building.currentStage?.role ?? building.activeAgents[0]?.role;
  if (!role) return null;
  switch (role) {
    case 'planner':
    case 'investigator':
      return <Blueprint w={w} d={d} />;
    case 'implementer':
      return (
        <>
          <Scaffold w={w} d={d} h={h} />
          <Crane w={w} d={d} h={h} />
        </>
      );
    case 'reviewer':
      return <Lens h={h} />;
    case 'tester':
      return <RoofBlink w={w} d={d} h={h} />;
    case 'docs':
      return <Flag w={w} d={d} h={h} />;
    default:
      return null;
  }
}

function Blueprint({ w, d }: { w: number; d: number }) {
  const x = w / 2 + 0.55;
  const z = d / 2 + 0.55;
  const pts: [number, number, number][] = [
    [-x, 0.06, -z],
    [x, 0.06, -z],
    [x, 0.06, z],
    [-x, 0.06, z],
    [-x, 0.06, -z],
  ];
  return (
    <group>
      <mesh rotation-x={-Math.PI / 2} position={[0, 0.05, 0]} receiveShadow>
        <planeGeometry args={[x * 2, z * 2]} />
        <meshStandardMaterial color={color.blueprint} transparent opacity={0.22} />
      </mesh>
      <Line points={pts} color={color.blueprint} lineWidth={1.5} dashed dashSize={0.18} gapSize={0.12} />
    </group>
  );
}

function Scaffold({ w, d, h }: { w: number; d: number; h: number }) {
  const z = d / 2 + 0.16;
  const top = Math.max(1, h * 0.82);
  const poles = useMemo(() => [-w / 2 + 0.05, -w / 6, w / 6, w / 2 - 0.05], [w]);
  const levels = useMemo(() => Array.from({ length: Math.floor(top / 0.9) }, (_, i) => 0.6 + i * 0.9), [top]);
  return (
    <group>
      {poles.map((x) => (
        <mesh key={x} position={[x, top / 2, z]} castShadow>
          <boxGeometry args={[0.035, top, 0.035]} />
          <meshStandardMaterial color={color.hardhat} roughness={0.6} />
        </mesh>
      ))}
      {levels.map((y) => (
        <mesh key={y} position={[0, y, z]} castShadow>
          <boxGeometry args={[w, 0.035, 0.2]} />
          <meshStandardMaterial color={color.hardhat} roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}

function Crane({ w, d, h }: { w: number; d: number; h: number }) {
  const tn = useBuildingTones();
  const hook = useRef<Group>(null);
  const reduced = useMemo(prefersReducedMotion, []);
  const mastH = 1.1;
  const jib = w * 0.9 + 0.6;
  useFrame(({ clock }) => {
    if (!hook.current || reduced) return;
    hook.current.position.y = -0.25 - (Math.sin(clock.elapsedTime * 1.2) * 0.5 + 0.5) * 0.65;
  });
  return (
    <group position={[-w * 0.3, h, d * 0.25]}>
      <mesh position={[0, mastH / 2, 0]} castShadow>
        <boxGeometry args={[0.07, mastH, 0.07]} />
        <meshStandardMaterial color={color.hardhat} />
      </mesh>
      <mesh position={[jib / 2 - 0.25, mastH, 0]} castShadow>
        <boxGeometry args={[jib, 0.06, 0.06]} />
        <meshStandardMaterial color={color.hardhat} />
      </mesh>
      <group position={[jib - 0.4, mastH, 0]}>
        <group ref={hook}>
          <mesh position={[0, 0.12, 0]}>
            <cylinderGeometry args={[0.006, 0.006, 0.5]} />
            <meshStandardMaterial color={tn.trim} />
          </mesh>
          <mesh castShadow>
            <torusGeometry args={[0.05, 0.015, 6, 12, Math.PI * 1.4]} />
            <meshStandardMaterial color={tn.trim} metalness={0.5} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

function Lens({ h }: { h: number }) {
  const tn = useBuildingTones();
  const ref = useRef<Group>(null);
  const reduced = useMemo(prefersReducedMotion, []);
  useFrame(({ clock }) => {
    if (!ref.current || reduced) return;
    ref.current.rotation.y = clock.elapsedTime * 0.8;
    ref.current.position.y = h + 0.9 + Math.sin(clock.elapsedTime * 1.6) * 0.08;
  });
  return (
    <group ref={ref} position={[0, h + 0.9, 0]}>
      <mesh>
        <torusGeometry args={[0.26, 0.04, 10, 28]} />
        <meshStandardMaterial color={tn.building} />
      </mesh>
      <mesh>
        <circleGeometry args={[0.24, 28]} />
        <meshStandardMaterial color={color.blueprint} transparent opacity={0.35} side={2} />
      </mesh>
      <mesh position={[0.24, -0.28, 0]} rotation-z={0.7}>
        <cylinderGeometry args={[0.035, 0.035, 0.32]} />
        <meshStandardMaterial color={tn.left} />
      </mesh>
    </group>
  );
}

function RoofBlink({ w, d, h }: { w: number; d: number; h: number }) {
  const tn = useBuildingTones();
  const mat = useRef<MeshStandardMaterial>(null);
  const reduced = useMemo(prefersReducedMotion, []);
  useFrame(({ clock }) => {
    if (!mat.current) return;
    mat.current.emissiveIntensity = reduced ? 0.6 : Math.sin(clock.elapsedTime * 6) > 0 ? 1.2 : 0.1;
  });
  return (
    <mesh position={[0, h + 0.012, 0]} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[w * 0.92, d * 0.92]} />
      <meshStandardMaterial ref={mat} color={tn.buildingLit} emissive={tn.buildingLit} toneMapped={false} />
    </mesh>
  );
}

function Flag({ w, d, h }: { w: number; d: number; h: number }) {
  const tn = useBuildingTones();
  const cloth = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    if (cloth.current) cloth.current.rotation.y = Math.sin(clock.elapsedTime * 3) * 0.25;
  });
  return (
    <group position={[-w * 0.3, h, -d * 0.3]}>
      <mesh position={[0, 0.45, 0]}>
        <cylinderGeometry args={[0.015, 0.015, 0.9]} />
        <meshStandardMaterial color={tn.left} />
      </mesh>
      <mesh ref={cloth} position={[0.2, 0.78, 0]}>
        <planeGeometry args={[0.38, 0.22]} />
        <meshStandardMaterial color={color.gold} side={2} />
      </mesh>
    </group>
  );
}
