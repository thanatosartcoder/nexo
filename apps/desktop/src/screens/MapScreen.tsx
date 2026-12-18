import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowLeft,
  BrainCircuit,
  Check,
  ChevronRight,
  Code2,
  FileCode2,
  GitBranch,
  Layers,
  LayoutGrid,
  Loader2,
  LocateFixed,
  Map as MapIcon,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Radar,
  RotateCcw,
  RotateCw,
  Search,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { color } from '@hub/ui';
import { City } from '../city/City';
import { roleLabel } from '../city/BuildingMesh';
import { Minimap, type CameraViewport, type CityLayer } from '../city/Minimap';
import { LanguageBar } from '../components/LanguageBar';
import { TaskList } from '../components/TaskList';
import { Glass, Pill, cx } from '../components/primitives';
import { useHub } from '../state/store';
import { fmt } from '../i18n';

const BuildingPlan = lazy(() => import('../plan/BuildingPlan').then((m) => ({ default: m.BuildingPlan })));

const LAYERS: { id: CityLayer; label: string; desc: string }[] = [
  { id: 'normal', label: 'Normal', desc: 'Arcilla + proveedor trabajando' },
  { id: 'churn', label: 'Calor · 30 d', desc: 'Commits recientes por módulo' },
  { id: 'untested', label: 'Sin tests', desc: 'Proporción de archivos de test' },
  { id: 'complexity', label: 'Tamaño / LOC', desc: 'Densidad de líneas de código' },
  { id: 'failures', label: 'Fallos de agentes', desc: 'Tasa de error en ejecuciones' },
];

/** Compact GitHub-style language bar for the active repository (Plan 4, Fase 10.1). */
function RepoLanguagesPill() {
  const langs = useHub((s) => s.repoLanguages);
  const projectName = useHub((s) => s.projectName);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!langs.length) return null;
  const top = langs.slice(0, 2);
  const totalLoc = langs.reduce((n, l) => n + l.loc, 0);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Composición de lenguajes del repositorio"
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'glass inline-flex h-10 items-center gap-2.5 rounded-full px-3.5 text-xs transition-colors hover:bg-glass-hover',
          open && 'border-cta/60 bg-cta/12',
        )}
      >
        <span className="flex h-2 w-14 overflow-hidden rounded-full bg-surface-raised" aria-hidden>
          {langs.map((l) => (
            <span key={l.name} style={{ width: `${Math.max(l.pct, 2)}%`, backgroundColor: l.color }} />
          ))}
        </span>
        <span className="flex items-center gap-2">
          {top.map((l) => (
            <span key={l.name} className="inline-flex items-center gap-1 text-text-2">
              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: l.color }} />
              <span>{l.name}</span>
              <span className="font-mono text-[10.5px] text-text-muted">{Math.round(l.pct)}%</span>
            </span>
          ))}
        </span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Lenguajes del repositorio"
          className="absolute left-0 top-[calc(100%+8px)] z-40 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <span className="label-mono inline-flex items-center gap-1.5">
              <Code2 size={12} /> Lenguajes · {projectName || 'Repo'}
            </span>
            <span className="font-mono text-[10.5px] text-text-muted">{fmt.number(totalLoc)} L</span>
          </div>
          <LanguageBar languages={langs} />
        </div>
      )}
    </div>
  );
}

function BreadcrumbBar() {
  const scope = useHub((s) => s.cityScope);
  const enterCity = useHub((s) => s.enterCity);
  if (!scope.length) return null;

  return (
    <nav
      aria-label="Ubicación en la ciudad"
      className="glass flex max-w-full items-center gap-1 overflow-x-auto rounded-full px-2.5 py-1.5 text-xs"
    >
      <button
        type="button"
        onClick={() => enterCity(scope.slice(0, -1))}
        title="Subir un nivel (Backspace)"
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
      >
        <ArrowLeft size={14} />
      </button>
      <button
        type="button"
        onClick={() => enterCity([])}
        className="shrink-0 rounded-full px-2 py-1 text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
      >
        Ciudad
      </button>
      {scope.map((seg, i) => {
        const last = i === scope.length - 1;
        return (
          <span key={`${i}:${seg}`} className="flex shrink-0 items-center gap-1">
            <ChevronRight size={13} className="text-text-muted" />
            {last ? (
              <span className="rounded-full bg-cta/15 px-2.5 py-1 font-medium text-text">{seg}</span>
            ) : (
              <button
                type="button"
                onClick={() => enterCity(scope.slice(0, i + 1))}
                className="rounded-full px-2 py-1 text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
              >
                {seg}
              </button>
            )}
          </span>
        );
      })}
    </nav>
  );
}

