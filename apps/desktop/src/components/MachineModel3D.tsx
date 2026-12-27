import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Environment, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei';
import { CanvasTexture, SRGBColorSpace, type Texture } from 'three';
import type { MachineInfo } from '@hub/shared';
import { color } from '@hub/ui';
import { machineFinish, machineShape, type MachineShape } from '../state/machineVisual';
import { SCREEN_H, SCREEN_W, screenContent, screenLayout, type ScreenContent, type ScreenMenu } from '../state/machineScreen';

/**
 * Rotatable model of the user's computer (Settings → Local AI). Loaded with React.lazy so three and r3f stay
 * out of the index chunk. The screen shows a generic fake desktop with the brand as text: never a logo.
 * Reflections come from an Environment built only from Lightformers (no HDR file, no network).
 */

const FINISH = {
  aluminum: { body: '#D3D6DB', trim: '#B9BDC3', keys: '#1B1C1F', metalness: 0.95, roughness: 0.2, clearcoat: 0.25 },
  graphite: { body: '#2B2D31', trim: '#3A3D42', keys: '#121315', metalness: 0.75, roughness: 0.28, clearcoat: 0.7 },
} as const;
type Finish = (typeof FINISH)[keyof typeof FINISH];

const SYSTEM_FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Ubuntu, system-ui, sans-serif';
const MONO_FONT = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const SCREEN_ASPECT = SCREEN_W / SCREEN_H;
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

/** Builds a CanvasTexture once per `key` and disposes the old one when it is redrawn or unmounted. */
function useCanvasTexture(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): CanvasTexture {
  const drawRef = useRef(draw);
  drawRef.current = draw;
  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) drawRef.current(ctx);
    const t = new CanvasTexture(canvas);
    t.colorSpace = SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [key, w, h]);
  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** The fake desktop: wallpaper, generic menu bar, a centred window with the machine data, and a dock. */
