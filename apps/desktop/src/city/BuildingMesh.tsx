import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Line, RoundedBox } from '@react-three/drei';
import { Color, InstancedMesh, MeshStandardMaterial, Object3D, type Group } from 'three';
import type { Building } from '@hub/shared';
import type { Celebration } from '../state/store';
import { THEMES, color } from '@hub/ui';
import { MapLabel } from './MapLabel';
import { buildingTones } from './buildingTones';
import { useHub } from '../state/store';
import { WINDOW_ROW, activeProvider, buildingHeight, hash, tint } from './constants';
import { StageProps } from './StageProps';
import { Crown } from './Cosmetics';
import { Robot } from './Robot';
import type { CityLayer } from './Minimap';
import { xpLabel } from '../state/gameLabels';
import { t, useT } from '../i18n';
import type { MessageKey } from '../i18n';
import { moduleLabel } from './moduleLabel';
import { labelRegistry } from './labelRegistry';
import { roleLabel } from './roleLabel';

const IMPACT_HIT = new Color('#69B3F2');

function layerTint(layer: CityLayer, value: number, neutral: Color): Color {
  if (value < 0) return neutral;
  const v = Math.max(0, Math.min(1, value));
  if (layer === 'untested') {
    // 0 = well tested (green) → 0.5 = partial (amber) → 1 = no tests (coral-red)
    if (v < 0.5) return new Color('#5FA67A').lerp(new Color('#E3B25E'), v * 2);
    return new Color('#E3B25E').lerp(new Color('#E05A47'), (v - 0.5) * 2);
  }
  if (layer === 'complexity') {
    if (v <= 0.01) return neutral;
    if (v < 0.5) return new Color('#8BA4C4').lerp(new Color('#E3B25E'), v * 2);
    return new Color('#E3B25E').lerp(new Color('#E05A47'), (v - 0.5) * 2);
  }
  // churn & failures
  if (v <= 0.01) return neutral;
  if (v < 0.5) return new Color('#C9B28B').lerp(new Color('#E3B25E'), v * 2);
  return new Color('#E3B25E').lerp(new Color('#E05A47'), (v - 0.5) * 2);
}

const dummy = new Object3D();

// First-visit reveal (one-off): the building rises from a sliver to full height.
const REVEAL_IDLE = -1;
const REVEAL_QUEUED = -2;
const REVEAL_RISE_S = 0.9;
const COLLAPSED: [number, number, number] = [1, 0.01, 1];
const GROWN: [number, number, number] = [1, 1, 1];

/** The 12 edges of a box as line-segment pairs (drei Outlines misbehaves with ortho cameras). */
function boxEdges(w: number, h: number, d: number, pad = 0.02): [number, number, number][] {
  const x = w / 2 + pad;
  const z = d / 2 + pad;
  const y0 = -pad;
  const y1 = h + pad;
  const c = (sx: number, y: number, sz: number): [number, number, number] => [sx * x, y, sz * z];
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
  const out: [number, number, number][] = [];
  corners.forEach(([sx, sz], i) => {
    const [nx, nz] = corners[(i + 1) % 4]!;
    out.push(c(sx, y0, sz), c(nx, y0, nz)); // bottom ring
    out.push(c(sx, y1, sz), c(nx, y1, nz)); // top ring
    out.push(c(sx, y0, sz), c(sx, y1, sz)); // vertical
  });
  return out;
}

