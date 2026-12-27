import { Suspense, createContext, lazy, memo, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useBuildingTones } from '../city/buildingTones';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  useViewportStore,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Construction, Copy, LogIn, Plus, RotateCcw, Search, X } from 'lucide-react';
import { layoutPlan, type DoorSide, type PlanLayout } from '@hub/city/plan-layout';
import type { BuildingPlan as Plan, PlanDoor, PlanRoom } from '@hub/shared';
import { color, providerColor } from '@hub/ui';
import { Glass, Pill, Toggle, cx } from '../components/primitives';
import { useHub } from '../state/store';
import { hueOf } from './hue';
import { moduleLabel } from '../city/moduleLabel';
import { fmt, useT, type MessageKey } from '../i18n';

const Constellation = lazy(() => import('./Constellation').then((m) => ({ default: m.Constellation })));
/** The floor style draws only the top rooms (the core sends up to 3000 for the constellation, §8.13). */
const FLOOR_ROOMS = 150;
const OVERVIEW_ROOMS = 600;
const STYLES = [
  ['constellation', 'plan.styleConstellation'],
  ['floor', 'plan.styleFloor'],
] as const satisfies readonly (readonly [string, MessageKey])[];

type RoomState = 'idle' | 'focus' | 'out' | 'in' | 'dim';
type RoomData = {
  room: PlanRoom;
  w: number;
  h: number;
  state: RoomState;
  delivered: boolean;
  edited: boolean;
  offPlan: boolean;
  /** Wing tint for the border; undefined for root-level rooms. */
  hue?: string;
  /** Label stays visible when zoomed out. */
  landmark: boolean;
  /** Staggered entrance delay in ms; undefined once the plan has settled. */
  enter?: number;
  pulse: boolean;
};
type DoorData = { door: PlanDoor; side: DoorSide; hue: string };
type WingData = { label: string; w: number; h: number; hue: string };

const layoutCache = new Map<string, PlanLayout>();
const CACHE_MAX = 20;
function cacheLayout(key: string, l: PlanLayout) {
  if (layoutCache.size >= CACHE_MAX) layoutCache.delete(layoutCache.keys().next().value as string);
  layoutCache.set(key, l);
}
const STRIPES = 'repeating-linear-gradient(45deg, rgba(255,255,255,.07) 0 6px, transparent 6px 12px)';
const CENTER = { left: '50%', top: '50%', opacity: 0 } as const;

const WARM = 'var(--color-level-high)';
const AMBER = 'var(--color-warning)';
const BLUE = 'var(--color-blueprint)';
const tint = (c: string, pct: number, base = 'transparent') => `color-mix(in oklab, ${c} ${pct}%, ${base})`;
const KEY_LABELS = 20;
const ENTER_SPAN = 420;
const ENTER_MS = 180;
const FAR_ZOOM = 0.9;

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Keyframes live in the lazy plan chunk, not in the index CSS budget. */
const PLAN_CSS = `@keyframes plan-room-in{from{opacity:0;transform:scale(.82)}to{opacity:1;transform:none}}
@keyframes plan-pulse{0%,100%{box-shadow:0 0 0 0 transparent}50%{box-shadow:0 0 16px 3px color-mix(in oklab,var(--color-cta) 55%,transparent)}}`;

/**
 * Hover lives outside React state so only the rooms whose hover role changes re-render
 * (the node list stays memoised while the pointer moves).
 */
type HoverRole = 'none' | 'self' | 'near' | 'far';
function createHover() {
  let hovered: string | undefined;
  let adj = new Map<string, Set<string>>();
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());
  return {
    subscribe: (cb: () => void) => {
      subs.add(cb);
      return () => void subs.delete(cb);
    },
    set: (id: string | undefined) => {
      if (id === hovered) return;
      hovered = id;
      emit();
    },
    setAdj: (a: Map<string, Set<string>>) => {
      adj = a;
      emit();
    },
    roleOf: (id: string): HoverRole => (!hovered ? 'none' : id === hovered ? 'self' : adj.get(hovered)?.has(id) ? 'near' : 'far'),
  };
}
type HoverStore = ReturnType<typeof createHover>;
const HoverCtx = createContext<HoverStore>(createHover());

function baseName(p: string): string {
  return p.split('/').at(-1) ?? p;
}

function ago(iso?: string): string {
  if (!iso) return '—';
  return fmt.relative(iso);
}