function drawScreen(ctx: CanvasRenderingContext2D, c: ScreenContent) {
  const w = SCREEN_W;
  const h = SCREEN_H;
  const L = screenLayout(w, h);
  // Wallpaper: the UI's warm dark palette with a soft glow.
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, color.bgTop);
  bg.addColorStop(1, color.bgDeep);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);
  const glow = ctx.createRadialGradient(w * 0.7, h * 0.2, 0, w * 0.7, h * 0.2, w * 0.6);
  glow.addColorStop(0, 'rgba(201, 164, 126, 0.35)');
  glow.addColorStop(1, 'rgba(201, 164, 126, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  // Menu bar: a plain circle mark, the app name in bold, the translated menus; clock, wifi and battery.
  const mb = L.menuBar;
  ctx.fillStyle = 'rgba(20, 15, 12, 0.72)';
  ctx.fillRect(mb.x, mb.y, mb.w, mb.h);
  const fs = Math.round(mb.h * 0.52);
  const mid = mb.h / 2;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color.gold;
  ctx.beginPath();
  ctx.arc(22, mid, fs * 0.42, 0, Math.PI * 2);
  ctx.fill();
  let x = 44;
  c.menu.forEach((label, i) => {
    ctx.font = `${i === 0 ? 700 : 400} ${fs}px ${SYSTEM_FONT}`;
    ctx.fillStyle = color.text;
    ctx.textAlign = 'left';
    ctx.fillText(label, x, mid);
    x += ctx.measureText(label).width + fs * 1.3;
  });
  ctx.font = `500 ${fs}px ${SYSTEM_FONT}`;
  ctx.textAlign = 'right';
  ctx.fillText(c.clock, w - 18, mid);
  const clockW = ctx.measureText(c.clock).width;
  // Battery.
  const bx = w - 18 - clockW - 60;
  ctx.strokeStyle = color.text;
  ctx.lineWidth = 2;
  roundRect(ctx, bx, mid - 8, 34, 16, 4);
  ctx.stroke();
  ctx.fillStyle = color.text;
  ctx.fillRect(bx + 36, mid - 4, 3, 8);
  ctx.fillStyle = color.gemini;
  roundRect(ctx, bx + 3, mid - 5, 22, 10, 2);
  ctx.fill();
  // Wifi: three arcs and a dot.
  const wx = bx - 30;
  ctx.strokeStyle = color.text;
  for (const r of [6, 11, 16]) {
    ctx.beginPath();
    ctx.arc(wx, mid + 8, r, Math.PI * 1.25, Math.PI * 1.75);
    ctx.stroke();
  }

  // Window with three generic dots.
  const win = L.window;
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 30;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = color.panelSolid;
  roundRect(ctx, win.x, win.y, win.w, win.h, 18);
  ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(244, 237, 228, 0.12)';
  ctx.lineWidth = 2;
  roundRect(ctx, win.x, win.y, win.w, win.h, 18);
  ctx.stroke();
  const barH = 40;
  [color.danger, color.warning, color.gemini].forEach((dot, i) => {
    ctx.fillStyle = dot;
    ctx.beginPath();
    ctx.arc(win.x + 26 + i * 24, win.y + barH / 2, 7, 0, Math.PI * 2);
    ctx.fill();
  });
  ctx.fillStyle = 'rgba(244, 237, 228, 0.08)';
  ctx.fillRect(win.x, win.y + barH, win.w, 1);

  const pad = 34;
  const cx = win.x + pad;
  const innerW = win.w - pad * 2;
  let y = win.y + barH + 30;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const fit = (text: string, weight: number, size: number, font: string) => {
    let s = size;
    ctx.font = `${weight} ${s}px ${font}`;
    while (ctx.measureText(text).width > innerW && s > 14) {
      s -= 2;
      ctx.font = `${weight} ${s}px ${font}`;
    }
  };
  fit(c.title, 700, 40, SYSTEM_FONT);
  ctx.fillStyle = color.text;
  ctx.fillText(c.title, cx, y);
  y += 52;
  if (c.chip && c.chip !== c.title) {
    fit(c.chip, 500, 28, SYSTEM_FONT);
    ctx.fillStyle = color.gold;
    ctx.fillText(c.chip, cx, y);
    y += 44;
  }
  // Mini RAM bar.
  ctx.font = `500 20px ${SYSTEM_FONT}`;
  ctx.fillStyle = color.text2;
  ctx.textAlign = 'right';
  ctx.fillText(c.ramLabel, cx + innerW, y);
  ctx.textAlign = 'left';
  const labelW = ctx.measureText(c.ramLabel).width + 16;
  const trackW = innerW - labelW;
  ctx.fillStyle = color.surfaceRaised;
  roundRect(ctx, cx, y + 4, trackW, 14, 7);
  ctx.fill();
  ctx.fillStyle = color.claude;
  roundRect(ctx, cx, y + 4, Math.max(14, (trackW * c.ramPct) / 100), 14, 7);
  ctx.fill();
  y += 42;
  // Model rows, or placeholders until a test lists them.
  c.rows.forEach((id) => {
    ctx.fillStyle = color.gemini;
    ctx.beginPath();
    ctx.arc(cx + 7, y + 12, 6, 0, Math.PI * 2);
    ctx.fill();
    fit(id, 500, 22, MONO_FONT);
    ctx.fillStyle = color.text2;
    ctx.fillText(id, cx + 24, y + 1);
    y += 34;
  });
  for (let i = 0; i < c.placeholderRows; i++) {
    ctx.fillStyle = 'rgba(244, 237, 228, 0.1)';
    roundRect(ctx, cx, y + 4, innerW * (i === 0 ? 0.62 : 0.42), 14, 7);
    ctx.fill();
    y += 32;
  }

  // Dock.
  const d = L.dock;
  ctx.fillStyle = 'rgba(244, 237, 228, 0.1)';
  roundRect(ctx, d.x, d.y, d.w, d.h, 18);
  ctx.fill();
  const accents = [color.claude, color.gemini, color.blueprint, color.levelMid, color.gold];
  d.icons.forEach((icon, i) => {
    const g = ctx.createLinearGradient(icon.x, icon.y, icon.x, icon.y + icon.size);
    g.addColorStop(0, accents[i % accents.length]!);
    g.addColorStop(1, color.bgDeep);
    ctx.fillStyle = g;
    roundRect(ctx, icon.x, icon.y, icon.size, icon.size, icon.size * 0.24);
    ctx.fill();
  });
}

/** Dark keyboard well with a simple key grid. */
function drawKeyboard(ctx: CanvasRenderingContext2D, keys: string) {
  const w = 512;
  const h = 200;
  ctx.fillStyle = '#0D0E10';
  ctx.fillRect(0, 0, w, h);
  const rows = 6;
  const cols = 14;
  const gap = 4;
  const kw = (w - gap * (cols + 1)) / cols;
  const kh = (h - gap * (rows + 1)) / rows;
  ctx.fillStyle = keys;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      // The bottom row has a wide space bar in the middle.
      if (r === rows - 1 && c > 4 && c < 9) continue;
      roundRect(ctx, gap + c * (kw + gap), gap + r * (kh + gap), kw, kh, 3);
      ctx.fill();
    }
  }
  roundRect(ctx, gap + 5 * (kw + gap), gap + (rows - 1) * (kh + gap), kw * 4 + gap * 3, kh, 3);
  ctx.fill();
}

