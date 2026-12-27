import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, type ComponentRef, type RefObject } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, MapControls, OrthographicCamera } from '@react-three/drei';
import { EffectComposer, N8AO } from '@react-three/postprocessing';
import { Vector3, type Group } from 'three';

type MapControlsImpl = ComponentRef<typeof MapControls>;
import type { Building, CityRoad, RankId } from '@hub/shared';
import type { Celebration } from '../state/store';
import { CityExtras, cityBounds } from './Cosmetics';
import { Roads } from './Roads';
import { THEMES, color } from '@hub/ui';
import { useHub } from '../state/store';
import { buildingTones, useBuildingTones } from './buildingTones';
import { LabelCollider } from './LabelCollider';
import { BuildingMesh } from './BuildingMesh';
import { buildingRevealDelay, buildingSize } from '../state/lumiExplore';
import { useT } from '../i18n';
import { hash, prefersReducedMotion } from './constants';
import { useMascotEnabled } from '../components/lumi/useMascot';
import type { CameraViewport, CityLayer } from './Minimap';

// City ships in the index chunk (MapScreen is eager), so Lumi3D and lumiSpot load on demand,
// and only while the mascot is on: with it off the chunk is never fetched.
const Lumi3D = lazy(() => import('./Lumi3D'));

const _origin = new Vector3();
const _dir = new Vector3();
const NDC_CORNERS: [number, number][] = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

function RotatingWorld({
  quarterTurns,
  worldRef,
  onRotated,
  children,
}: {
  quarterTurns: number;
  worldRef: RefObject<Group | null>;
  onRotated?: () => void;
  children: React.ReactNode;
}) {
  useFrame(({ invalidate }, dt) => {
    if (!worldRef.current) return;
    const target = (quarterTurns * Math.PI) / 2;
    const diff = target - worldRef.current.rotation.y;
    if (Math.abs(diff) > 0.002) {
      worldRef.current.rotation.y += diff * Math.min(1, dt * 7);
      onRotated?.();
      invalidate();
    } else if (diff !== 0) {
      worldRef.current.rotation.y = target;
      onRotated?.();
    }
  });
  return <group ref={worldRef}>{children}</group>;
}

function Tree({ x, z, s }: { x: number; z: number; s: number }) {
  const tn = useBuildingTones();
  return (
    <group position={[x, 0, z]} scale={s}>
      <mesh position={[0, 0.12, 0]} castShadow>
        <cylinderGeometry args={[0.03, 0.04, 0.24]} />
        <meshStandardMaterial color={tn.right} />
      </mesh>
      <mesh position={[0, 0.38, 0]} castShadow>
        <sphereGeometry args={[0.17, 12, 10]} />
        <meshStandardMaterial color={tn.building} roughness={1} />
      </mesh>
    </group>
  );
}

/** Clay trees on the outskirts (Realitiez look), around wherever the city is. */
function Trees({ buildings }: { buildings: Building[] }) {
  const b = cityBounds(buildings);
  const trees = useMemo(
    () =>
      Array.from({ length: 16 }, (_, i) => {
        const side = i % 4;
        const t = hash(i + 3);
        const span = (lo: number, hi: number) => lo - 3 + t * (hi - lo + 6);
        const off = 3.6 + hash(i) * 1.2;
        const [x, z] =
          side === 0 ? [span(b.minX, b.maxX), b.maxZ + off] : side === 1 ? [span(b.minX, b.maxX), b.minZ - off] : side === 2 ? [b.maxX + off, span(b.minZ, b.maxZ)] : [b.minX - off - 2.5, span(b.minZ, b.maxZ) + (t > 0.5 ? 3 : -3)];
        return { x, z, s: 0.8 + hash(i + 11) * 0.5 };
      }),
    [b.minX, b.maxX, b.minZ, b.maxZ],
  );
  return (
    <group>
      {trees.map((t, i) => (
        <Tree key={i} {...t} />
      ))}
    </group>
  );
}