const RoomNode = memo(function RoomNode({ id, data }: NodeProps<Node<RoomData>>) {
  const { room, w, h, state, delivered, edited, offPlan, hue, landmark, enter, pulse } = data;
  const t = useT();
  const hover = useContext(HoverCtx);
  const role = useSyncExternalStore(hover.subscribe, () => hover.roleOf(id));
  // i18n-ignore scanner false positive: comparison, no text
  const far = useViewportStore((s) => s.transform[2] < FAR_ZOOM);
  const heat = Math.round(Math.pow(room.rank, 1.2) * 46);
  const lit = state === 'idle' && role === 'near';
  const border =
    state === 'focus'
      ? 'var(--color-text)'
      : state === 'out'
        ? BLUE
        : state === 'in'
          ? AMBER
          : lit || role === 'self'
            ? tint(hue ?? 'var(--color-text)', 80, 'var(--color-text)')
            : (hue ?? 'var(--color-line-strong)');
  const opacity =
    state === 'dim' ? 0.22 : state === 'idle' && role === 'far' ? 0.5 : room.isTest && state !== 'focus' ? 0.6 : 1;
  const glow = room.loadBearing ? `0 0 14px 1px ${tint(WARM, 45)}` : '';
  const lift = role === 'self' ? '0 6px 18px rgb(0 0 0 / 0.45)' : '';
  const boxShadow = [glow, lift].filter(Boolean).join(', ') || 'none';
  const showLabel = !far || landmark || role === 'self' || (state !== 'idle' && state !== 'dim');
  return (
    <div style={enter !== undefined ? { animation: `plan-room-in ${ENTER_MS}ms cubic-bezier(0,0,.58,1) ${enter}ms both` } : undefined}>
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={CENTER} isConnectable={false} />
      <div
        title={room.path}
        style={{
          width: w,
          height: h,
          backgroundColor: tint(WARM, heat, 'var(--color-surface)'),
          ...(edited ? { backgroundImage: STRIPES } : {}),
          borderColor: border,
          borderWidth: state === 'focus' || room.loadBearing ? 2 : 1,
          opacity,
          boxShadow,
          translate: role === 'self' ? '0 -2px' : undefined,
          transition: 'opacity .2s, translate .15s, box-shadow .2s, border-color .2s',
          ...(pulse ? { animation: 'plan-pulse 1.8s cubic-bezier(.42,0,.58,1) infinite' } : {}),
          ...(delivered ? { outline: '2px solid var(--color-cta)' } : {}),
        }}
        className={cx('flex items-center gap-1.5 rounded-[10px] border px-2 text-[11px] text-text')}
      >
        {room.isEntry && <LogIn size={11} className="shrink-0 text-blueprint" />}
        {edited && <Construction size={11} className="shrink-0 text-warn" />}
        {showLabel && <span className="truncate">{baseName(room.path)}</span>}
        {offPlan && <span className="ml-auto shrink-0 text-[9.5px] text-warn">{t('plan.offPlan')}</span>}
      </div>
    </div>
  );
});

const DOOR_ARROW = { n: ArrowUp, s: ArrowDown, e: ArrowRight, w: ArrowLeft } as const;
const DOOR_W = 128;
const DOOR_H = 34;

const DoorNode = memo(function DoorNode({ data }: NodeProps<Node<DoorData>>) {
  const { door, side, hue } = data;
  const t = useT();
  const [over, setOver] = useState(false);
  const Arrow = DOOR_ARROW[side];
  return (
    <div
      onMouseEnter={() => setOver(true)}
      onMouseLeave={() => setOver(false)}
      title={door.links?.length ? t('plan.goToLinked', { module: moduleLabel(door.module, t), n: door.links.length }) : t('plan.goTo', { module: moduleLabel(door.module, t) })}
      style={{
        height: DOOR_H,
        minWidth: DOOR_W,
        padding: '0 12px',
        fontSize: 12,
        color: hue,
        borderColor: hue,
        borderWidth: 2,
        backgroundColor: tint(hue, 16, 'var(--color-panel-solid)'),
        boxShadow: over ? `0 6px 18px rgb(0 0 0 / 0.45), 0 0 12px ${tint(hue, 40)}` : `0 0 8px ${tint(hue, 22)}`,
        translate: over ? '0 -2px' : undefined,
        transition: 'translate .15s, box-shadow .2s',
      }}
      className="flex items-center gap-1.5 rounded-full border"
    >
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <Arrow size={14} className="shrink-0" />
      <span className="font-medium">{moduleLabel(door.module, t)}</span>
      <span className="text-text-muted">· {door.out + door.in}</span>
      {door.edits ? <span className="text-warn">{t('plan.doorEdits', { n: door.edits })}</span> : null}
    </div>
  );
});

