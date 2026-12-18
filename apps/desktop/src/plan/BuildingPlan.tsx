import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { ArrowLeft, Construction, Copy, LogIn, Plus, RotateCcw, Search, X } from 'lucide-react';
import { layoutPlan, type PlanLayout } from '@hub/city/plan-layout';
import type { BuildingPlan as Plan, PlanDoor, PlanRoom } from '@hub/shared';
import { color, providerColor } from '@hub/ui';
import { Glass, Pill, Toggle, cx } from '../components/primitives';
import { useHub } from '../state/store';

type RoomState = 'idle' | 'focus' | 'out' | 'in' | 'dim';
type RoomData = { room: PlanRoom; w: number; h: number; state: RoomState; delivered: boolean; edited: boolean; offPlan: boolean };
type DoorData = { door: PlanDoor; side: string };
type WingData = { label: string; w: number; h: number };

const layoutCache = new Map<string, PlanLayout>();
const CACHE_MAX = 20;
function cacheLayout(key: string, l: PlanLayout) {
  if (layoutCache.size >= CACHE_MAX) layoutCache.delete(layoutCache.keys().next().value as string);
  layoutCache.set(key, l);
}
const STRIPES = 'repeating-linear-gradient(45deg, rgba(255,255,255,.07) 0 6px, transparent 6px 12px)';
const CENTER = { left: '50%', top: '50%', opacity: 0 } as const;

function baseName(p: string): string {
  return p.split('/').at(-1) ?? p;
}

function ago(iso?: string): string {
  if (!iso) return '—';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (m < 1) return 'hace un momento';
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `hace ${h} h` : `hace ${Math.round(h / 24)} d`;
}

const RoomNode = memo(function RoomNode({ data }: NodeProps<Node<RoomData>>) {
  const { room, w, h, state, delivered, edited, offPlan } = data;
  return (
    <div
      title={room.path}
      style={{
        width: w,
        height: h,
        ...(edited ? { backgroundImage: STRIPES } : {}),
        borderColor: state === 'focus' ? 'var(--color-text)' : state === 'out' ? 'var(--color-cta)' : state === 'in' || room.loadBearing ? 'var(--color-blueprint)' : 'var(--color-line)',
        borderWidth: state === 'focus' || room.loadBearing ? 2 : 1,
        opacity: state === 'dim' ? 0.3 : room.isTest && state !== 'focus' ? 0.6 : 1,
        ...(delivered ? { outline: '2px solid var(--color-cta)' } : {}),
      }}
      className={cx(
        'flex items-center gap-1.5 rounded-[10px] border bg-panel-solid px-2 text-[11px] text-text transition-opacity',
      )}
    >
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} style={CENTER} isConnectable={false} />
      {room.isEntry && <LogIn size={11} className="shrink-0 text-blueprint" />}
      {edited && <Construction size={11} className="shrink-0 text-warn" />}
      <span className="truncate">{baseName(room.path)}</span>
      {offPlan && <span className="ml-auto shrink-0 text-[9.5px] text-warn">fuera del plano</span>}
    </div>
  );
});

const DoorNode = memo(function DoorNode({ data }: NodeProps<Node<DoorData>>) {
  const { door } = data;
  return (
    <div className="flex h-7 items-center gap-1 rounded-full border border-blueprint bg-panel-solid px-2.5 text-[10.5px] text-blueprint">
      <Handle type="target" position={Position.Top} style={CENTER} isConnectable={false} />
      <span className="font-medium">{door.module}</span>
      <span className="text-text-muted">· {door.out + door.in}</span>
      {door.edits ? <span className="text-warn">· {door.edits} obras</span> : null}
    </div>
  );
});

const WingNode = memo(function WingNode({ data }: NodeProps<Node<WingData>>) {
  return (
    <div style={{ width: data.w, height: data.h }} className="rounded-[14px] border border-line">
      <p className="label-mono px-2 pt-1">{data.label}</p>
    </div>
  );
});

const nodeTypes = { room: RoomNode, door: DoorNode, wing: WingNode };