/** Window instances on all four faces; lit share follows 30-day churn (SPEC §10.1). */
function Windows({ w, d, h, churn, seed, glow, dim, night }: { w: number; d: number; h: number; churn: number; seed: number; glow: Color; dim: string; night?: boolean }) {
  const litRef = useRef<InstancedMesh>(null);
  const darkRef = useRef<InstancedMesh>(null);

  const { lit, dark } = useMemo(() => {
    const litList: [number, number, number, number][] = [];
    const darkList: [number, number, number, number][] = [];
    // Night mode cosmetic: every window lit.
    const litShare = night ? 0.97 : Math.min(0.85, 0.15 + churn / 60);
    const rows = Math.max(1, Math.floor((h - 0.35) / WINDOW_ROW));
    const faces: { len: number; place: (t: number) => [number, number, number]; rotY: number }[] = [
      { len: w, place: (t) => [t, 0, d / 2 + 0.006], rotY: 0 },
      { len: w, place: (t) => [t, 0, -d / 2 - 0.006], rotY: Math.PI },
      { len: d, place: (t) => [w / 2 + 0.006, 0, t], rotY: Math.PI / 2 },
      { len: d, place: (t) => [-w / 2 - 0.006, 0, t], rotY: -Math.PI / 2 },
    ];
    let i = 0;
    faces.forEach((face) => {
      const cols = Math.max(1, Math.floor((face.len - 0.25) / 0.34));
      const span = (cols - 1) * 0.34;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const [x, , z] = face.place(-span / 2 + c * 0.34);
          const y = 0.35 + r * WINDOW_ROW;
          const entry: [number, number, number, number] = [x, y, z, face.rotY];
          (hash(seed * 1000 + i++) < litShare ? litList : darkList).push(entry);
        }
      }
    });
    return { lit: litList, dark: darkList };
  }, [w, d, h, churn, seed, night]);

  useLayoutEffect(() => {
    for (const [ref, list] of [
      [litRef, lit],
      [darkRef, dark],
    ] as const) {
      const mesh = ref.current;
      if (!mesh) continue;
      list.forEach(([x, y, z, rotY], idx) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(0, rotY, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx, dummy.matrix);
      });
      mesh.count = list.length;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }, [lit, dark]);

  return (
    <>
      <instancedMesh ref={litRef} args={[undefined, undefined, Math.max(1, lit.length)]}>
        <planeGeometry args={[0.16, 0.22]} />
        <meshStandardMaterial color={glow} emissive={glow} emissiveIntensity={0.9} toneMapped={false} />
      </instancedMesh>
      <instancedMesh ref={darkRef} args={[undefined, undefined, Math.max(1, dark.length)]}>
        <planeGeometry args={[0.16, 0.22]} />
        <meshStandardMaterial color={dim} transparent opacity={0.28} />
      </instancedMesh>
    </>
  );
}

