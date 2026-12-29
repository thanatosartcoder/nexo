import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Color, type Group, type Mesh, type MeshStandardMaterial } from 'three';
import type { ActiveAgent } from '@hub/shared';
import { color } from '@hub/ui';
import { MapLabel } from './MapLabel';
import { useBuildingTones } from './buildingTones';
import { prefersReducedMotion, tint } from './constants';

/**
 * Worker robot (never a human figure, SPEC §10.4): yellow hard hat, body in the
 * provider colour, 0.9 s sway, tool arm and intermittent sparks.
 */
export function Robot({ agent, index, w, d, h, golden }: { agent: ActiveAgent; index: number; w: number; d: number; h: number; golden?: boolean }) {
  const tn = useBuildingTones();
  // Golden helmet cosmetic (Cero rojo).
  const hat = golden ? color.gold : color.hardhat;
  const root = useRef<Group>(null);
  const arm = useRef<Group>(null);
  const spark = useRef<Mesh>(null);
  const bodyMat = useRef<MeshStandardMaterial>(null);
  const [hover, setHover] = useState(false);
  const reduced = useMemo(prefersReducedMotion, []);
  const target = tint[agent.provider] ?? new Color(color.text);
  const arrival = useRef(0);

  // Implementers work on the scaffold (raised); others stand at the base.
  const spot = useMemo(() => {
    const onScaffold = agent.role === 'implementer';
    const side = index % 2 === 0 ? 1 : -1;
    const y = onScaffold ? Math.min(h * 0.55, 0.6 + index * 0.9) : 0.04;
    return { x: side * w * 0.28, y, z: d / 2 + 0.32 };
  }, [agent.role, index, w, d, h]);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime + index * 0.37;
    bodyMat.current?.color.lerp(target, Math.min(1, dt * 3));
    // Relay arrival: slide in from the side when mounted or when the provider changes.
    arrival.current = Math.min(1, arrival.current + dt * 1.5);
    if (!root.current) return;
    const ease = 1 - (1 - arrival.current) ** 3;
    root.current.position.set(spot.x + (1 - ease) * 1.2, spot.y, spot.z);
    if (reduced) return;
    root.current.rotation.z = Math.sin((t / 0.9) * Math.PI * 2) * 0.06;
    if (arm.current) arm.current.rotation.x = -0.6 + Math.sin(t * 7) * 0.35;
    if (spark.current) spark.current.visible = agent.role === 'implementer' && Math.sin(t * 9) > 0.55;
  });

  return (
    <group
      ref={root}
      scale={1.35}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
      }}
      onPointerOut={() => setHover(false)}
    >
      {/* legs */}
      <mesh position={[-0.05, 0.07, 0]} castShadow>
        <boxGeometry args={[0.06, 0.14, 0.07]} />
        <meshStandardMaterial color={tn.trim} />
      </mesh>
      <mesh position={[0.05, 0.07, 0]} castShadow>
        <boxGeometry args={[0.06, 0.14, 0.07]} />
        <meshStandardMaterial color={tn.trim} />
      </mesh>
      {/* body */}
      <mesh position={[0, 0.25, 0]} castShadow>
        <capsuleGeometry args={[0.09, 0.1, 4, 10]} />
        <meshStandardMaterial ref={bodyMat} color={target} roughness={0.7} />
      </mesh>
      {/* head with visor */}
      <mesh position={[0, 0.44, 0]} castShadow>
        <boxGeometry args={[0.15, 0.13, 0.14]} />
        <meshStandardMaterial color={tn.building} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.445, 0.072]}>
        <planeGeometry args={[0.11, 0.045]} />
        <meshStandardMaterial color={tn.ink} emissive="#7B9BD1" emissiveIntensity={0.4} />
      </mesh>
      {/* hard hat */}
      <mesh position={[0, 0.51, 0]} castShadow>
        <sphereGeometry args={[0.095, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial color={hat} roughness={golden ? 0.25 : 0.5} metalness={golden ? 0.7 : 0} />
      </mesh>
      <mesh position={[0, 0.51, 0.02]}>
        <cylinderGeometry args={[0.115, 0.115, 0.015, 16]} />
        <meshStandardMaterial color={hat} roughness={golden ? 0.25 : 0.5} metalness={golden ? 0.7 : 0} />
      </mesh>
      {/* tool arm */}
      <group ref={arm} position={[0.11, 0.3, 0]}>
        <mesh position={[0, 0, 0.08]} castShadow>
          <boxGeometry args={[0.04, 0.04, 0.16]} />
          <meshStandardMaterial color={tn.left} />
        </mesh>
        <mesh position={[0, 0, 0.18]}>
          <boxGeometry args={[0.05, 0.05, 0.05]} />
          <meshStandardMaterial color={tn.trim} metalness={0.4} />
        </mesh>
        <mesh ref={spark} position={[0, 0, 0.23]} visible={false}>
          <octahedronGeometry args={[0.035]} />
          <meshBasicMaterial color={tn.glow} toneMapped={false} />
        </mesh>
      </group>

      {hover && (
        <MapLabel position={[0, 0.8, 0]} center zIndexRange={[30, 20]}>
          <div className="glass whitespace-nowrap rounded-[10px] px-3 py-2 text-left">
            <div className="text-xs font-medium text-text">{agent.model}</div>
            <div className="mt-0.5 font-mono text-[11px] text-text-muted">{agent.file ?? '—'}</div>
          </div>
        </MapLabel>
      )}
    </group>
  );
}