/** Building plan (Fase 17b): the building seen from inside — rooms, wings, corridors and doors. */
export function BuildingPlan() {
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
  const [showTests, setShowTests] = useState(false);
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const [created, setCreated] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSelected(undefined);
    setCreated(false);
  }, [planModule]);
  useEffect(() => setCreated(false), [selected]);

  const rooms = useMemo(() => (plan ? plan.rooms.filter((r) => showTests || !r.isTest) : []), [plan, showTests]);
  const layout = useMemo(() => {
    if (!plan) return undefined;
    const key = `${plan.module}|${plan.indexedAt ?? ''}|${showTests}|${plan.rooms.length}|${plan.doors.map((d) => d.module).join(',')}`;
    const hit = layoutCache.get(key);
    if (hit) return hit;
    const l = layoutPlan({ rooms, corridors: plan.corridors, doors: plan.doors });
    cacheLayout(key, l);
    return l;
  }, [plan, rooms, showTests]);

  const neighbors = useMemo(() => {
    const out = new Set<string>();
    const inn = new Set<string>();
    if (plan && selected) {
      const shown = new Set(rooms.map((r) => r.path));
      for (const c of plan.corridors) {
        if (!shown.has(c.from) || !shown.has(c.to)) continue;
        if (c.from === selected) out.add(c.to);
        if (c.to === selected) inn.add(c.from);
      }
    }
    return { out, inn };
  }, [plan, rooms, selected]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return undefined;
    return new Set(rooms.filter((r) => r.path.toLowerCase().includes(q) || r.symbols.some((s) => s.toLowerCase().includes(q))).map((r) => r.path));
  }, [rooms, query]);

  const delivered = useMemo(() => new Set(plan?.task?.delivered ?? []), [plan]);
  const edited = useMemo(() => new Set(plan?.task?.edited ?? []), [plan]);

  const nodes = useMemo<Node[]>(() => {
    if (!plan || !layout) return [];
    const wingNodes: Node<WingData>[] = layout.wings.map((w) => ({
      id: `wing:${w.wing}`,
      type: 'wing',
      position: { x: w.x, y: w.y },
      data: { label: w.wing, w: w.w, h: w.h },
      selectable: false,
      draggable: false,
      zIndex: -1,
    }));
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
      return [
        {
          id: room.path,
          type: 'room',
          position: { x: box.x, y: box.y },
          draggable: false,
          data: { room, w: box.w, h: box.h, state, delivered: delivered.has(room.path), edited: isEdited, offPlan: isEdited && !!plan.task?.delivered && !delivered.has(room.path) },
        },
      ];
    });
    const doorNodes: Node<DoorData>[] = plan.doors.flatMap((door) => {
      const p = layout.doors[door.module];
      return p ? [{ id: `door:${door.module}`, type: 'door', position: { x: p.x - 50, y: p.y - 14 }, draggable: false, data: { door, side: p.side } }] : [];
    });
    return [...wingNodes, ...roomNodes, ...doorNodes];
  }, [plan, layout, rooms, selected, neighbors, matches, delivered, edited]);

  const edges = useMemo<Edge[]>(() => {
    if (!plan) return [];
    const shown = new Set(rooms.map((r) => r.path));
    return plan.corridors
      .filter((c) => shown.has(c.from) && shown.has(c.to))
      .map((c) => {
        const hot = selected && (c.from === selected || c.to === selected);
        return {
          id: `${c.from}>${c.to}`,
          source: c.from,
          target: c.to,
          type: 'straight',
          style: {
            strokeWidth: 1 + Math.min(c.weight, 4) * 0.5,
            stroke: hot ? (c.from === selected ? 'var(--color-cta)' : 'var(--color-blueprint)') : 'var(--color-line)',
            opacity: selected && !hot ? 0.2 : 0.8,
          },
        };
      });
  }, [plan, rooms, selected]);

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
        <button type="button" aria-label="Volver" onClick={backPlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
          <ArrowLeft size={14} />
        </button>
      )}
      <span className="px-1 text-[12px] text-text-muted">{planModule}</span>
      <button type="button" aria-label="Volver a la ciudad" title="Volver a la ciudad" onClick={closePlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
        <X size={14} />
      </button>
    </Glass>
  );

  if (planError) {
    return (
      <div className="relative grid h-full place-items-center text-center text-[13px] text-text-muted">
        {navHeader}
        <div className="flex flex-col items-center gap-3">
          <p>No se pudo dibujar el plano.</p>
          <Pill onClick={refetch}>
            <RotateCcw size={13} /> Reintentar
          </Pill>
        </div>
      </div>
    );
  }
  if (!plan || !layout) {
    return (
      <div className="relative grid h-full place-items-center text-[13px] text-text-muted">
        {navHeader}
        Dibujando el plano…
      </div>
    );
  }
  if (!plan.rooms.length) {
    return (
      <div className="relative grid h-full place-items-center text-center text-[13px] text-text-muted">
        {navHeader}
        <div className="flex flex-col items-center gap-3">
          <p>{indexState === 'indexing' ? 'Dibujando el plano…' : `Este edificio aún no tiene plano.`}</p>
          {indexState !== 'indexing' && (
            <Pill onClick={() => send({ c: 'codeGraph.reindex' })}>
              <RotateCcw size={13} /> Reindexar
            </Pill>
          )}
        </div>
      </div>
    );
  }

  const task = plan.task;
  const roomPaths = new Set(plan.rooms.map((r) => r.path));
  const deliveredHere = task?.delivered ? task.delivered.filter((p) => roomPaths.has(p)).length : 0;
  const provider = building?.activeAgents[0]?.provider;
  const buildingColor = provider ? providerColor[provider] : color.clayTop;
  return (
    <div className="relative h-full w-full">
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
      >
        <Background variant={BackgroundVariant.Lines} gap={28} color="rgba(105,179,242,0.07)" />
      </ReactFlow>

      <Glass className="absolute left-5 top-5 z-20 flex w-[300px] flex-col gap-2 p-3">
        <div className="flex items-center gap-2">
          {history.length > 0 && (
            <button type="button" aria-label="Volver" onClick={backPlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
              <ArrowLeft size={14} />
            </button>
          )}
          <div className="min-w-0 flex-1">
            <p className="label-mono">Plano</p>
            <h3 className="truncate text-[15px] text-blueprint" style={{ borderLeft: `3px solid ${buildingColor}`, paddingLeft: 6 }}>
              {plan.module}
            </h3>
          </div>
          <button type="button" aria-label="Volver a la ciudad" onClick={closePlan} className="grid h-7 w-7 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={14} />
          </button>
        </div>
        <p className="text-[11px] text-text-muted">
          {rooms.length} salas · {edges.length} pasillos · indexado {ago(plan.indexedAt)}
        </p>
        {plan.totalFiles > plan.rooms.length && (
          <p className="text-[11px] text-warn">
            Mostrando las {plan.rooms.length} salas más importantes de {plan.totalFiles}.
          </p>
        )}
        <label className="flex h-8 items-center gap-2 rounded-full border border-line px-3">
          <Search size={13} className="text-text-muted" />
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar sala o símbolo ( / )"
            aria-label="Buscar en el plano"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-text outline-none"
          />
        </label>
        <Toggle checked={showTests} label="Mostrar tests" onChange={setShowTests} />
      </Glass>

      {task && (
        <div className="absolute left-1/2 top-5 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-cta bg-panel-solid px-3.5 py-1.5 text-[12px] text-text">
          <span className="max-w-[240px] truncate">Tarea: «{task.title}»</span>
          <span className="text-text-muted">
            · {task.delivered ? `${deliveredHere} archivos en el plano` : 'sin datos del plano entregado'} · {task.edited.length} obras
          </span>
          <button type="button" aria-label="Quitar resaltado de la tarea" onClick={clearPlanTask} className="rounded-full p-0.5 text-text-muted hover:bg-glass-hover hover:text-text">
            <X size={13} />
          </button>
        </div>
      )}

      {selectedRoom && (
        <Glass className="absolute bottom-5 right-5 top-5 z-20 flex w-[310px] flex-col gap-3 overflow-y-auto p-4">
          <div>
            <p className="label-mono">Sala</p>
            <h3 className="mt-0.5 break-all text-[13px] text-text">{selectedRoom.path}</h3>
          </div>
          {selectedRoom.symbols.length > 0 && <p className="text-[12px] text-text-muted">{selectedRoom.symbols.join(', ')}</p>}
          {selectedRoom.doc && <p className="text-[12px] text-text">{selectedRoom.doc}</p>}
          {(
            [
              ['Importa', [...neighbors.out]],
              ['Lo importan', [...neighbors.inn]],
            ] as const
          ).map(([label, list]) => (
            <div key={label}>
              <p className="label-mono">{label}</p>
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
              <Copy size={13} /> Copiar ruta
            </Pill>
            <Pill
              onClick={() => {
                send({ c: 'task.create', title: `Revisar ${baseName(selectedRoom.path)}`, description: `Archivo: ${selectedRoom.path}`, module: plan.module });
                setCreated(true);
              }}
            >
              <Plus size={13} /> {created ? 'Tarea creada' : 'Nueva tarea sobre este archivo'}
            </Pill>
          </div>
        </Glass>
      )}
    </div>
  );
}