const WingNode = memo(function WingNode({ data }: NodeProps<Node<WingData>>) {
  return (
    <div
      style={{ width: data.w, height: data.h, borderColor: tint(data.hue, 55), backgroundColor: tint(data.hue, 6) }}
      className="rounded-[14px] border"
    >
      <p className="label-mono px-2 pt-1" style={{ color: data.hue }}>
        {data.label}
      </p>
    </div>
  );
});

const nodeTypes = { room: RoomNode, door: DoorNode, wing: WingNode };

/** Building plan (Fase 17b): the building seen from inside — rooms, wings, corridors and doors. */
export function BuildingPlan() {
  const tn = useBuildingTones();
  const t = useT();
  const plan = useHub((s) => s.plan);
  const planModule = useHub((s) => s.planModule);
  const planError = useHub((s) => s.planError);
  const history = useHub((s) => s.planHistory);
  const indexState = useHub((s) => s.codeIndex?.state);
  const send = useHub((s) => s.send);
  const openPlan = useHub((s) => s.openPlan);
  const backPlan = useHub((s) => s.backPlan);
  const closePlan = useHub((s) => s.closePlan);
  const clearPlanTask = useHub((s) => s.clearPlanTask);
  const building = useHub((s) => s.buildings.find((b) => b.module === s.planModule));
  const style = useHub((s) => s.planStyle);
  const setPlanStyle = useHub((s) => s.setPlanStyle);
  const floor = style === 'floor';
  const [showTests, setShowTests] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [created, setCreated] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  const [hovered, setHovered] = useState<string>();
  const [hover] = useState(createHover);
  const reduced = useMemo(prefersReducedMotion, []);
  // The module whose entrance has finished; any other module still plays it (reloads of the same one do not).
  const [settled, setSettled] = useState<string>();
  const entering = !reduced && !!plan && plan.module !== settled;

  useEffect(() => {
    setSelected(undefined);
    setCreated(false);
    setHovered(undefined);
    hover.set(undefined);
  }, [planModule, hover]);
  useEffect(() => setCreated(false), [selected]);
  useEffect(() => {
    if (!entering || !plan) return;
    const m = plan.module;
    const t = setTimeout(() => setSettled(m), ENTER_SPAN + ENTER_MS + 60);
    return () => clearTimeout(t);
  }, [entering, plan]);

  const rooms = useMemo(
    () => (plan ? (floor ? plan.rooms.slice(0, FLOOR_ROOMS) : plan.rooms).filter((r) => showTests || !r.isTest) : []),
    [plan, showTests, floor],
  );
  const layout = useMemo(() => {
    if (!plan || !floor) return undefined;
    const key = `${plan.module}|${plan.indexedAt ?? ''}|${showTests}|${rooms.length}|${plan.doors.map((d) => d.module).join(',')}`;
    const hit = layoutCache.get(key);
    if (hit) return hit;
    const l = layoutPlan({ rooms, corridors: plan.corridors, doors: plan.doors });
    cacheLayout(key, l);
    return l;
  }, [plan, rooms, showTests, floor]);

  const corridors = useMemo(() => {
    if (!plan) return [];
    const shown = new Set(rooms.map((r) => r.path));
    return plan.corridors.filter((c) => shown.has(c.from) && shown.has(c.to));
  }, [plan, rooms]);

  useEffect(() => {
    const adj = new Map<string, Set<string>>();
    const link = (a: string, b: string) => (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
    for (const c of corridors) {
      link(c.from, c.to);
      link(c.to, c.from);
    }
    hover.setAdj(adj);
  }, [corridors, hover]);

  const neighbors = useMemo(() => {
    const out = new Set<string>();
    const inn = new Set<string>();
    if (selected) {
      for (const c of corridors) {
        if (c.from === selected) out.add(c.to);
        if (c.to === selected) inn.add(c.from);
      }
    }
    return { out, inn };
  }, [corridors, selected]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return new Set(rooms.filter((r) => r.path.toLowerCase().includes(q) || r.symbols.some((s) => s.toLowerCase().includes(q))).map((r) => r.path));
  }, [rooms, query]);

  const delivered = useMemo(() => new Set(plan?.task?.delivered ?? []), [plan]);
  const edited = useMemo(() => new Set(plan?.task?.edited ?? []), [plan]);

  // Rank order drives both the entrance stagger and which labels survive a far zoom.
  const order = useMemo(() => {
    const byRank = [...rooms].sort((a, b) => b.rank - a.rank);
    return new Map(byRank.map((r, i) => [r.path, i]));
  }, [rooms]);

  const nodes = useMemo<Node[]>(() => {
    if (!plan || !layout) return [];
    const wingNodes: Node<WingData>[] = layout.wings.map((w) => ({
      id: `wing:${w.wing}`,
      type: 'wing',
      position: { x: w.x, y: w.y },
      data: { label: w.wing, w: w.w, h: w.h, hue: hueOf(w.wing) },
      selectable: false,
      draggable: false,
      zIndex: -1,
    }));
    const span = Math.max(rooms.length - 1, 1);
    const roomNodes: Node<RoomData>[] = rooms.flatMap((room) => {
      const box = layout.rooms[room.path];
      if (!box) return [];
      const state: RoomState = selected
        ? room.path === selected
          ? 'focus'
          : neighbors.out.has(room.path)
            ? 'out'
            : neighbors.inn.has(room.path)
              ? 'in'
              : 'dim'
        : matches && !matches.has(room.path)
          ? 'dim'
          : 'idle';
      const isEdited = edited.has(room.path);
      const rankIdx = order.get(room.path) ?? 0;
      return [
        {
          id: room.path,
          type: 'room',
          position: { x: box.x, y: box.y },
          draggable: false,
          data: {
            room,
            w: box.w,
            h: box.h,
            state,
            delivered: delivered.has(room.path),
            edited: isEdited,
            offPlan: isEdited && !!plan.task?.delivered && !delivered.has(room.path),
            hue: room.wing ? hueOf(room.wing) : undefined,
            landmark: rankIdx < KEY_LABELS || isEdited || !!matches?.has(room.path),
            enter: entering ? Math.round((rankIdx * ENTER_SPAN) / span) : undefined,
            pulse: isEdited && !reduced,
          },
        },
      ];
    });
    const doorNodes: Node<DoorData>[] = plan.doors.flatMap((door) => {
      const p = layout.doors[door.module];
      return p
        ? [{ id: `door:${door.module}`, type: 'door', position: { x: p.x - DOOR_W / 2, y: p.y - DOOR_H / 2 }, draggable: false, data: { door, side: p.side, hue: hueOf(door.module) } }]
        : [];
    });
    return [...wingNodes, ...roomNodes, ...doorNodes];
  }, [plan, layout, rooms, selected, neighbors, matches, delivered, edited, order, entering, reduced]);

  const edges = useMemo<Edge[]>(() => {
    if (!floor) return [];
    const focus = selected ?? hovered;
    return corridors.map((c) => {
      const hot = !!focus && (c.from === focus || c.to === focus);
      const strong = hot && !!selected;
      return {
        id: `${c.from}>${c.to}`,
        source: c.from,
        target: c.to,
        type: 'straight',
        animated: strong && !reduced,
        style: {
          strokeWidth: 1 + Math.min(c.weight, 4) * 0.5 + (strong ? 1 : 0),
          stroke: hot ? (c.from === focus ? BLUE : AMBER) : 'var(--color-line-strong)',
          opacity: hot ? (strong ? 1 : 0.75) : focus ? (selected ? 0.07 : 0.15) : 0.5,
          transition: 'opacity .2s, stroke .2s',
        },
      };
    });
  }, [corridors, selected, hovered, reduced, floor]);

  const selectedRoom = rooms.find((r) => r.path === selected);
  useEffect(() => {
    if (selected && !selectedRoom) setSelected(undefined);
  }, [selected, selectedRoom]);

  const ordered = useMemo(() => [...neighbors.out, ...neighbors.inn], [neighbors]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useHub.getState();
      if (e.defaultPrevented || st.paletteOpen || st.openTaskId || st.diffTaskId || st.arenaTaskId || st.doctorOpen) return;
      const el = e.target as HTMLElement | null;
      const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      if (e.key === 'Escape') {
        e.preventDefault();
        if (typing) (e.target as HTMLElement).blur();
        else if (selected) setSelected(undefined);
        else closePlan();
      } else if (e.key === '/' && !typing) {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (!typing && selected && ordered.length && e.key.startsWith('Arrow')) {
        e.preventDefault();
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
        const i = ordered.indexOf(selected);
        setSelected(ordered[(i + step + ordered.length) % ordered.length]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, ordered, closePlan]);

  const refetch = () => {
    const taskId = useHub.getState().planTaskId;
    if (planModule) send({ c: 'codeGraph.plan', module: planModule, ...(taskId ? { taskId } : {}) });
  };

  const navHeader = (
    <Glass className="absolute left-5 top-5 z-20 flex items-center gap-2 p-2">
      {history.length > 0 && (
        <button type="button" aria-label={t('plan.back')} onClick={backPlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
          <ArrowLeft size={14} />
        </button>
      )}
      <span className="px-1 text-[12px] text-text-muted">{planModule}</span>
      <button type="button" aria-label={t('plan.backToCity')} title={t('plan.backToCity')} onClick={closePlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
        <X size={14} />
      </button>
    </Glass>
  );

  if (planError) {
    return (
      <div className="relative grid h-full place-items-center text-center text-[13px] text-text-muted">
        {navHeader}
        <div className="flex flex-col items-center gap-3">
          <p>{t('plan.drawFailed')}</p>
          <Pill onClick={refetch}>
            <RotateCcw size={13} /> {t('common.retry')}
          </Pill>
        </div>
      </div>
    );
  }
  if (!plan || (floor && !layout)) {
    return (
      <div className="relative grid h-full place-items-center text-[13px] text-text-muted">
        {navHeader}
        {t('plan.drawing')}
      </div>
    );
  }
  if (!plan.rooms.length) {
    return (
      <div className="relative grid h-full place-items-center text-center text-[13px] text-text-muted">
        {navHeader}
        <div className="flex flex-col items-center gap-3">
          <p>{indexState === 'indexing' ? t('plan.drawing') : t('plan.noPlan')}</p>
          {indexState !== 'indexing' && (
            <Pill onClick={() => send({ c: 'codeGraph.reindex' })}>
              <RotateCcw size={13} /> {t('plan.reindex')}
            </Pill>
          )}
        </div>
      </div>
    );
  }

  const task = plan.task;
  const shownRooms = floor ? Math.min(plan.rooms.length, FLOOR_ROOMS) : plan.rooms.length;
  const roomPaths = new Set(plan.rooms.map((r) => r.path));
  const deliveredHere = task?.delivered ? task.delivered.filter((p) => roomPaths.has(p)).length : 0;
  const provider = building?.activeAgents[0]?.provider;
  const buildingColor = provider ? providerColor[provider] : tn.building;
  return (
    <div className="relative h-full w-full">
      <style>{PLAN_CSS}</style>
      {!floor && (
        <Suspense fallback={null}>
          <Constellation
            module={plan.module}
            rooms={rooms}
            corridors={corridors}
            doors={plan.doors}
            selected={selected}
            neighbors={neighbors}
            matches={matches}
            edited={edited}
            delivered={delivered}
            reduced={reduced}
            onSelect={setSelected}
            onDoor={(m) => openPlan(m, { viaDoor: true })}
          />
        </Suspense>
      )}
      {floor && (
        <HoverCtx.Provider value={hover}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            fitView
            minZoom={0.2}
            maxZoom={2}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
            onNodeClick={(_, n) => {
              if (n.type === 'room') setSelected(n.id === selected ? undefined : n.id);
              else if (n.type === 'door') openPlan((n.data as DoorData).door.module, { viaDoor: true });
            }}
            onPaneClick={() => setSelected(undefined)}
            onNodeMouseEnter={(_, n) => {
              if (n.type !== 'room') return;
              hover.set(n.id);
              setHovered(n.id);
            }}
            onNodeMouseLeave={() => {
              hover.set(undefined);
              setHovered(undefined);
            }}
          >
            <Background variant={BackgroundVariant.Lines} gap={28} color="rgba(105,179,242,0.07)" />
          </ReactFlow>
        </HoverCtx.Provider>
      )}

      <Glass className="absolute left-5 top-5 z-20 flex w-[300px] flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" aria-label={t('plan.back')} onClick={backPlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
              <ArrowLeft size={14} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="label-mono">{t('plan.title')}</p>
            <h3 className="truncate text-[15px] text-blueprint" style={{ borderLeft: `3px solid ${buildingColor}`, paddingLeft: 6 }}>
              {moduleLabel(plan.module, t)}
            </h3>
          </div>
          <button type="button" aria-label={t('plan.backToCity')} onClick={closePlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={14} />
          </button>
        </div>
        <p className="text-[11px] text-text-muted">
          {t('plan.summary', { rooms: rooms.length, corridors: corridors.length, ago: ago(plan.indexedAt) })}
        </p>
        {plan.totalFiles > shownRooms && (
          <p className="text-[11px] text-warn">
            {t('plan.showing', { shown: shownRooms, total: plan.totalFiles })}
          </p>
        )}
        {!floor && rooms.length > OVERVIEW_ROOMS && (
          <p className="text-[11px] text-text-muted">{t('plan.overview', { n: OVERVIEW_ROOMS })}</p>
        )}
        <div role="radiogroup" aria-label={t('plan.styleLabel')} className="flex h-8 items-center gap-0.5 rounded-full border border-line p-0.5">
          {STYLES.map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={style === id}
              onClick={() => setPlanStyle(id)}
              className="h-full flex-1 rounded-full text-[12px]"
              style={{
                background: style === id ? 'var(--color-glass-hover)' : 'transparent',
                color: style === id ? 'var(--color-text)' : 'var(--color-text-muted)',
                boxShadow: style === id ? 'inset 0 0 0 1px var(--color-line-strong)' : 'none',
              }}
            >
              {t(label)}
            </button>
          ))}
        </div>
        <label className="flex h-8 items-center gap-2 rounded-full border border-line px-3">
          <Search size={13} className="text-text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('plan.searchPlaceholder')}
            aria-label={t('plan.searchLabel')}
            className="min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none"
          />
        </label>
        <Toggle checked={showTests} label={t('plan.showTests')} onChange={setShowTests} />
      </Glass>

      {task && (
        <div className="absolute left-1/2 top-5 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-cta bg-panel-solid px-3.5 py-1.5 text-[12px] text-text">
          <span className="max-w-[240px] truncate">{t('plan.taskLabel', { title: task.title })}</span>
          <span className="text-text-muted">
            · {task.delivered ? t('plan.taskDelivered', { n: deliveredHere }) : t('plan.taskNoData')} · {t('plan.taskEdits', { n: task.edited.length })}
          </span>
          <button type="button" aria-label={t('plan.clearTask')} onClick={clearPlanTask} className="rounded-full p-0.5 text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={13} />
          </button>
        </div>
      )}

      {selectedRoom && (
        <Glass className="absolute bottom-5 right-5 top-5 z-20 flex w-[310px] flex-col gap-3 overflow-y-auto p-4">
          <div>
            <p className="label-mono">{t('plan.room')}</p>
            <h3 className="mt-0.5 break-all text-[13px] text-text">{selectedRoom.path}</h3>
          </div>
          {selectedRoom.symbols.length > 0 && <p className="text-[12px] text-text-muted">{selectedRoom.symbols.join(', ')}</p>}
          {selectedRoom.doc && <p className="text-[12px] text-text">{selectedRoom.doc}</p>}
          {(
            [
              ['plan.imports', [...neighbors.out]],
              ['plan.importedBy', [...neighbors.inn]],
            ] as const
          ).map(([label, list]) => (
            <div key={label}>
              <p className="label-mono">{t(label)}</p>
              {list.length ? (
                <ul className="mt-1 flex flex-col">
                  {list.map((p) => (
                    <li key={p}>
                      <button type="button" onClick={() => setSelected(p)} className="w-full truncate rounded-[8px] px-1.5 py-1 text-left text-[12px] text-text hover:bg-glass-hover" title={p}>
                        {baseName(p)}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-[12px] text-text-muted">—</p>
              )}
            </div>
          ))}
          <div className="mt-auto flex flex-col gap-2">
            <Pill onClick={() => void navigator.clipboard?.writeText(selectedRoom.path)}>
              <Copy size={13} /> {t('plan.copyPath')}
            </Pill>
            <Pill
              onClick={() => {
                send({ c: 'task.create', title: t('plan.reviewTitle', { name: baseName(selectedRoom.path) }), description: t('plan.fileDesc', { path: selectedRoom.path }), module: plan.module });
                setCreated(true);
              }}
            >
              <Plus size={13} /> {created ? t('plan.taskCreated') : t('plan.newTaskOnFile')}
            </Pill>
          </div>
        </Glass>
      )}
    </div>
  );
}