function Metal({ finish, trim = false }: { finish: Finish; trim?: boolean }) {
  return (
    <meshPhysicalMaterial
      color={trim ? finish.trim : finish.body}
      metalness={finish.metalness}
      roughness={finish.roughness}
      clearcoat={finish.clearcoat}
      clearcoatRoughness={0.15}
    />
  );
}

function Shell({ size, finish, position, radius = 0.03, trim }: { size: [number, number, number]; finish: Finish; position: [number, number, number]; radius?: number; trim?: boolean }) {
  return (
    <RoundedBox args={size} radius={radius} smoothness={4} position={position}>
      <Metal finish={finish} trim={trim} />
    </RoundedBox>
  );
}

/** Glossy screen: the fake desktop as emission under a clearcoat, so the studio lights reflect on it. */
function Screen({ w, texture, z }: { w: number; texture: Texture; z: number }) {
  return (
    <mesh position={[0, 0, z]}>
      <planeGeometry args={[w, w / SCREEN_ASPECT]} />
      <meshPhysicalMaterial color="#000000" emissive="#ffffff" emissiveMap={texture} roughness={0.08} metalness={0} clearcoat={1} clearcoatRoughness={0.04} toneMapped={false} />
    </mesh>
  );
}

/** Thin black bezel behind the screen. */
function Bezel({ w, h, z }: { w: number; h: number; z: number }) {
  return (
    <mesh position={[0, 0, z]}>
      <planeGeometry args={[w, h]} />
      <meshPhysicalMaterial color="#060607" roughness={0.1} clearcoat={1} />
    </mesh>
  );
}

/** A monitor on a stand; `chin` adds the lower band of an all-in-one. Origin at the foot. */
function Monitor({ finish, texture, chin = false }: { finish: Finish; texture: Texture; chin?: boolean }) {
  const panelW = 2.1;
  const panelH = chin ? 1.52 : 1.36;
  const panelY = 0.62 + panelH / 2;
  const depth = chin ? 0.08 : 0.05;
  const front = depth / 2;
  const screenW = panelW - 0.1;
  return (
    <group>
      <Shell size={[0.72, 0.04, 0.46]} finish={finish} position={[0, 0.02, 0]} radius={0.018} />
      <Shell size={[0.18, 0.64, 0.05]} finish={finish} position={[0, 0.34, -0.08]} radius={0.02} />
      <Shell size={[panelW, panelH, depth]} finish={finish} position={[0, panelY, 0]} radius={0.025} />
      <group position={[0, panelY + (chin ? 0.08 : 0), 0]}>
        <Bezel w={panelW - 0.04} h={screenW / SCREEN_ASPECT + 0.06} z={front + 0.001} />
        <Screen w={screenW} texture={texture} z={front + 0.002} />
      </group>
    </group>
  );
}

function Laptop({ finish, screen, keyboard }: { finish: Finish; screen: Texture; keyboard: Texture }) {
  const lidW = 2.2;
  const lidH = 1.44;
  const screenW = 2.06;
  const screenH = screenW / SCREEN_ASPECT;
  return (
    <group position={[0, 0, 0.2]}>
      <Shell size={[2.2, 0.07, 1.5]} finish={finish} position={[0, 0.035, 0]} radius={0.03} />
      {/* Keyboard well and trackpad. */}
      <mesh position={[0, 0.0705, -0.22]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.86, 0.72]} />
        <meshStandardMaterial map={keyboard} roughness={0.75} metalness={0.1} />
      </mesh>
      <Shell size={[0.82, 0.006, 0.48]} finish={finish} position={[0, 0.0705, 0.45]} radius={0.003} trim />
      {/* Lid, hinged at the back edge and opened a little past upright. */}
      <group position={[0, 0.07, -0.74]} rotation={[-0.24, 0, 0]}>
        <Shell size={[lidW, lidH, 0.04]} finish={finish} position={[0, lidH / 2, 0]} radius={0.02} />
        <group position={[0, lidH / 2 + 0.01, 0]}>
          <Bezel w={lidW - 0.04} h={lidH - 0.04} z={0.0205} />
          <Screen w={screenW} texture={screen} z={0.021} />
          {/* Notch and camera dot. */}
          <mesh position={[0, screenH / 2 - 0.018, 0.0215]}>
            <planeGeometry args={[0.24, 0.05]} />
            <meshBasicMaterial color="#060607" />
          </mesh>
          <mesh position={[0, screenH / 2 - 0.016, 0.022]}>
            <circleGeometry args={[0.011, 20]} />
            <meshPhysicalMaterial color="#1D2733" roughness={0.05} clearcoat={1} />
          </mesh>
        </group>
      </group>
    </group>
  );
}

