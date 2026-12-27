import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  SpriteMaterial,
  TubeGeometry,
  Vector3,
  type Group,
  type Mesh,
  type MeshStandardMaterial,
  type Points,
  type PointsMaterial,
  type Sprite,
} from 'three';
import type { Building, CityRoad, Provider } from '@hub/shared';
import { useHub } from '../state/store';
import { MANTLE } from '../components/lumi/Lumi';
import { LumiPanel } from '../components/lumi/LumiPanel';
import { useLumiState } from '../components/lumi/useLumiState';
import { useMascotEnabled } from '../components/lumi/useMascot';
import { buildingHeight, hash, prefersReducedMotion, tint } from './constants';
import { lumiSpot, POND_RADIUS } from './lumiSpot';

const REST = '#4a63c4';
const WATER = '#1c3a5a';
const STONE = '#5b6170';
const INK = '#141a24';
const SPARK = '#ffd36b';
const TENTACLES = 8;
const INK_PUFFS = 6;
const SPARKS = 20;
const BALLS = 8;
const INK_S = 1.5;
const SPARK_S = 1.2;
const BALL_S = 1.2;
/** Start-time sentinels for one-off effects: idle, or queued for the next frame. */
const IDLE = -1;
const QUEUED = -2;

const STONES = Array.from({ length: 10 }, (_, i) => {
  const a = (i / 10) * Math.PI * 2;
  return [Math.cos(a) * (POND_RADIUS + 0.06), 0.06, Math.sin(a) * (POND_RADIUS + 0.06)] as [number, number, number];
});

interface Tentacle {
  base: Vector3[];
  curve: CatmullRomCurve3;
  geo: TubeGeometry;
  mesh: Mesh | null;
}

interface Ball {
  start: number;
  from: Vector3;
  ctrl: Vector3;
  to: Vector3;
  color: Color;
}

function tentaclePoints(i: number): Vector3[] {
  const a = (i / TENTACLES) * Math.PI * 2 + Math.PI / TENTACLES;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [
    new Vector3(c * 0.36, 0.3, s * 0.36),
    new Vector3(c * 0.58, 0.16, s * 0.58),
    new Vector3(c * 0.8, 0.06, s * 0.8),
    new Vector3(c * 0.98, 0.03, s * 0.98),
  ];
}

type Lumi3DProps = { buildings: Building[]; roads: CityRoad[]; lowGpu: boolean; animate: boolean };

/** Lazy entry for City: mounts Lumi only while the mascot is on. */
export default function Lumi3DGate(props: Lumi3DProps) {
  return useMascotEnabled() ? <Lumi3D {...props} /> : null;
}

/**
 * Lumi in the city (spec §7): a pond beside the city, a glossy mantle that
 * follows the mood, eight tube tentacles lit in provider colours, ink on error,
 * sparks on success and light balls that carry new work to buildings.
 * Never changes the city frameloop: the idle sway runs only when `animate`
 * (frameloop 'always'); one-off effects invalidate only while they last.
 */
