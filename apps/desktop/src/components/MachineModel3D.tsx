import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, RoundedBox } from '@react-three/drei';
import { CanvasTexture, SRGBColorSpace } from 'three';
import type { MachineInfo } from '@hub/shared';
import { color } from '@hub/ui';
import { machineFinish, machineShape, screenLines, type MachineShape } from '../state/machineVisual';

/**
 * Rotatable low-poly model of the user's computer (Settings → Local AI). Loaded with React.lazy so three and
 * r3f stay out of the index chunk. The brand is painted as text on the screen: never a logo.
 */

const FINISH = {
  aluminum: { body: '#C7CACF', trim: '#A9ADB3', metalness: 0.55, roughness: 0.35 },
  graphite: { body: '#2F3236', trim: '#1F2124', metalness: 0.35, roughness: 0.55 },
} as const;
type Finish = (typeof FINISH)[keyof typeof FINISH];

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** Follows the OS setting live, so turning reduced motion on stops the auto-rotate at once. */
function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION).matches);
  useEffect(() => {
    const mq = window.matchMedia(REDUCED_MOTION);
    const onChange = () => setReduced(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** Screen texture: the brand, model and chip in the system font (no network font, no logo). */
function useScreenTexture(lines: string[]): CanvasTexture {
  const key = lines.join('\n');
  const texture = useMemo(() => {
    const w = 1024;
    const h = 640;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, color.surface);
      g.addColorStop(1, color.bgDeep);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, system-ui, sans-serif';
      const rows = key ? key.split('\n') : [];
      const styles = [
        { size: 104, weight: 700, fill: color.text },
        { size: 72, weight: 500, fill: color.text2 },
        { size: 56, weight: 400, fill: color.gold },
      ];
      const gap = 28;
      const total = rows.reduce((s, _, i) => s + styles[i]!.size, 0) + gap * Math.max(0, rows.length - 1);
      let y = (h - total) / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      rows.forEach((text, i) => {
        const st = styles[i]!;
        let size = st.size;
        ctx.font = `${st.weight} ${size}px ${font}`;
        // Shrink long names so they stay inside the screen.
        while (ctx.measureText(text).width > w * 0.86 && size > 24) {
          size -= 4;
          ctx.font = `${st.weight} ${size}px ${font}`;
        }
        ctx.fillStyle = st.fill;
        ctx.fillText(text, w / 2, y + (st.size - size) / 2);
        y += st.size + gap;
      });
    }
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [key]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function Body({ size, finish, position, radius }: { size: [number, number, number]; finish: Finish; position: [number, number, number]; radius?: number }) {
  if (radius)
    return (
      <RoundedBox args={size} radius={radius} smoothness={3} position={position}>
        <meshStandardMaterial color={finish.body} metalness={finish.metalness} roughness={finish.roughness} />
      </RoundedBox>
    );
  return (
    <mesh position={position}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={finish.body} metalness={finish.metalness} roughness={finish.roughness} />
    </mesh>
  );
}

function Screen({ w, h, z, texture }: { w: number; h: number; z: number; texture: CanvasTexture }) {
  return (
    <mesh position={[0, 0, z]}>
      <planeGeometry args={[w, h]} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

/** A monitor on a stand; `chin` adds the lower band of an all-in-one. Origin at the foot. */
function Monitor({ finish, texture, chin = false }: { finish: Finish; texture: CanvasTexture; chin?: boolean }) {
  const panelH = chin ? 1.45 : 1.25;
  const panelY = 0.62 + panelH / 2;
  return (
    <group>
      <Body size={[0.7, 0.04, 0.45]} finish={finish} position={[0, 0.02, 0]} radius={0.02} />
      <Body size={[0.16, 0.62, 0.06]} finish={finish} position={[0, 0.33, -0.08]} />
      <Body size={[2.1, panelH, chin ? 0.08 : 0.06]} finish={finish} position={[0, panelY, 0]} radius={0.03} />
      <group position={[0, panelY + (chin ? 0.1 : 0), 0]}>
        <mesh position={[0, 0, (chin ? 0.04 : 0.03) + 0.001]}>
          <planeGeometry args={[1.98, 1.13]} />
          <meshBasicMaterial color="#0B0B0C" />
        </mesh>
        <Screen w={1.92} h={1.08} z={(chin ? 0.04 : 0.03) + 0.002} texture={texture} />
      </group>
    </group>
  );
}

function Laptop({ finish, texture }: { finish: Finish; texture: CanvasTexture }) {
  return (
    <group position={[0, 0, 0.2]}>
      <Body size={[2.2, 0.07, 1.5]} finish={finish} position={[0, 0.035, 0]} radius={0.03} />
      {/* Keyboard well and trackpad. */}
      <mesh position={[0, 0.071, -0.2]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.85, 0.72]} />
        <meshStandardMaterial color={finish.trim} metalness={0.2} roughness={0.8} />
      </mesh>
      <mesh position={[0, 0.071, 0.45]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[0.8, 0.45]} />
        <meshStandardMaterial color={finish.trim} metalness={finish.metalness} roughness={0.3} />
      </mesh>
      {/* Lid, hinged at the back edge and opened a little past upright. */}
      <group position={[0, 0.07, -0.74]} rotation={[-0.24, 0, 0]}>
        <Body size={[2.2, 1.42, 0.045]} finish={finish} position={[0, 0.71, 0]} radius={0.02} />
        <mesh position={[0, 0.71, 0.0235]}>
          <planeGeometry args={[2.1, 1.32]} />
          <meshBasicMaterial color="#0B0B0C" />
        </mesh>
        <group position={[0, 0.72, 0]}>
          <Screen w={1.98} h={1.2} z={0.024} texture={texture} />
        </group>
      </group>
    </group>
  );
}

const Model = memo(function Model({ shape, finish, texture }: { shape: MachineShape; finish: Finish; texture: CanvasTexture }) {
  switch (shape) {
    case 'laptop':
      return <Laptop finish={finish} texture={texture} />;
    case 'allInOne':
      return <Monitor finish={finish} texture={texture} chin />;
    case 'mini':
      return (
        <group>
          <Body size={[0.95, 0.2, 0.95]} finish={finish} position={[-1.45, 0.1, 0.35]} radius={0.08} />
          <group position={[0.35, 0, 0]} scale={0.85}>
            <Monitor finish={finish} texture={texture} />
          </group>
        </group>
      );
    case 'tower':
      return (
        <group>
          <Body size={[0.55, 1.45, 1.2]} finish={finish} position={[-1.5, 0.725, 0]} radius={0.03} />
          <group position={[0.3, 0, 0]} scale={0.85}>
            <Monitor finish={finish} texture={texture} />
          </group>
        </group>
      );
    default:
      return <Monitor finish={finish} texture={texture} />;
  }
});

/** Keeps demand-mode frames coming only while auto-rotating; nothing renders otherwise. */
function AutoRotateTicker({ on }: { on: boolean }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (on) invalidate();
  }, [on, invalidate]);
  useFrame(() => {
    if (on) invalidate();
  });
  return null;
}

export function MachineModel3D({ machine, label }: { machine: MachineInfo; label: string }) {
  const lines = useMemo(() => screenLines(machine), [machine]);
  const texture = useScreenTexture(lines);
  const shape = machineShape(machine.formFactor);
  const finish = FINISH[machineFinish(machine.vendor)];
  const reduced = useReducedMotion();
  const [touched, setTouched] = useState(false);
  const [visible, setVisible] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  // Stop the auto-rotate loop while the block is scrolled out of view.
  useEffect(() => {
    const el = host.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const autoRotate = !reduced && !touched && visible;
  const target = shape === 'laptop' ? 0.55 : 0.85;

  return (
    <div ref={host} role="img" aria-label={label} className="h-full w-full">
      <Canvas
        frameloop="demand"
        dpr={[1, 1.5]}
        camera={{ position: [2.2, 1.7, 3.6], fov: 38 }}
        gl={{ antialias: true, powerPreference: 'low-power' }}
        onCreated={({ camera }) => camera.lookAt(0, target, 0)}
      >
        <ambientLight intensity={0.9} />
        <directionalLight position={[3, 5, 4]} intensity={1.6} />
        <directionalLight position={[-4, 2, -3]} intensity={0.5} />
        <Model shape={shape} finish={finish} texture={texture} />
        <OrbitControls
          target={[0, target, 0]}
          enableZoom={false}
          enablePan={false}
          enableDamping={false}
          minPolarAngle={Math.PI * 0.2}
          maxPolarAngle={Math.PI * 0.5}
          autoRotate={autoRotate}
          autoRotateSpeed={1.2}
          onStart={() => setTouched(true)}
        />
        <AutoRotateTicker on={autoRotate} />
      </Canvas>
    </div>
  );
}

export default MachineModel3D;