const Model = memo(function Model({ shape, finish, screen, keyboard }: { shape: MachineShape; finish: Finish; screen: Texture; keyboard: Texture }) {
  switch (shape) {
    case 'laptop':
      return <Laptop finish={finish} screen={screen} keyboard={keyboard} />;
    case 'allInOne':
      return <Monitor finish={finish} texture={screen} chin />;
    case 'mini':
      return (
        <group>
          <Shell size={[0.95, 0.2, 0.95]} finish={finish} position={[-1.45, 0.1, 0.35]} radius={0.08} />
          <group position={[0.35, 0, 0]} scale={0.85}>
            <Monitor finish={finish} texture={screen} />
          </group>
        </group>
      );
    case 'tower':
      return (
        <group>
          <Shell size={[0.55, 1.45, 1.2]} finish={finish} position={[-1.5, 0.725, 0]} radius={0.03} />
          <group position={[0.3, 0, 0]} scale={0.85}>
            <Monitor finish={finish} texture={screen} />
          </group>
        </group>
      );
    default:
      return <Monitor finish={finish} texture={screen} />;
  }
});

/**
 * Studio reflections from Lightformers only (no `preset`, no `files`: those fetch HDRs from a CDN).
 * Rendered once (`frames={1}`); memoised so parent renders never re-bake the cube map.
 */
const Studio = memo(function Studio(): ReactNode {
  return (
    <Environment resolution={256} frames={1}>
      <Lightformer form="rect" intensity={2.2} color={color.text} position={[0, 5, -1]} rotation-x={Math.PI / 2} scale={[8, 2.5, 1]} />
      <Lightformer form="rect" intensity={1.4} color={color.clayTop} position={[-5, 1.5, 1]} rotation-y={Math.PI / 2} scale={[3, 5, 1]} />
      <Lightformer form="rect" intensity={1} color={color.blueprint} position={[5, 1.5, -1]} rotation-y={-Math.PI / 2} scale={[3, 5, 1]} />
      <Lightformer form="ring" intensity={1.2} color={color.gold} position={[2, 2.5, 5]} scale={1.6} />
      <Lightformer form="rect" intensity={0.6} color={color.bgGlow} position={[0, -2, 3]} rotation-x={-Math.PI / 3} scale={[6, 1, 1]} />
    </Environment>
  );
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

export function MachineModel3D({ machine, label, menu, modelIds }: { machine: MachineInfo; label: string; menu?: ScreenMenu; modelIds?: string[] }) {
  // The clock is static: the time the view was mounted.
  const [now] = useState(() => new Date());
  const content = useMemo(() => screenContent({ machine, now, ...(menu ? { menu } : {}), ...(modelIds ? { modelIds } : {}) }), [machine, now, menu, modelIds]);
  const screen = useCanvasTexture(JSON.stringify(content), SCREEN_W, SCREEN_H, (ctx) => drawScreen(ctx, content));
  const shape = machineShape(machine.formFactor);
  const finishName = machineFinish(machine.vendor);
  const finish = FINISH[finishName];
  const keyboard = useCanvasTexture(finishName, 512, 200, (ctx) => drawKeyboard(ctx, finish.keys));
  const reduced = useReducedMotion();
  const [touched, setTouched] = useState(false);
  const [visible, setVisible] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  // Pause the auto-rotate loop while the block is scrolled out of view; the canvas itself stays mounted.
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
        <Studio />
        <ambientLight intensity={0.25} />
        <directionalLight position={[3, 5, 4]} intensity={1.1} color={color.clayTop} />
        <directionalLight position={[-4, 3, -4]} intensity={0.8} color={color.blueprint} />
        <Model shape={shape} finish={finish} screen={screen} keyboard={keyboard} />
        <ContactShadows frames={1} position={[0, -0.001, 0]} opacity={0.55} scale={6} blur={2.4} far={1.6} resolution={256} color="#000000" />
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
