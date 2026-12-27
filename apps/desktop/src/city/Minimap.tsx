import { memo, useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';
import type { Building, CityRoad } from '@hub/shared';
import { color, providerColor } from '@hub/ui';
import { buildingTones } from './buildingTones';
import { useHub } from '../state/store';
import { activeProvider } from './constants';
import { fmt, useT } from '../i18n';
import { moduleLabel } from './moduleLabel';

export type CityLayer = 'normal' | 'churn' | 'untested' | 'complexity' | 'failures';

export interface CameraViewport {
  /** Four ground-plane corners (city space x, z) of the visible 3D viewport. */
  corners: [number, number][];
  /** Ground-plane camera target (city space x, z). */
  center: [number, number];
}

/**
 * Interactive 2D SVG minimap of the code city (Plan 4, Fase 10.4).
 * Tracks the 3D camera viewport (pan, zoom, rotation) via direct SVG DOM updates
 * (zero React re-renders at 60 fps) and lets you click or drag to pan the camera.
 */
export const Minimap = memo(function Minimap({
  buildings,
  roads,
  selected,
  impactCounts,
  layer,
  layerValues,
  subscribeViewport,
  lastViewportRef,
  onJump,
  onPan,
}: {
  buildings: Building[];
  roads: CityRoad[];
  selected?: string;
  impactCounts?: Map<string, number>;
  layer: CityLayer;
  layerValues: Map<string, number>;
  subscribeViewport: (fn: (v: CameraViewport) => void) => () => void;
  lastViewportRef: RefObject<CameraViewport | undefined>;
  onJump: (module: string) => void;
  onPan: (x: number, z: number) => void;
}) {
  const t = useT();
  const themeId = useHub((s) => s.theme);
  const svgRef = useRef<SVGSVGElement>(null);
  const polyRef = useRef<SVGPolygonElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const draggingRef = useRef(false);
  const startClientRef = useRef<[number, number]>([0, 0]);
  const draggedRef = useRef(false);

  const layout = useMemo(() => {
    if (!buildings.length) return undefined;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const b of buildings) {
      const hw = b.footprint.w / 2 + 0.6;
      const hd = b.footprint.d / 2 + 0.6;
      minX = Math.min(minX, b.position.x - hw);
      maxX = Math.max(maxX, b.position.x + hw);
      minZ = Math.min(minZ, b.position.y - hd);
      maxZ = Math.max(maxZ, b.position.y + hd);
    }
    const pad = 2.6;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;
    const spanX = Math.max(4, maxX - minX);
    const spanZ = Math.max(4, maxZ - minZ);
    const W = 172;
    const H = 120;
    const scale = Math.min((W - 14) / spanX, (H - 14) / spanZ);
    const ox = (W - spanX * scale) / 2;
    const oz = (H - spanZ * scale) / 2;
    const project = (x: number, z: number): [number, number] => [ox + (x - minX) * scale, oz + (z - minZ) * scale];
    const unproject = (sx: number, sy: number): [number, number] => [minX + (sx - ox) / scale, minZ + (sy - oz) / scale];
    return { W, H, scale, project, unproject };
  }, [buildings]);

  useEffect(() => {
    if (!layout) return;
    const apply = (v: CameraViewport) => {
      if (polyRef.current) {
        const pts = v.corners
          .map(([x, z]) => {
            const [sx, sy] = layout.project(x, z);
            return `${sx.toFixed(1)},${sy.toFixed(1)}`;
          })
          .join(' ');
        polyRef.current.setAttribute('points', pts);
        polyRef.current.style.opacity = '1';
      }
      if (dotRef.current) {
        const [cx, cy] = layout.project(v.center[0], v.center[1]);
        dotRef.current.setAttribute('cx', cx.toFixed(1));
        dotRef.current.setAttribute('cy', cy.toFixed(1));
        dotRef.current.style.opacity = '1';
      }
    };
    if (lastViewportRef.current) apply(lastViewportRef.current);
    return subscribeViewport(apply);
  }, [layout, subscribeViewport, lastViewportRef]);

  if (!layout) return null;
  const impactActive = Boolean(impactCounts);

  const panFromClient = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * layout.W;
    const sy = ((clientY - rect.top) / rect.height) * layout.H;
    const [wx, wz] = layout.unproject(sx, sy);
    onPan(wx, wz);
  };

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    draggingRef.current = true;
    draggedRef.current = false;
    startClientRef.current = [e.clientX, e.clientY];
    e.currentTarget.setPointerCapture(e.pointerId);
    panFromClient(e.clientX, e.clientY);
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - startClientRef.current[0];
    const dy = e.clientY - startClientRef.current[1];
    if (dx * dx + dy * dy > 16) draggedRef.current = true;
    panFromClient(e.clientX, e.clientY);
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const fillFor = (b: Building): string => {
    if (impactActive) {
      return (impactCounts?.get(b.module) ?? 0) > 0 ? '#69B3F2' : 'rgb(var(--glass-rgb) / 0.16)';
    }
    const prov = activeProvider(b);
    if (prov === 'gemini') return color.gemini;
    if (prov === 'claude') return color.claude;
    if (prov === 'opencode') return color.blueprint;
    if (prov === 'local') return providerColor.local;
    if (layer !== 'normal') {
      const v = layerValues.get(b.module) ?? -1;
      if (v < 0) return 'rgb(var(--glass-rgb) / 0.26)';
      if (layer === 'untested') return v >= 0.7 ? '#E05A47' : v >= 0.3 ? '#E3B25E' : '#5FA67A';
      return v >= 0.65 ? '#E05A47' : v >= 0.25 ? '#E3B25E' : buildingTones(themeId).neutral;
    }
    return buildingTones(themeId).building;
  };

  return (
    <div
      className="glass absolute bottom-20 left-5 z-20 select-none overflow-hidden rounded-[14px] p-2"
      aria-label={t('city.minimapLabel')}
    >
      <div className="mb-1 flex items-center justify-between px-1">
        <span className="label-mono !text-[9.5px]">{t('city.minimap')}</span>
        <span className="font-mono text-[9.5px] text-text-muted">{t('city.moduleCount', { n: buildings.length })}</span>
      </div>
      <svg
        ref={svgRef}
        width={layout.W}
        height={layout.H}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="block cursor-grab rounded-[8px] bg-bg/55 active:cursor-grabbing"
      >
        {roads.map((r, idx) => {
          if (r.path.length < 2) return null;
          const pts = r.path.map((p) => layout.project(p.x, p.y).join(',')).join(' ');
          const hit = impactActive && ((impactCounts?.get(r.from) ?? 0) > 0 || (impactCounts?.get(r.to) ?? 0) > 0);
          return (
            <polyline
              key={`${r.from}-${r.to}-${idx}`}
              points={pts}
              fill="none"
              stroke={hit ? '#69B3F2' : 'rgb(var(--glass-rgb) / 0.16)'}
              strokeWidth={hit ? 1.8 : 1}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
        {buildings.map((b) => {
          const [cx, cy] = layout.project(b.position.x, b.position.y);
          const rw = Math.max(7, b.footprint.w * layout.scale * 0.86);
          const rh = Math.max(7, b.footprint.d * layout.scale * 0.86);
          const isSel = selected === b.module;
          const hasAgent = b.activeAgents.length > 0;
          return (
            <g
              key={b.module}
              className="cursor-pointer"
              onClick={(e) => {
                e.stopPropagation();
                if (!draggedRef.current) onJump(b.module);
              }}
            >
              <title>{`${moduleLabel(b.module, t)}${b.loc ? ` · ${fmt.number(b.loc)} L` : ''}`}</title>
              <rect
                x={cx - rw / 2}
                y={cy - rh / 2}
                width={rw}
                height={rh}
                rx={2.5}
                fill={fillFor(b)}
                stroke={isSel ? color.cta : 'var(--color-bg-deep)'}
                strokeWidth={isSel ? 1.8 : 0.8}
              />
              {hasAgent && <circle cx={cx} cy={cy} r={2.3} fill={color.gold} />}
            </g>
          );
        })}
        {/* Live 3D camera frustum footprint (updated directly without React re-renders). */}
        <polygon
          ref={polyRef}
          points=""
          fill="rgb(var(--glass-rgb) / 0.1)"
          stroke={color.cta}
          strokeOpacity={0.85}
          strokeWidth={1.3}
          strokeLinejoin="round"
          style={{ pointerEvents: 'none', opacity: 0 }}
        />
        <circle
          ref={dotRef}
          cx={0}
          cy={0}
          r={2.2}
          fill={color.cta}
          style={{ pointerEvents: 'none', opacity: 0 }}
        />
      </svg>
    </div>
  );
});