export const BuildingMesh = memo(function BuildingMesh({
  building,
  index,
  selected,
  onSelect,
  onEnter,
  night,
  crown,
  golden,
  layer = 'normal',
  layerValue = -1,
  impactActive = false,
  impactCount = 0,
  celebration,
  revealDelay,
}: {
  building: Building;
  index: number;
  selected: boolean;
  onSelect: (module: string) => void;
  onEnter?: (module: string) => void;
  night?: boolean;
  crown?: boolean;
  golden?: boolean;
  layer?: CityLayer;
  /** Normalized 0..1 score for the active layer, or -1 when N/A. */
  layerValue?: number;
  /** True when Impact X-Ray is active on the map (Fase 10.2). */
  impactActive?: boolean;
  /** Number of changed files inside this building under Impact X-Ray. */
  impactCount?: number;
  celebration?: Celebration;
  /** ms to wait before rising during a first-visit exploration; undefined when nothing is being explored. */
  revealDelay?: number;
}) {
  const t = useT();
  const matRef = useRef<MeshStandardMaterial>(null);
  const popRef = useRef<Group>(null);
  const rootRef = useRef<Group>(null);
  const reveal = useRef(REVEAL_IDLE);
  const invalidate = useThree((st) => st.invalidate);
  const [hovered, setHovered] = useState(false);
  const labelRef = useRef<HTMLSpanElement>(null);
  const prevFloors = useRef(building.floorsEarned);
  const popT = useRef(0);

  const w = building.footprint.w * 0.86;
  const d = building.footprint.d * 0.86;
  const h = buildingHeight(building);
  const labelChars = moduleLabel(building.module, t).length + (building.hasChildren && building.childCount ? 3 : 0);
  const labelAlways = selected || hovered;
  const labelPriority = building.loc || w * d;
  // Registers the label anchor so LabelCollider can hide labels that stack on screen.
  useEffect(() => {
    const obj = rootRef.current;
    if (!obj) return;
    labelRegistry.set(building.module, { obj, el: labelRef, anchorY: h + 0.9, chars: labelChars, priority: labelPriority, always: labelAlways });
    invalidate();
    return () => {
      labelRegistry.delete(building.module);
    };
  }, [building.module, h, labelChars, labelPriority, labelAlways, invalidate]);
  const provider = activeProvider(building);
  const themeId = useHub((s) => s.theme);
  const pal = THEMES[themeId] ?? THEMES.espresso;
  const tones = buildingTones(themeId);
  const clay = useMemo(() => new Color(tones.building), [tones.building]);
  const neutral = useMemo(() => new Color(tones.neutral), [tones.neutral]);
  const impactDim = useMemo(() => new Color(tones.trim), [tones.trim]);
  const layerColor = useMemo(() => (layer !== 'normal' ? layerTint(layer, layerValue, neutral) : clay), [layer, layerValue, clay, neutral]);
  const target = impactActive
    ? impactCount > 0
      ? IMPACT_HIT
      : impactDim
    : provider
      ? tint[provider]
      : layer !== 'normal'
        ? layerColor
        : clay;
  const glow = useMemo(
    () => new Color(impactActive && impactCount > 0 ? '#E6F4FF' : provider || layer !== 'normal' ? tones.glow : tones.buildingLit),
    [impactActive, impactCount, provider, layer, tones.buildingLit],
  );
  const edges = useMemo(() => boxEdges(w, h, d), [w, h, d]);

  if (building.floorsEarned > prevFloors.current) popT.current = 0;
  prevFloors.current = building.floorsEarned;

  // Queues the rise (the clock starts on the next frame); the group already renders collapsed.
  useEffect(() => {
    if (revealDelay === undefined) return;
    reveal.current = REVEAL_QUEUED;
    invalidate();
  }, [revealDelay, invalidate]);

  // Animate tint changes (relay on provider switch, heatmap toggle) and the +1 floor pop; requests frames under demand mode.
  useFrame(({ invalidate, clock }, dt) => {
    if (reveal.current !== REVEAL_IDLE && rootRef.current && revealDelay !== undefined) {
      if (reveal.current === REVEAL_QUEUED) reveal.current = clock.elapsedTime;
      const p = Math.min(1, Math.max(0, (clock.elapsedTime - reveal.current - revealDelay / 1000) / REVEAL_RISE_S));
      rootRef.current.scale.y = Math.max(0.01, 1 - (1 - p) ** 3);
      if (p >= 1) reveal.current = REVEAL_IDLE;
      else invalidate();
    }
    if (matRef.current) {
      const dist =
        Math.abs(matRef.current.color.r - target.r) +
        Math.abs(matRef.current.color.g - target.g) +
        Math.abs(matRef.current.color.b - target.b);
      if (dist > 0.004) {
        matRef.current.color.lerp(target, Math.min(1, dt * 6));
        invalidate();
      } else if (dist > 0) {
        matRef.current.color.copy(target);
      }
    }
    if (popRef.current && popT.current < 1) {
      popT.current = Math.min(1, popT.current + dt * 2.2);
      const s = 1 + Math.sin(popT.current * Math.PI) * 0.06;
      popRef.current.scale.set(s, s, s);
      invalidate();
    }
  });

  const click = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    onSelect(building.module);
  };

  const doubleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (building.hasChildren && onEnter) onEnter(building.module);
  };

  return (
    <group ref={rootRef} position={[building.position.x, 0, building.position.y]} scale={revealDelay !== undefined ? COLLAPSED : GROWN}>
      {/* Plot slab */}
      <mesh position={[0, 0.02, 0]} receiveShadow>
        <boxGeometry args={[w + 0.5, 0.04, d + 0.5]} />
        <meshStandardMaterial color={selected ? pal.gridSection : pal.road} roughness={1} />
      </mesh>

      <group ref={popRef}>
        <RoundedBox
          args={[w, h, d]}
          radius={0.05}
          smoothness={3}
          position={[0, h / 2 + 0.04, 0]}
          castShadow
          receiveShadow
          onClick={click}
          onDoubleClick={doubleClick}
          onPointerOver={(e) => {
            e.stopPropagation();
            setHovered(true);
            document.body.style.cursor = 'pointer';
          }}
          onPointerOut={() => {
            setHovered(false);
            document.body.style.cursor = '';
          }}
        >
          <meshStandardMaterial ref={matRef} color={clay} roughness={0.92} metalness={0} />
        </RoundedBox>
        {(selected || hovered) && (
          <Line
            segments
            points={edges}
            position={[0, 0.04, 0]}
            color={color.selectOutline}
            lineWidth={selected ? 2.5 : 1.2}
            transparent
            opacity={selected ? 1 : 0.55}
          />
        )}

        <group position={[0, 0.04, 0]}>
          <Windows w={w} d={d} h={h} churn={building.churn30d} seed={index + 1} glow={glow} dim={pal.bgTop} night={night} />
        </group>

        {/* Rooftop machine room */}
        <mesh position={[w * 0.18, h + 0.04 + 0.14, -d * 0.15]} castShadow>
          <boxGeometry args={[w * 0.32, 0.28, d * 0.28]} />
          <meshStandardMaterial color={tones.left} roughness={0.95} />
        </mesh>

        <StageProps building={building} w={w} d={d} h={h + 0.04} />
        {crown && <Crown h={h} />}
      </group>

      {building.activeAgents.map((agent, i) => (
        // Keyed by provider too: a switch remounts the robot, which replays its arrival (relay).
        <Robot key={`${agent.runId}-${agent.provider}`} agent={agent} index={i} w={w} d={d} h={h} golden={golden} />
      ))}

      <MapLabel position={[0, h + 0.9, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
        <div className="flex flex-col items-center gap-1 whitespace-nowrap">
          {celebration && (
            // "+120 XP" rises and fades over the building that earned it (SPEC §10.4).
            <div key={celebration.id} className="flex animate-[rise-fade_3200ms_ease-out_forwards] flex-col items-center">
              {/* i18n-ignore XP is the same in both languages */}
              <span className="font-mono text-xl font-medium text-gold drop-shadow-[0_2px_10px_rgb(235_199_122/0.55)]">+{celebration.amount} XP</span>
              <span className="glass flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] text-text">
                <span className="grid h-4 w-4 place-items-center rounded-full bg-gemini text-[10px] text-cta-text">✓</span>
                {xpLabel(celebration.kind, celebration.label)}
                {celebration.kind === 'flow_done' && ` ${t('city.floorGained')}`}
              </span>
            </div>
          )}
          {building.currentStage && (
            <div className="glass flex items-center gap-2 rounded-full px-3 py-1 text-[11px] text-text">
              <span className="font-medium">
                {t('city.stagePosition', { step: building.currentStage.step, total: building.currentStage.total, role: roleLabel(building.currentStage.role) })}
              </span>
              <span className="flex gap-0.5" aria-hidden>
                {Array.from({ length: building.currentStage.total }, (_, i) => (
                  <span
                    key={i}
                    className="h-1 w-3 rounded-full"
                    style={{
                      background:
                        i < building.currentStage!.step - 1
                          ? color.gemini
                          : i === building.currentStage!.step - 1
                            ? color.text
                            : 'rgb(var(--glass-rgb) / 0.2)',
                    }}
                  />
                ))}
              </span>
            </div>
          )}
          {impactActive && impactCount > 0 && (
            <span className="rounded-full border border-[#8AC4F8]/50 bg-[#1B3A5C]/90 px-2 py-0.5 font-mono text-[10px] text-[#DCEFFF] shadow-md">
              {t('city.impactFiles', { n: impactCount })}
            </span>
          )}
          <span
            ref={labelRef}
            style={{ background: 'color-mix(in srgb, var(--color-bg-deep) 78%, transparent)', transition: 'opacity 150ms' }}
            className={`label-mono inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 ${
              selected ? '!text-text ring-1 ring-cta/60' : impactActive && impactCount > 0 ? '!text-[#DCEFFF] ring-1 ring-[#69B3F2]/70' : '!text-text-2'
            }`}
          >
            <span>{moduleLabel(building.module, t)}</span>
            {building.hasChildren && !!building.childCount && (
              <span className="text-[10px] text-cta/90" title={t('city.submodulesTitle', { n: building.childCount })}>
                ↳{building.childCount}
              </span>
            )}
          </span>
        </div>
      </MapLabel>
    </group>
  );
});