/** Recenters camera when entering/leaving a building, focuses/pans from minimap, and publishes live frustum to Minimap. */
function CameraController({
  scopeKey,
  span,
  cx,
  cz,
  defaultZoom,
  controlsRef,
  worldRef,
  focusTarget,
  panTarget,
  resetSeq,
  invalidateKey,
  onViewportChange,
  emitViewportRef,
}: {
  scopeKey: string;
  span: number;
  cx: number;
  cz: number;
  defaultZoom: number;
  controlsRef: RefObject<MapControlsImpl | null>;
  worldRef: RefObject<Group | null>;
  focusTarget?: { x: number; z: number; seq: number };
  panTarget?: { x: number; z: number; seq: number };
  resetSeq?: number;
  invalidateKey: string;
  onViewportChange?: (v: CameraViewport) => void;
  emitViewportRef: RefObject<(() => void) | null>;
}) {
  const { camera, size, invalidate } = useThree();
  const prevKey = useRef(scopeKey);
  const prevFocusSeq = useRef<number | undefined>(undefined);
  const prevPanSeq = useRef<number | undefined>(undefined);
  const prevResetSeq = useRef<number | undefined>(resetSeq);

  const emitViewport = useCallback(() => {
    if (!onViewportChange) return;
    camera.updateMatrixWorld();
    _dir.set(0, 0, -1).transformDirection(camera.matrixWorld);
    if (Math.abs(_dir.y) < 1e-4) return;
    const theta = worldRef.current?.rotation.y ?? 0;
    const cos = Math.cos(theta);
    const sin = Math.sin(theta);

    const projectGround = (nx: number, ny: number): [number, number] => {
      _origin.set(nx, ny, 0).unproject(camera);
      const t = -_origin.y / _dir.y;
      const wx = _origin.x + t * _dir.x;
      const wz = _origin.z + t * _dir.z;
      const lx = wx * cos - wz * sin;
      const lz = wx * sin + wz * cos;
      return [cx + lx, cz + lz];
    };

    const corners: [number, number][] = NDC_CORNERS.map(([nx, ny]) => projectGround(nx, ny));
    const center = projectGround(0, 0);
    onViewportChange({ corners, center });
  }, [camera, worldRef, cx, cz, onViewportChange]);

  useEffect(() => {
    emitViewportRef.current = emitViewport;
    emitViewport();
  }, [emitViewport, emitViewportRef, size.width, size.height, invalidateKey]);

  // Listen directly to MapControls pan/zoom events so Minimap tracks smoothly at 60 fps.
  useEffect(() => {
    const ctrl = controlsRef.current as unknown as { addEventListener?: (e: string, fn: () => void) => void; removeEventListener?: (e: string, fn: () => void) => void } | null;
    if (!ctrl?.addEventListener) return;
    ctrl.addEventListener('change', emitViewport);
    emitViewport();
    return () => ctrl.removeEventListener?.('change', emitViewport);
  }, [controlsRef, emitViewport]);

  useEffect(() => {
    invalidate();
  }, [invalidateKey, invalidate]);

  useEffect(() => {
    if (prevKey.current === scopeKey) return;
    prevKey.current = scopeKey;
    camera.position.set(18, 17, 18);
    // Fit wide sub-cities gently inside viewport while keeping small ones crisp.
    const fitted = Math.max(16, Math.min(defaultZoom, Math.round(defaultZoom * (14 / Math.max(12, span)))));
    camera.zoom = fitted;
    camera.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
    emitViewport();
    invalidate();
  }, [scopeKey, span, defaultZoom, camera, controlsRef, emitViewport, invalidate]);

  useEffect(() => {
    if (resetSeq === undefined || prevResetSeq.current === resetSeq) return;
    prevResetSeq.current = resetSeq;
    camera.position.set(18, 17, 18);
    const fitted = Math.max(16, Math.min(defaultZoom, Math.round(defaultZoom * (14 / Math.max(12, span)))));
    camera.zoom = fitted;
    camera.updateProjectionMatrix();
    if (controlsRef.current) {
      controlsRef.current.target.set(0, 0, 0);
      controlsRef.current.update();
    }
    emitViewport();
    invalidate();
  }, [resetSeq, span, defaultZoom, camera, controlsRef, emitViewport, invalidate]);

  const toWorld = useCallback(
    (localX: number, localZ: number): [number, number] => {
      const theta = worldRef.current?.rotation.y ?? 0;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      return [localX * cos + localZ * sin, -localX * sin + localZ * cos];
    },
    [worldRef],
  );

  useEffect(() => {
    if (!focusTarget || prevFocusSeq.current === focusTarget.seq) return;
    prevFocusSeq.current = focusTarget.seq;
    const [wx, wz] = toWorld(focusTarget.x, focusTarget.z);
    if (controlsRef.current) {
      controlsRef.current.target.set(wx, 0, wz);
      controlsRef.current.update();
    }
    camera.position.set(wx + 18, 17, wz + 18);
    camera.zoom = Math.max(camera.zoom, 36);
    camera.updateProjectionMatrix();
    emitViewport();
    invalidate();
  }, [focusTarget, toWorld, camera, controlsRef, emitViewport, invalidate]);

  useEffect(() => {
    if (!panTarget || prevPanSeq.current === panTarget.seq) return;
    prevPanSeq.current = panTarget.seq;
    const [wx, wz] = toWorld(panTarget.x, panTarget.z);
    const prevT = controlsRef.current?.target;
    const dx = prevT ? wx - prevT.x : wx;
    const dz = prevT ? wz - prevT.z : wz;
    camera.position.x += dx;
    camera.position.z += dz;
    if (controlsRef.current) {
      controlsRef.current.target.set(wx, 0, wz);
      controlsRef.current.update();
    }
    emitViewport();
    invalidate();
  }, [panTarget, toWorld, camera, controlsRef, emitViewport, invalidate]);

  return null;
}