function FlowPanel() {
  const workflow = useHub((s) => s.workflow);
  const selectModule = useHub((s) => s.selectModule);
  const hasTopBar = useHub((s) => s.cityScope.length > 0 || s.repoLanguages.length > 0 || Boolean(s.cityImpact));
  if (!workflow) return null;
  return (
    <Glass className={cx('absolute left-5 w-[260px] p-4', hasTopBar ? 'top-[76px]' : 'top-5')}>
      <p className="label-mono">Flujo · {workflow.name}</p>
      <h3 className="mt-1.5 text-[15px] font-light text-text">
        Aplicar flujo a{' '}
        <button type="button" className="font-normal text-gemini underline-offset-4 hover:underline" onClick={() => selectModule(workflow.module)}>
          {workflow.module}
        </button>
      </h3>
      <ol className="mt-3 space-y-1">
        {workflow.steps.map((s, i) => (
          <li
            key={i}
            className={cx(
              'flex h-8 items-center gap-2.5 text-[13px]',
              s.state === 'done' && 'text-gemini',
              s.state === 'active' && 'text-text',
              s.state === 'pending' && 'text-text-muted',
            )}
          >
            <span className="grid h-4 w-4 place-items-center" aria-hidden>
              {s.state === 'done' ? (
                <Check size={14} />
              ) : s.state === 'active' ? (
                <span className="h-2 w-2 animate-pulse rounded-full bg-text" />
              ) : (
                <span className="h-2 w-2 rounded-full border border-text-muted" />
              )}
            </span>
            <span className={cx(s.state === 'active' && 'font-medium')}>{roleLabel(s.role)}</span>
            {s.model && <span className="font-mono text-[11px] text-text-muted">· {s.model.label.replace(/^(Claude|Gemini 4) /, '')}</span>}
            <span className="sr-only">{s.state === 'done' ? 'hecho' : s.state === 'active' ? 'en curso' : s.state === 'waiting_approval' ? 'espera aprobación' : 'pendiente'}</span>
          </li>
        ))}
      </ol>
    </Glass>
  );
}