export function Lumi3D({ buildings, roads, lowGpu, animate }: Lumi3DProps) {
  const spot = useMemo(() => lumiSpot(buildings, roads), [buildings, roads]);
  const { mood, agents } = useLumiState();
  const tasks = useHub((s) => s.tasks);
  const invalidate = useThree((s) => s.invalidate);
  const reduced = useMemo(prefersReducedMotion, []);
  const fx = !lowGpu && !reduced;
  const [open, setOpen] = useState(false);
  const openAtDown = useRef(false);

  // --- Tentacles: one curve each, geometry rebuilt only while swaying.
  const tubeSegs = lowGpu ? 12 : 24;
  const tubeRadials = lowGpu ? 4 : 6;
  const tentacles = useMemo<Tentacle[]>(
    () =>
      Array.from({ length: TENTACLES }, (_, i) => {
        const base = tentaclePoints(i);
        const curve = new CatmullRomCurve3(base.map((p) => p.clone()));
        return { base, curve, geo: new TubeGeometry(curve, tubeSegs, 0.06, tubeRadials), mesh: null };
      }),
    [tubeSegs, tubeRadials],
  );
  useEffect(() => () => tentacles.forEach((t) => t.geo.dispose()), [tentacles]);
  const frame = useRef(0);

  // --- One-off effects (never built on lowGpu).
  const inkMat = useMemo(() => new SpriteMaterial({ color: INK, transparent: true, opacity: 0.5, depthWrite: false }), []);
  const sparkGeo = useMemo(() => {
    const g = new BufferGeometry();
    const pos = new Float32Array(SPARKS * 3);
    for (let i = 0; i < SPARKS; i++) {
      const a = hash(i + 1) * Math.PI * 2;
      const r = 0.2 + hash(i + 31) * 0.7;
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = hash(i + 61) * 0.3;
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    g.setAttribute('position', new BufferAttribute(pos, 3));
    return g;
  }, []);
  useEffect(
    () => () => {
      inkMat.dispose();
      sparkGeo.dispose();
    },
    [inkMat, sparkGeo],
  );
  const inkRefs = useRef<(Sprite | null)[]>([]);
  const sparkRef = useRef<Points>(null);
  const sparkMat = useRef<PointsMaterial>(null);
  const inkStart = useRef(IDLE);
  const sparkStart = useRef(IDLE);

  const prevMood = useRef(mood);
  useEffect(() => {
    const prev = prevMood.current;
    prevMood.current = mood;
    if (!fx || prev === mood) return;
    if (mood === 'error') inkStart.current = QUEUED;
    else if (mood === 'success') sparkStart.current = QUEUED;
    else return;
    invalidate();
  }, [mood, fx, invalidate]);

  // --- Light balls: a fixed pool, launched when a task turns running.
  const balls = useMemo<Ball[]>(
    () => Array.from({ length: BALLS }, () => ({ start: IDLE, from: new Vector3(), ctrl: new Vector3(), to: new Vector3(), color: new Color() })),
    [],
  );
  const ballRefs = useRef<(Mesh | null)[]>([]);
  const ballMats = useRef<(MeshStandardMaterial | null)[]>([]);
  const prevRunning = useRef<Set<string> | null>(null);
  useEffect(() => {
    const running = new Set(tasks.filter((x) => x.status === 'running').map((x) => x.id));
    const prev = prevRunning.current;
    prevRunning.current = running;
    if (!prev || !fx) return; // first sight of the list: nothing "starts"
    let launched = false;
    for (const task of tasks) {
      if (task.status !== 'running' || prev.has(task.id)) continue;
      const target = buildings.find((b) => b.module === task.module);
      const slot = balls.find((b) => b.start === IDLE);
      if (!target || !slot) continue;
      slot.from.set(spot.x, 0.9, spot.z);
      slot.to.set(target.position.x, buildingHeight(target) + 0.3, target.position.y);
      // Quadratic Bézier: a control point 4 above the chord midpoint peaks the arc 2 above it.
      slot.ctrl.addVectors(slot.from, slot.to).multiplyScalar(0.5);
      slot.ctrl.y += 4;
      slot.color.copy(tint[task.model.provider] ?? tint.clay);
      slot.start = QUEUED;
      launched = true;
    }
    if (launched) invalidate();
  }, [tasks, buildings, fx, balls, spot.x, spot.z, invalidate]);

  useFrame(({ clock }) => {
    const t = clock.elapsedTime;

    // Idle sway: only when the city already renders every frame.
    if (animate && !reduced && ++frame.current % 2 === 0) {
      tentacles.forEach((tt, i) => {
        const off = Math.sin(t * 1.6 + i) * 0.05;
        for (let k = 1; k <= 2; k++) {
          const b = tt.base[k]!;
          const len = Math.hypot(b.x, b.z);
          // Bob up/down and sway sideways (perpendicular to the radial direction).
          tt.curve.points[k]!.set(b.x - (b.z / len) * off, b.y + off, b.z + (b.x / len) * off);
        }
        const old = tt.geo;
        tt.geo = new TubeGeometry(tt.curve, tubeSegs, 0.06, tubeRadials);
        if (tt.mesh) tt.mesh.geometry = tt.geo;
        old.dispose();
      });
    }

    if (!fx) return;
    let busy = false;

    if (inkStart.current === QUEUED) inkStart.current = t;
    if (inkStart.current >= 0) {
      const p = (t - inkStart.current) / INK_S;
      const done = p >= 1;
      inkMat.opacity = done ? 0 : 0.5 * (1 - p);
      inkRefs.current.forEach((s, i) => {
        if (!s) return;
        s.visible = !done;
        const a = (i / INK_PUFFS) * Math.PI * 2;
        const r = 0.5 + p * 0.6;
        s.position.set(Math.cos(a) * r, 0.08, Math.sin(a) * r);
        s.scale.setScalar(0.3 + p * 0.9);
      });
      if (done) inkStart.current = IDLE;
      else busy = true;
    }

    if (sparkStart.current === QUEUED) sparkStart.current = t;
    if (sparkStart.current >= 0 && sparkRef.current && sparkMat.current) {
      const p = (t - sparkStart.current) / SPARK_S;
      const done = p >= 1;
      sparkRef.current.visible = !done;
      sparkRef.current.position.y = p;
      sparkMat.current.opacity = 1 - p;
      if (done) sparkStart.current = IDLE;
      else busy = true;
    }

    balls.forEach((b, i) => {
      const mesh = ballRefs.current[i];
      if (b.start === IDLE || !mesh) return;
      if (b.start === QUEUED) {
        b.start = t;
        const mat = ballMats.current[i];
        if (mat) {
          mat.color.copy(b.color);
          mat.emissive.copy(b.color);
        }
      }
      const p = (t - b.start) / BALL_S;
      if (p >= 1) {
        mesh.visible = false;
        b.start = IDLE;
        return;
      }
      const u = 1 - p;
      mesh.visible = true;
      mesh.position.set(
        u * u * b.from.x + 2 * u * p * b.ctrl.x + p * p * b.to.x,
        u * u * b.from.y + 2 * u * p * b.ctrl.y + p * p * b.to.y,
        u * u * b.from.z + 2 * u * p * b.ctrl.z + p * p * b.to.z,
      );
      busy = true;
    });

    if (busy) invalidate();
  });

  const close = useCallback(() => setOpen(false), []);
  useEffect(
    () => () => {
      document.body.style.cursor = '';
    },
    [],
  );
  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    // The panel's outside-click listener closes it on mousedown; remember it was open so this click does not reopen it.
    openAtDown.current = open;
  };
  const onClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    setOpen(!openAtDown.current);
  };

  const body = MANTLE[mood][1];
  const mantleSegs: [number, number] = lowGpu ? [20, 14] : [32, 24];

  return (
    <>
      <group position={[spot.x, 0, spot.z]}>
        <mesh rotation-x={-Math.PI / 2} position={[0, 0.015, 0]} receiveShadow>
          <circleGeometry args={[POND_RADIUS, lowGpu ? 24 : 48]} />
          {lowGpu ? (
            <meshStandardMaterial color={WATER} roughness={0.4} />
          ) : (
            <meshPhysicalMaterial color={WATER} roughness={0.08} metalness={0.1} clearcoat={1} transmission={0.2} transparent opacity={0.9} />
          )}
        </mesh>
        {STONES.map((p, i) => (
          <mesh key={i} position={p} rotation={[i, i * 0.7, 0]} castShadow={!lowGpu}>
            <dodecahedronGeometry args={[0.14]} />
            <meshStandardMaterial color={STONE} roughness={0.9} />
          </mesh>
        ))}

        <group position-y={mood === 'sleeping' ? -0.25 : 0}>
          <mesh
            position={[0, 0.55, 0]}
            scale={[1, 1.1, 1]}
            castShadow
            onPointerDown={onPointerDown}
            onClick={onClick}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = 'pointer';
            }}
            onPointerOut={() => {
              document.body.style.cursor = '';
            }}
          >
            <sphereGeometry args={[0.5, ...mantleSegs]} />
            {lowGpu ? <meshStandardMaterial color={body} roughness={0.25} /> : <meshPhysicalMaterial color={body} clearcoat={0.8} roughness={0.25} />}
          </mesh>
          {[-1, 1].map((side) => (
            <group key={side} position={[side * 0.17, 0.62, 0.42]}>
              <mesh>
                <sphereGeometry args={[0.1, 12, 10]} />
                <meshStandardMaterial color="#ffffff" roughness={0.3} />
              </mesh>
              <mesh position={[0, 0, 0.06]}>
                <sphereGeometry args={[0.055, 10, 8]} />
                <meshStandardMaterial color="#000000" roughness={0.2} />
              </mesh>
            </group>
          ))}
          {tentacles.map((tt, i) => {
            const provider: Provider | undefined = agents[i];
            return (
              <mesh
                key={i}
                geometry={tt.geo}
                castShadow={!lowGpu}
                ref={(m) => {
                  tt.mesh = m;
                }}
              >
                {provider ? (
                  <meshStandardMaterial color={REST} emissive={tint[provider]} emissiveIntensity={0.6} roughness={0.5} />
                ) : (
                  <meshStandardMaterial color={REST} roughness={0.6} />
                )}
              </mesh>
            );
          })}
        </group>

        {fx &&
          Array.from({ length: INK_PUFFS }, (_, i) => (
            <sprite
              key={i}
              material={inkMat}
              visible={false}
              ref={(s) => {
                inkRefs.current[i] = s;
              }}
            />
          ))}
        {fx && (
          <points ref={sparkRef} geometry={sparkGeo} visible={false}>
            <pointsMaterial ref={sparkMat} color={SPARK} size={0.08} transparent depthWrite={false} toneMapped={false} />
          </points>
        )}

        {open && (
          <Html position={[0.9, 1.5, 0]} zIndexRange={[30, 20]}>
            <div style={{ position: 'relative' }}>
              <LumiPanel onClose={close} />
            </div>
          </Html>
        )}
      </group>

      {fx &&
        balls.map((_, i) => (
          <mesh
            key={i}
            visible={false}
            ref={(m) => {
              ballRefs.current[i] = m;
            }}
          >
            <sphereGeometry args={[0.08, 12, 10]} />
            <meshStandardMaterial
              ref={(m) => {
                ballMats.current[i] = m;
              }}
              emissiveIntensity={1.2}
              toneMapped={false}
            />
          </mesh>
        ))}
    </>
  );
}