export function City({
  buildings,
  selected,
  onSelect,
  onEnter,
  scopeKey = '',
  quarterTurns,
  zoom,
  roads = [],
  equipped = new Set<string>(),
  rank,
  celebrations = [],
  layer = 'normal',
  layerValues,
  impactCounts,
  focusTarget,
  panTarget,
  resetSeq,
  onViewportChange,
}: {
  buildings: Building[];
  selected?: string;
  onSelect: (module?: string) => void;
  onEnter?: (module: string) => void;
  scopeKey?: string;
  quarterTurns: number;
  zoom: number;
  roads?: CityRoad[];
  /** Cosmetics equipped in Logros. */
  equipped?: Set<string>;
  rank?: RankId;
  celebrations?: Celebration[];
  /** Active semantic coloring layer (Plan 4, Fase 10.3). */
  layer?: CityLayer;
  /** Precomputed normalized 0..1 value per module for `layer`. */
  layerValues?: Map<string, number>;
  /** When defined, activates Impact X-Ray highlighting affected modules & roads (Fase 10.2). */
  impactCounts?: Map<string, number>;
  /** Pans & zooms camera onto a searched/followed building (city coordinates). */
  focusTarget?: { x: number; z: number; seq: number };
  /** Pans camera without changing zoom (used when clicking/dragging the minimap). */
  panTarget?: { x: number; z: number; seq: number };
  /** Incremented to smoothly reset the camera back to panoramic view (Fase 10.4). */
  resetSeq?: number;
  /** Live camera ground-plane frustum callback for the 2D Minimap. */
  onViewportChange?: (v: CameraViewport) => void;
}) {
  const t = useT();
  const controlsRef = useRef<MapControlsImpl | null>(null);
  const worldRef = useRef<Group | null>(null);
  const emitViewportRef = useRef<(() => void) | null>(null);
  const themeId = useHub((s) => s.theme);
  const lowGpu = useHub((s) => !!s.settings?.lowGpu);
  const palette = THEMES[themeId] ?? THEMES.espresso;
  const night = equipped.has('night_mode');
  const b = useMemo(() => cityBounds(buildings), [buildings]);
  const citySpan = Math.max(b.maxX - b.minX, b.maxZ - b.minZ, 8);
  const shadowSpan = Math.max(22, Math.ceil(Math.max(Math.abs(b.minX), Math.abs(b.maxX), Math.abs(b.minZ), Math.abs(b.maxZ)) + 10));
  const tallest = useMemo(
    // i18n-ignore scanner false positive: generic type and comparison, no text
    () => buildings.reduce<Building | undefined>((m, x) => (!m || x.baseHeight + x.floorsEarned * 0.55 > m.baseHeight + m.floorsEarned * 0.55 ? x : m), undefined),
    [buildings],
  );
  const impactActive = Boolean(impactCounts);
  const impactModules = useMemo(() => {
    if (!impactCounts) return undefined;
    const s = new Set<string>();
    for (const [m, count] of impactCounts) if (count > 0) s.add(m);
    return s;
  }, [impactCounts]);
  const hasActiveMotion =
    buildings.some((x) => x.activeAgents.length > 0 || !!x.currentStage) ||
    celebrations.length > 0 ||
    (!lowGpu && (equipped.has('drone') || equipped.has('watchtower') || rank === 'ciudad' || rank === 'metropolis'));
  // First visit: buildings rise smallest first. Off with low GPU or reduced motion (they just appear).
  const exploringAt = useHub((s) => (s.exploring && s.exploring.repo === s.repoPath ? s.exploring.startedAt : undefined));
  const revealDelays = useMemo(() => {
    if (exploringAt === undefined || lowGpu || prefersReducedMotion()) return undefined;
    const order = [...buildings].sort((a, b) => buildingSize(a) - buildingSize(b));
    return new Map(order.map((x, i) => [x.module, buildingRevealDelay(i, order.length)]));
  }, [exploringAt, lowGpu, buildings]);
  const frameloop = lowGpu || !hasActiveMotion ? 'demand' : 'always';
  const mascot = useMascotEnabled();
  const invalidateKey = `${scopeKey}|${quarterTurns}|${selected ?? ''}|${themeId}|${layer}|${impactActive ? impactModules?.size ?? 0 : -1}|${night}|${lowGpu}|${buildings.length}|${roads.length}|${resetSeq ?? 0}`;

  return (
    <Canvas
      frameloop={frameloop}
      shadows
      dpr={lowGpu ? 1 : [1, 1.5]}
      gl={{ alpha: true, antialias: !lowGpu, powerPreference: lowGpu ? 'low-power' : 'default' }}
      onPointerMissed={() => onSelect(undefined)}
      aria-label={t('city.canvasLabel')}
    >
      <OrthographicCamera makeDefault position={[18, 17, 18]} zoom={zoom} near={-100} far={200} />
      <MapControls
        ref={controlsRef}
        enableRotate={false}
        minZoom={8}
        maxZoom={110}
        enableDamping
        dampingFactor={0.12}
        screenSpacePanning={false}
      />
      <CameraController
        scopeKey={scopeKey}
        span={citySpan}
        cx={b.cx}
        cz={b.cz}
        defaultZoom={zoom}
        controlsRef={controlsRef}
        worldRef={worldRef}
        focusTarget={focusTarget ? { x: focusTarget.x - b.cx, z: focusTarget.z - b.cz, seq: focusTarget.seq } : undefined}
        panTarget={panTarget ? { x: panTarget.x - b.cx, z: panTarget.z - b.cz, seq: panTarget.seq } : undefined}
        resetSeq={resetSeq}
        invalidateKey={invalidateKey}
        onViewportChange={onViewportChange}
        emitViewportRef={emitViewportRef}
      />

      <hemisphereLight args={night ? ['#7C86B8', '#1A1420', 0.55] : [buildingTones(themeId).building, palette.bgTop, 1.25]} />
      <directionalLight
        position={[-8, 14, 6]}
        intensity={night ? 0.7 : 2.1}
        color={night ? '#AFC0FF' : buildingTones(themeId).building}
        castShadow
        shadow-mapSize={lowGpu ? [1024, 1024] : [1536, 1536]}
        shadow-camera-left={-shadowSpan}
        shadow-camera-right={shadowSpan}
        shadow-camera-top={shadowSpan}
        shadow-camera-bottom={-shadowSpan}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
      />
      <ambientLight intensity={0.15} />

      <RotatingWorld quarterTurns={quarterTurns} worldRef={worldRef} onRotated={() => emitViewportRef.current?.()}>
        <group position={[-b.cx, 0, -b.cz]}>
        <mesh rotation-x={-Math.PI / 2} position={[b.cx, 0, b.cz]} receiveShadow>
          <planeGeometry args={[80, 80]} />
          <meshStandardMaterial color={palette.ground} roughness={1} />
        </mesh>
        <Grid
          position={[1.7, 0.003, 1.7]}
          args={[40, 40]}
          cellSize={1.7}
          cellThickness={0.6}
          cellColor={palette.grid}
          sectionSize={3.4}
          sectionThickness={0.9}
          sectionColor={palette.gridSection}
          fadeDistance={34}
          fadeStrength={1.6}
          infiniteGrid
        />
        <Roads roads={roads} lamps={rank !== undefined && rank !== 'aldea'} impactModules={impactModules} />
        <Trees buildings={buildings} />
        <CityExtras buildings={buildings} roads={roads} equipped={equipped} rank={rank} lowGpu={lowGpu} />
        {mascot && (
          <Suspense fallback={null}>
            <Lumi3D buildings={buildings} roads={roads} lowGpu={lowGpu} animate={frameloop === 'always'} />
          </Suspense>
        )}
        <LabelCollider />
        {buildings.map((x, i) => (
          <BuildingMesh
            key={`${scopeKey}:${x.module}`}
            building={x}
            index={i}
            selected={selected === x.module}
            onSelect={onSelect}
            onEnter={onEnter}
            night={night}
            golden={equipped.has('golden_helmet')}
            crown={equipped.has('crown') && tallest?.module === x.module}
            layer={layer}
            layerValue={layerValues?.get(x.module) ?? -1}
            impactActive={impactActive}
            impactCount={impactCounts?.get(x.module) ?? 0}
            celebration={celebrations.findLast((c) => c.module === x.module)}
            revealDelay={revealDelays?.get(x.module)}
          />
        ))}
        </group>
      </RotatingWorld>

      {!lowGpu && (
        <Suspense fallback={null}>
          <EffectComposer multisampling={0}>
            <N8AO aoRadius={1.2} intensity={2.2} distanceFalloff={0.6} color={palette.bg} quality="medium" />
          </EffectComposer>
        </Suspense>
      )}
    </Canvas>
  );
}