/** Facts, files and per-module memory about the selected building (SPEC §10.1, Fase 8.3, Plan 3). */
function BuildingCard() {
  const selected = useHub((s) => s.selectedModule);
  const b = useHub((s) => s.buildings.find((x) => x.module === s.selectedModule));
  const cityScope = useHub((s) => s.cityScope);
  const enterCity = useHub((s) => s.enterCity);
  const roads = useHub((s) => s.roads);
  const tasks = useHub((s) => s.tasks);
  const memoryEntries = useHub((s) => s.memoryEntries);
  const live = useHub((s) => s.mode === 'live');
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const openMemory = useHub((s) => s.openMemory);
  const openPlan = useHub((s) => s.openPlan);
  const [tab, setTab] = useState<'summary' | 'files' | 'memory'>('summary');
  const [quickTask, setQuickTask] = useState('');

  useEffect(() => {
    if (tab === 'memory' && selected && live) {
      send({ c: 'memory.list', module: selected, ...(b?.paths?.length ? { paths: b.paths } : {}) });
    }
  }, [tab, selected, b?.paths, live, send]);

  if (!selected || !b) return null;

  const inside = cityScope.length > 0;
  const deps = roads.filter((r) => r.from === b.module || r.to === b.module).map((r) => (r.from === b.module ? r.to : r.from));
  const outDeps = (b.externalDeps ?? []).filter((d) => d.direction === 'out').slice(0, 4);
  const inDeps = (b.externalDeps ?? []).filter((d) => d.direction === 'in').slice(0, 4);
  const totalTypedFiles = (b.codeFiles ?? 0) + (b.testFiles ?? 0);
  const rows: [string, string][] = [
    ['Líneas de código', b.loc !== undefined ? fmt.number(b.loc) : '—'],
    ['Archivos', b.files !== undefined ? String(b.files) : '—'],
    ...(totalTypedFiles > 0
      ? ([['Tests', b.testFiles ? `${b.testFiles} / ${totalTypedFiles} arch` : 'Sin tests']] as [string, string][])
      : []),
    ['Commits en 30 días', String(b.churn30d)],
    ...(!inside ? ([['Pisos ganados', String(b.floorsEarned)]] as [string, string][]) : []),
  ];
  const modTasks = tasks.filter((t) => t.module === b.module || (inside && t.module === cityScope[0])).slice(-5).reverse();
  const modMemory = memoryEntries
    .filter((e) => e.source === 'decision' || e.source === 'handoff' || e.source === 'note' || e.source === 'doc')
    .slice(0, 8);
  const topFiles = b.topFiles ?? [];
  const shortenFile = (p: string) => {
    const parts = p.split('/');
    return parts.length > 3 ? `…/${parts.slice(-3).join('/')}` : p;
  };

  return (
    <Glass className="absolute bottom-20 right-5 flex max-h-[460px] w-[310px] flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="label-mono">{inside ? 'Sub-módulo' : 'Módulo'}</p>
          <h3 className="mt-0.5 truncate text-[15px] text-text" title={b.module}>
            {b.module}
          </h3>
        </div>
        <div role="tablist" aria-label="Vista del módulo" className="flex shrink-0 gap-1">
          {(
            [
              ['summary', 'Resumen'],
              ['files', 'Archivos'],
              ['memory', 'Memoria'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cx(
                'h-7 rounded-full px-2.5 text-[11px] transition-colors',
                tab === id ? 'bg-cta text-cta-text' : 'text-text-muted hover:bg-glass-hover hover:text-text',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'summary' && (
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          {live && (
            <button
              type="button"
              onClick={() => openPlan(cityScope[0] ?? b.module)}
              className="flex h-9 w-full items-center gap-2 rounded-[12px] border border-blueprint/50 px-3 text-left text-[13px] font-medium text-text transition-colors hover:bg-glass-hover"
            >
              <LayoutGrid size={15} className="text-blueprint" />
              Plano
            </button>
          )}
          {b.hasChildren && live && (
            <button
              type="button"
              onClick={() => enterCity([...cityScope, b.module])}
              className="flex h-9 w-full items-center justify-between rounded-[12px] border border-cta/50 bg-cta/12 px-3 text-left text-[13px] font-medium text-text transition-colors hover:bg-cta/20"
            >
              <span className="inline-flex items-center gap-2">
                <ArrowDownRight size={15} className="text-cta" />
                Entrar ({b.childCount} submódulo{b.childCount === 1 ? '' : 's'})
              </span>
              <span className="font-mono text-[10px] text-text-muted">Enter</span>
            </button>
          )}
          <dl className="space-y-1 text-[13px]">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-3">
                <dt className="text-text-muted">{k}</dt>
                <dd className={cx('font-mono', v === 'Sin tests' ? 'text-warning' : 'text-text-2')}>{v}</dd>
              </div>
            ))}
          </dl>
          {b.languages && b.languages.length > 0 && (
            <div className="border-t border-line pt-2.5">
              <p className="label-mono mb-1.5">Lenguajes</p>
              <LanguageBar languages={b.languages} />
            </div>
          )}
          {b.paths && b.paths.length > 0 && (
            <p className="truncate font-mono text-[11px] text-text-muted" title={b.paths.join(', ')}>
              {b.paths.length <= 2 ? b.paths.join(' · ') : `${b.paths.slice(0, 2).join(' · ')} +${b.paths.length - 2}`}
            </p>
          )}
          {deps.length > 0 && <p className="text-xs text-text-muted">Conectado con {deps.join(', ')}</p>}
          {outDeps.length > 0 && (
            <p className="text-xs text-text-muted">
              Usa fuera: {outDeps.map((d) => `${d.module} (${d.weight})`).join(', ')}
            </p>
          )}
          {inDeps.length > 0 && (
            <p className="text-xs text-text-muted">
              Usado por: {inDeps.map((d) => `${d.module} (${d.weight})`).join(', ')}
            </p>
          )}
        </div>
      )}

      {tab === 'files' && (
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-2.5 overflow-hidden text-[12px]">
          {topFiles.length === 0 ? (
            <p className="text-text-muted">Sin archivos de código registrados en este módulo.</p>
          ) : (
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5">
              {topFiles.map((f) => (
                <li
                  key={f.path}
                  title={f.path}
                  className="flex items-center justify-between gap-2 rounded-[9px] border border-line/60 px-2.5 py-1.5"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <FileCode2 size={12} className="shrink-0 text-text-muted" />
                    <span className="truncate font-mono text-[11px] text-text-2">{shortenFile(f.path)}</span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-text-muted">
                    {f.loc}L{f.churn30d > 0 ? ` · ${f.churn30d}c` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {live && (
            <form
              className="flex items-center gap-1.5 pt-1"
              onSubmit={(e) => {
                e.preventDefault();
                const title = quickTask.trim();
                if (!title) return;
                const scopeLabel = [...cityScope, b.module].join('/');
                const desc = b.paths?.length ? `Módulo: ${scopeLabel}\nRutas: ${b.paths.join(', ')}` : `Módulo: ${scopeLabel}`;
                send({ c: 'task.create', title, description: desc, module: cityScope[0] ?? b.module });
                setQuickTask('');
              }}
            >
              <input
                value={quickTask}
                onChange={(e) => setQuickTask(e.target.value)}
                placeholder={`Nueva tarea en ${b.module}…`}
                className="h-8 min-w-0 flex-1 rounded-full border border-line-strong bg-glass px-3 text-xs text-text placeholder:text-text-muted focus:border-cta focus:outline-none"
              />
              <button
                type="submit"
                title="Crear tarea en este módulo"
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-cta text-cta-text hover:opacity-90"
              >
                <Plus size={14} />
              </button>
            </form>
          )}
        </div>
      )}

      {tab === 'memory' && (
        <div className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto text-[12px]">
          <div>
            <p className="label-mono mb-1">Decisiones y traspasos</p>
            {modMemory.length === 0 ? (
              <p className="text-text-muted">Sin decisiones ni traspasos todavía.</p>
            ) : (
              <ul className="space-y-1">
                {modMemory.map((m) => (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => openMemory({ module: inside ? cityScope[0] : b.module, entryId: m.id })}
                      className="w-full rounded-[10px] border border-line/70 px-2.5 py-1.5 text-left transition-colors hover:border-line-strong hover:bg-glass"
                    >
                      <span className="label-mono text-[10px] text-gold">
                        {m.source === 'decision'
                          ? 'Decisión'
                          : m.source === 'handoff'
                            ? 'Traspaso'
                            : m.source === 'doc'
                              ? 'Doc'
                              : 'Nota'}
                      </span>
                      <p className="truncate text-text">{m.title}</p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {modTasks.length > 0 && (
            <div>
              <p className="label-mono mb-1">Tareas recientes</p>
              <ul className="space-y-1">
                {modTasks.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => openTask(t.id)}
                      className="w-full truncate rounded-[8px] px-2 py-1 text-left text-text-2 hover:bg-glass hover:text-text"
                    >
                      {t.title}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <Pill className="mt-auto h-8 w-full justify-center text-[12px]" onClick={() => openMemory({ module: inside ? cityScope[0] : b.module })}>
            <BrainCircuit size={13} /> Abrir en Context Hub
          </Pill>
        </div>
      )}
    </Glass>
  );
}

function Legend({ layer, impactActive }: { layer: CityLayer; impactActive: boolean }) {
  const items = impactActive
    ? [
        { c: '#69B3F2', label: 'Módulos tocados' },
        { c: '#4A90D9', label: 'Calles de impacto' },
        { c: '#5A4D43', label: 'Sin cambios' },
      ]
    : layer === 'churn'
      ? [
          { c: '#B9AB99', label: 'Sin cambios (30 d)' },
          { c: '#E3B25E', label: 'Actividad media' },
          { c: '#E05A47', label: 'Zona caliente (más commits)' },
          { c: color.road, label: 'Calles = imports' },
        ]
      : layer === 'untested'
        ? [
            { c: '#5FA67A', label: 'Con tests' },
            { c: '#E3B25E', label: 'Cobertura parcial' },
            { c: '#E05A47', label: 'Sin archivos de test' },
          ]
        : layer === 'complexity'
          ? [
              { c: '#8BA4C4', label: 'Compacto' },
              { c: '#E3B25E', label: 'Medio' },
              { c: '#E05A47', label: 'Mayor densidad LOC' },
            ]
          : layer === 'failures'
            ? [
                { c: '#B9AB99', label: 'Sin fallos' },
                { c: '#E3B25E', label: 'Fallos ocasionales' },
                { c: '#E05A47', label: 'Alta tasa de error' },
              ]
            : [
                { c: color.gemini, label: 'Gemini trabajando' },
                { c: color.claude, label: 'Claude trabajando' },
                { c: color.clayTop, label: 'Altura = líneas de código + pisos ganados' },
                { c: color.road, label: 'Calles = imports entre módulos' },
                { c: color.hardhat, label: 'Operario = agente' },
              ];
  return (
    <div className="glass absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-5 whitespace-nowrap rounded-full px-5 py-2.5">
      {items.map((it) => (
        <span key={it.label} className="flex items-center gap-2 text-xs text-text-2">
          <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: it.c }} />
          {it.label}
        </span>
      ))}
    </div>
  );
}

/** Layer selector popover (Plan 4, Fase 10.3). Solid surface + menu-in (zero WKWebView flicker). */
function LayerMenu({ layer, onChange }: { layer: CityLayer; onChange: (l: CityLayer) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const current = LAYERS.find((l) => l.id === layer)!;
  return (
    <div ref={ref} className="relative">
      <Pill
        aria-haspopup="menu"
        aria-expanded={open}
        title="Cambiar capa de color del mapa 3D"
        className={cx('h-10 text-[13px]', layer !== 'normal' && 'border-warning/60 bg-warning/15 text-text')}
        onClick={() => setOpen((o) => !o)}
      >
        <Layers size={15} className={layer !== 'normal' ? 'text-warning' : undefined} />
        {layer === 'normal' ? 'Capas' : current.label}
      </Pill>
      {open && (
        <div
          role="menu"
          aria-label="Capas del mapa"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-64 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <p className="label-mono px-2.5 py-1.5">Capa del mapa</p>
          {LAYERS.map((l) => {
            const active = l.id === layer;
            return (
              <button
                key={l.id}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  onChange(l.id);
                  setOpen(false);
                }}
                className={cx(
                  'flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors',
                  active ? 'bg-cta/12 text-text' : 'text-text-2 hover:bg-glass-hover hover:text-text',
                )}
              >
                <span className="min-w-0">
                  <span className="block text-xs font-medium">{l.label}</span>
                  <span className="block text-[11px] text-text-muted">{l.desc}</span>
                </span>
                {active && <Check size={13} className="shrink-0 text-cta" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Impact X-Ray picker for tasks and git branches (Plan 4, Fase 10.2). */
function ImpactMenu() {
  const mode = useHub((s) => s.mode);
  const impact = useHub((s) => s.cityImpact);
  const tasks = useHub((s) => s.tasks);
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const send = useHub((s) => s.send);
  const [open, setOpen] = useState(false);
  const [branchQuery, setBranchQuery] = useState('');
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (mode !== 'live') return null;

  const activeTasks = tasks.filter((t) => t.status === 'running' || t.status === 'review').slice(0, 6);
  const q = branchQuery.trim().toLowerCase();
  const filteredBranches = branches.filter((b) => !q || b.toLowerCase().includes(q)).slice(0, 8);

  return (
    <div ref={ref} className="relative">
      <Pill
        aria-haspopup="menu"
        aria-expanded={open}
        title="Rayos X de Impacto: resalta qué edificios y calles toca una tarea o rama"
        className={cx('h-10 text-[13px]', impact && 'border-[#69B3F2]/60 bg-[#69B3F2]/15 text-[#DCEFFF]')}
        onClick={() => setOpen((o) => !o)}
      >
        <Radar size={15} className={impact ? 'text-[#69B3F2]' : undefined} />
        Rayos X
      </Pill>
      {open && (
        <div
          role="menu"
          aria-label="Rayos X de Impacto"
          className="absolute right-0 top-[calc(100%+8px)] z-40 w-76 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <div className="flex items-center justify-between px-2 py-1">
            <span className="label-mono">Rayos X de Impacto</span>
            {impact && (
              <button
                type="button"
                onClick={() => {
                  send({ c: 'city.impact' });
                  setOpen(false);
                }}
                className="font-mono text-[10.5px] text-danger hover:underline"
              >
                Desactivar
              </button>
            )}
          </div>
          {activeTasks.length > 0 && (
            <div className="mt-1">
              <p className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-text-muted">Tareas con worktree</p>
              <ul className="space-y-0.5">
                {activeTasks.map((t) => {
                  const selected = impact?.kind === 'task' && impact.id === t.id;
                  return (
                    <li key={t.id}>
                      <button
                        type="button"
                        onClick={() => {
                          send({ c: 'city.impact', taskId: t.id });
                          setOpen(false);
                        }}
                        className={cx(
                          'flex w-full items-center justify-between gap-2 rounded-[9px] px-2.5 py-1.5 text-left text-xs transition-colors',
                          selected ? 'bg-[#69B3F2]/15 text-[#DCEFFF]' : 'text-text-2 hover:bg-glass-hover hover:text-text',
                        )}
                      >
                        <span className="truncate">{t.title}</span>
                        {selected && <Check size={12} className="shrink-0 text-[#69B3F2]" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
          <div className="mt-2">
            <p className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-text-muted">Ramas git</p>
            <input
              value={branchQuery}
              onChange={(e) => setBranchQuery(e.target.value)}
              placeholder="Filtrar rama…"
              className="mb-1.5 h-8 w-full rounded-full border border-line bg-surface px-3 font-mono text-[11px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
            />
            <ul className="max-h-44 space-y-0.5 overflow-y-auto">
              {filteredBranches.map((br) => {
                const selected = impact?.kind === 'branch' && impact.id === br;
                return (
                  <li key={br}>
                    <button
                      type="button"
                      onClick={() => {
                        send({ c: 'city.impact', branch: br });
                        setOpen(false);
                      }}
                      className={cx(
                        'flex w-full items-center gap-2 rounded-[9px] px-2.5 py-1.5 text-left font-mono text-[11.5px] transition-colors',
                        selected ? 'bg-[#69B3F2]/15 text-[#DCEFFF]' : 'text-text-2 hover:bg-glass-hover hover:text-text',
                      )}
                    >
                      <GitBranch size={12} className="shrink-0 text-text-muted" />
                      <span className="min-w-0 flex-1 truncate">{br}</span>
                      {br === currentBranch && <span className="text-[10px] text-text-muted">actual</span>}
                    </button>
                  </li>
                );
              })}
              {filteredBranches.length === 0 && <li className="px-2.5 py-2 text-center text-xs text-text-muted">Sin ramas</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}

export function MapScreen() {
  const buildings = useHub((s) => s.buildings);
  const selected = useHub((s) => s.selectedModule);
  const selectModule = useHub((s) => s.selectModule);
  const cityScope = useHub((s) => s.cityScope);
  const cityCustomized = useHub((s) => s.cityCustomized);
  const cityImpact = useHub((s) => s.cityImpact);
  const tasks = useHub((s) => s.tasks);
  const runs = useHub((s) => s.runs);
  const enterCity = useHub((s) => s.enterCity);
  const paletteOpen = useHub((s) => s.paletteOpen);
  const send = useHub((s) => s.send);
  const proposal = useHub((s) => s.proposal);
  const mode = useHub((s) => s.mode);
  const organizingCity = useHub((s) => s.organizingCity);
  const mapView = useHub((s) => s.mapView);
  // Simulate on the provider that is working right now (live), Claude in the simulator.
  const simProvider = useHub((s) => (s.mode === 'live' ? s.runs.find((r) => r.status === 'running')?.model.provider : 'claude'));
  const [turns, setTurns] = useState(0);
  const [layer, setLayer] = useState<CityLayer>('normal');
  const [followAgent, setFollowAgent] = useState(false);
  const [resetSeq, setResetSeq] = useState(0);
  const [minimapOpen, setMinimapOpen] = useState<boolean | undefined>(undefined);
  const [listCollapsed, setListCollapsed] = useState(() => {
    try {
      return localStorage.getItem('hub-ia:map-list-collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [focusTarget, setFocusTarget] = useState<{ x: number; z: number; seq: number }>();
  const [panTarget, setPanTarget] = useState<{ x: number; z: number; seq: number }>();
  const viewportSubsRef = useRef(new Set<(v: CameraViewport) => void>());
  const lastViewportRef = useRef<CameraViewport | undefined>(undefined);
  const handleViewportChange = useCallback((v: CameraViewport) => {
    lastViewportRef.current = v;
    for (const fn of viewportSubsRef.current) fn(v);
  }, []);
  const subscribeViewport = useCallback((fn: (v: CameraViewport) => void) => {
    viewportSubsRef.current.add(fn);
    return () => {
      viewportSubsRef.current.delete(fn);
    };
  }, []);
  const handleMinimapPan = useCallback((x: number, z: number) => {
    setFollowAgent(false);
    setPanTarget((prev) => ({ x, z, seq: (prev?.seq ?? 0) + 1 }));
  }, []);
  const roads = useHub((s) => s.roads);
  const cosmetics = useHub((s) => s.game.cosmetics);
  const rank = useHub((s) => s.game.player.rank);
  const celebrations = useHub((s) => s.celebrations);
  const equipped = useMemo(() => new Set(cosmetics.filter((c) => c.equipped).map((c) => c.id as string)), [cosmetics]);

  const currentScopeName = cityScope.at(-1);
  const scopeKey = cityScope.join('/');
  const showMinimap = minimapOpen ?? buildings.length >= 5;

  // Normalized 0..1 score per building for the active semantic layer (Plan 4, Fase 10.3).
  const layerValues = useMemo(() => {
    const map = new Map<string, number>();
    if (layer === 'normal') return map;
    if (layer === 'churn') {
      const max = Math.max(1, ...buildings.map((b) => b.churn30d));
      for (const b of buildings) map.set(b.module, b.churn30d / max);
      return map;
    }
    if (layer === 'untested') {
      for (const b of buildings) {
        const code = b.codeFiles ?? 0;
        const tests = b.testFiles ?? 0;
        if (code === 0 && tests === 0) {
          map.set(b.module, -1);
        } else if (tests === 0) {
          map.set(b.module, 1);
        } else {
          // 1 test per 2 code files (ratio >= 0.5) counts as well-tested (0).
          const coverage = Math.min(1, tests / Math.max(1, code * 0.5));
          map.set(b.module, 1 - coverage);
        }
      }
      return map;
    }
    if (layer === 'complexity') {
      const scores = buildings.map((b) => {
        const loc = b.loc ?? 0;
        const files = Math.max(1, b.files ?? 1);
        return Math.log10(loc + 1) * 0.65 + Math.min(1, loc / files / 250) * 0.35;
      });
      const max = Math.max(1, ...scores);
      buildings.forEach((b, i) => map.set(b.module, (scores[i] ?? 0) / max));
      return map;
    }
    // failures: fraction of failed/cancelled runs on tasks targeting each module.
    const taskMod = new Map(tasks.map((t) => [t.id, t.module]));
    const totals = new Map<string, { all: number; bad: number }>();
    for (const r of runs) {
      const m = taskMod.get(r.taskId);
      if (!m || m === '—') continue;
      const cur = totals.get(m) ?? { all: 0, bad: 0 };
      cur.all++;
      if (r.status === 'failed' || r.status === 'cancelled') cur.bad++;
      totals.set(m, cur);
    }
    for (const b of buildings) {
      const t = totals.get(b.module);
      map.set(b.module, t && t.all > 0 ? t.bad / t.all : 0);
    }
    return map;
  }, [layer, buildings, tasks, runs]);

  const impactCounts = useMemo(() => {
    if (!cityImpact) return undefined;
    return new Map(cityImpact.modules.map((m) => [m.module, m.files]));
  }, [cityImpact]);

  const activeAgentBuilding = useMemo(
    () => buildings.find((b) => b.activeAgents.length > 0),
    [buildings],
  );

  // Cinematic auto-follow: focus active agent's building whenever follow mode is on (Fase 10.4).
  const lastFollowedRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!followAgent || !activeAgentBuilding) {
      lastFollowedRef.current = undefined;
      return;
    }
    if (lastFollowedRef.current === activeAgentBuilding.module) return;
    lastFollowedRef.current = activeAgentBuilding.module;
    selectModule(activeAgentBuilding.module);
    setFocusTarget((prev) => ({
      x: activeAgentBuilding.position.x,
      z: activeAgentBuilding.position.y,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, [followAgent, activeAgentBuilding, selectModule]);

  const toggleList = () => {
    setListCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('hub-ia:map-list-collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage errors.
      }
      return next;
    });
  };

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return buildings.slice(0, 8);
    return buildings.filter((b) => b.module.toLowerCase().includes(q) || b.paths?.some((p) => p.toLowerCase().includes(q))).slice(0, 8);
  }, [buildings, searchQuery]);

  const jumpToBuilding = useCallback(
    (mod: string) => {
      const target = buildings.find((b) => b.module === mod);
      if (!target) return;
      selectModule(target.module);
      setFocusTarget((prev) => ({ x: target.position.x, z: target.position.y, seq: (prev?.seq ?? 0) + 1 }));
      setSearchOpen(false);
      setSearchQuery('');
    },
    [buildings, selectModule],
  );

  const handleFollowClick = () => {
    if (followAgent) {
      setFollowAgent(false);
      return;
    }
    setFollowAgent(true);
    if (activeAgentBuilding) {
      lastFollowedRef.current = activeAgentBuilding.module;
      jumpToBuilding(activeAgentBuilding.module);
    }
  };

  const handleResetView = () => {
    setFollowAgent(false);
    setTurns(0);
    setResetSeq((n) => n + 1);
  };

  // Keyboard navigation for drill-down: Enter enters selected building; Backspace/Escape goes up one level.
  useEffect(() => {
    if (mode !== 'live' || paletteOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (useHub.getState().mapView === 'plan') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (e.key === 'Enter' && selected) {
        const b = buildings.find((x) => x.module === selected);
        if (b?.hasChildren) {
          e.preventDefault();
          enterCity([...cityScope, b.module]);
        }
      } else if (e.key === 'Backspace' && cityScope.length > 0) {
        e.preventDefault();
        enterCity(cityScope.slice(0, -1));
      } else if (e.key === 'Escape' && !selected && cityScope.length > 0) {
        e.preventDefault();
        enterCity(cityScope.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, paletteOpen, selected, buildings, cityScope, enterCity]);

  return (
    <div className="flex min-h-0 flex-1 gap-4">
      {!listCollapsed && <TaskList />}
      <div className="glass relative min-w-0 flex-1 overflow-hidden rounded-[var(--radius-canvas)] !bg-transparent">
        {mapView === 'plan' ? (
          <Suspense fallback={<div className="grid h-full place-items-center text-[13px] text-text-muted">Dibujando el plano…</div>}>
            <BuildingPlan />
          </Suspense>
        ) : (
        <City
          buildings={buildings}
          selected={selected}
          onSelect={selectModule}
          onEnter={mode === 'live' ? (mod) => enterCity([...cityScope, mod]) : undefined}
          scopeKey={scopeKey}
          quarterTurns={turns}
          zoom={42}
          roads={roads}
          equipped={equipped}
          rank={rank}
          celebrations={celebrations}
          layer={layer}
          layerValues={layerValues}
          impactCounts={impactCounts}
          focusTarget={focusTarget}
          panTarget={panTarget}
          resetSeq={resetSeq}
          onViewportChange={handleViewportChange}
        />
        )}
        {mapView === 'plan' && (
          <Pill
            aria-label={listCollapsed ? 'Mostrar lista de tareas' : 'Ocultar lista de tareas'}
            className="absolute bottom-5 left-5 z-20 w-11 !px-0"
            onClick={toggleList}
          >
            {listCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </Pill>
        )}
        {mapView === 'city' && (<>
        <div className="absolute left-5 top-5 z-20 flex max-w-[52%] flex-wrap items-center gap-2">
          <BreadcrumbBar />
          <RepoLanguagesPill />
          {cityImpact && (
            <div className="glass inline-flex h-10 items-center gap-2 rounded-full border-[#69B3F2]/50 bg-[#1B3A5C]/80 px-3.5 text-xs text-[#DCEFFF]">
              <Radar size={13} className="shrink-0 text-[#69B3F2]" />
              <span className="max-w-[180px] truncate font-medium" title={`${cityImpact.label} vs ${cityImpact.baseBranch}`}>
                {cityImpact.label}
              </span>
              <span className="font-mono text-[10.5px] text-[#9CC9F5]">
                {cityImpact.totalFiles} arch · {cityImpact.modules.length} mód.
              </span>
              <button
                type="button"
                aria-label="Cerrar Rayos X"
                onClick={() => send({ c: 'city.impact' })}
                className="rounded-full p-0.5 text-[#9CC9F5] hover:bg-white/10 hover:text-white"
              >
                <X size={13} />
              </button>
            </div>
          )}
        </div>
        <FlowPanel />
        <BuildingCard />
        {showMinimap && (
          <Minimap
            buildings={buildings}
            roads={roads}
            selected={selected}
            impactCounts={impactCounts}
            layer={layer}
            layerValues={layerValues}
            subscribeViewport={subscribeViewport}
            lastViewportRef={lastViewportRef}
            onJump={jumpToBuilding}
            onPan={handleMinimapPan}
          />
        )}
        <div className="absolute right-5 top-5 flex items-center gap-2">
          <Pill
            aria-label={listCollapsed ? 'Mostrar lista de tareas' : 'Ocultar lista de tareas'}
            title={listCollapsed ? 'Mostrar lista lateral de tareas' : 'Colapsar lista lateral para ver el mapa a pantalla completa'}
            className="w-11 !px-0"
            onClick={toggleList}
          >
            {listCollapsed ? <PanelLeftOpen size={16} /> : <PanelLeftClose size={16} />}
          </Pill>
          <div className="relative">
            <Pill
              aria-label="Buscar edificio en el mapa"
              title="Buscar edificio por nombre o ruta"
              className={cx('w-11 !px-0', searchOpen && 'border-cta/60 bg-cta/15 text-text')}
              onClick={() => setSearchOpen((o) => !o)}
            >
              <Search size={16} />
            </Pill>
            {searchOpen && (
              <div className="absolute right-0 top-[calc(100%+8px)] z-40 w-72 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2 shadow-2xl animate-[menu-in_.11s_ease-out]">
                <div className="flex items-center gap-2 rounded-full border border-line bg-surface px-3">
                  <Search size={13} className="text-text-muted" />
                  <input
                    autoFocus
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setSearchOpen(false);
                      else if (e.key === 'Enter' && searchMatches[0]) jumpToBuilding(searchMatches[0].module);
                    }}
                    placeholder="Buscar edificio…"
                    className="h-9 min-w-0 flex-1 bg-transparent text-xs text-text placeholder:text-text-muted focus:outline-none"
                  />
                  {searchQuery && (
                    <button type="button" onClick={() => setSearchQuery('')} className="text-text-muted hover:text-text">
                      <X size={12} />
                    </button>
                  )}
                </div>
                <ul className="mt-1.5 max-h-56 overflow-y-auto">
                  {searchMatches.map((b) => (
                    <li key={b.module}>
                      <button
                        type="button"
                        onClick={() => jumpToBuilding(b.module)}
                        className="flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-2 text-left text-xs text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
                      >
                        <span className="truncate font-medium text-text">{b.module}</span>
                        <span className="shrink-0 font-mono text-[10px] text-text-muted">
                          {b.churn30d > 0 ? `${b.churn30d}c · ` : ''}
                          {b.files ?? 0} arch
                        </span>
                      </button>
                    </li>
                  ))}
                  {searchMatches.length === 0 && <li className="px-2.5 py-3 text-center text-xs text-text-muted">Sin coincidencias</li>}
                </ul>
              </div>
            )}
          </div>
          <LayerMenu layer={layer} onChange={setLayer} />
          <ImpactMenu />
          <Pill
            aria-pressed={followAgent}
            title={
              activeAgentBuilding
                ? `Seguir agente activo en «${activeAgentBuilding.module}»`
                : 'Seguir agente (enfoca automáticamente el edificio cuando un agente trabaja)'
            }
            className={cx('w-11 !px-0', followAgent && 'border-gemini/60 bg-gemini/15 text-gemini')}
            onClick={handleFollowClick}
          >
            <LocateFixed size={16} />
          </Pill>
          <Pill
            aria-label="Vista panorámica"
            title="Volver a la vista panorámica completa"
            className="w-11 !px-0"
            onClick={handleResetView}
          >
            <Maximize2 size={15} />
          </Pill>
          <Pill
            aria-pressed={showMinimap}
            aria-label={showMinimap ? 'Ocultar minimapa' : 'Mostrar minimapa'}
            title={showMinimap ? 'Ocultar minimapa 2D' : 'Mostrar minimapa 2D'}
            className={cx('w-11 !px-0', showMinimap && 'border-cta/50 bg-cta/12 text-text')}
            onClick={() => setMinimapOpen(!showMinimap)}
          >
            <MapIcon size={15} />
          </Pill>
          {import.meta.env.DEV && (simProvider === 'claude' || simProvider === 'gemini') && (
            <Pill
              variant="warning"
              disabled={!!proposal}
              title={mode === 'live' ? 'Solo desarrollo: marca la cuota de 5 h al 95 % para probar el cambio de proveedor' : undefined}
              onClick={() => send({ c: 'dev.simulateQuota', provider: simProvider, pct: 95 })}
              className="h-10 text-[13px]"
            >
              Simular: {simProvider === 'claude' ? 'Claude' : 'Gemini'} al 95%
            </Pill>
          )}
          {mode === 'live' && (
            <>
              <Pill
                disabled={organizingCity}
                title={
                  currentScopeName
                    ? `Usa un modelo barato sobre las subcarpetas de «${currentScopeName}» (sin leer código) para organizar su interior y guardarlo en .hub/city.json`
                    : 'Usa un modelo barato sobre el árbol de carpetas (sin leer código) para agrupar módulos reales y guardarlos en .hub/city.json'
                }
                className="h-10 text-[13px]"
                onClick={() => {
                  useHub.setState({ organizingCity: true });
                  send({ c: 'city.organize', ...(cityScope.length ? { scope: cityScope } : {}) });
                }}
              >
                {organizingCity ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                {organizingCity
                  ? 'Organizando…'
                  : currentScopeName
                    ? `Organizar ${currentScopeName} con IA`
                    : 'Organizar con IA'}
              </Pill>
              {currentScopeName && cityCustomized && (
                <Pill
                  title={`Restablece el interior de «${currentScopeName}» a la detección automática de subcarpetas`}
                  className="h-10 text-[13px]"
                  onClick={() => send({ c: 'city.resetScope', scope: cityScope })}
                >
                  <Undo2 size={15} />
                  Restablecer
                </Pill>
              )}
              <Pill
                aria-label="Reorganizar la ciudad"
                title={
                  currentScopeName
                    ? `Vuelve a ubicar los sub-edificios de «${currentScopeName}» según los imports.`
                    : 'Vuelve a ubicar los edificios según los imports. Los pisos ganados se conservan.'
                }
                className="w-11 !px-0"
                onClick={() => send({ c: 'city.relayout', ...(cityScope.length ? { scope: cityScope } : {}) })}
              >
                <LayoutGrid size={16} />
              </Pill>
            </>
          )}
          <Pill aria-label="Girar a la izquierda" className="w-11 !px-0" onClick={() => setTurns((t) => t - 1)}>
            <RotateCcw size={16} />
          </Pill>
          <Pill aria-label="Girar a la derecha" className="w-11 !px-0" onClick={() => setTurns((t) => t + 1)}>
            <RotateCw size={16} />
          </Pill>
        </div>
        <Legend layer={layer} impactActive={Boolean(impactCounts)} />
        </>)}
      </div>
    </div>
  );
}
