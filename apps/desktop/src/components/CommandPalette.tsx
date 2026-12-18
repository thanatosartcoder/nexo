import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BrainCircuit,
  Clock,
  Command,
  Compass,
  FileDiff,
  FolderGit2,
  GitBranch,
  GitPullRequest,
  LayoutGrid,
  ListTodo,
  Map as MapIcon,
  MessageSquareText,
  ScrollText,
  Pause,
  Play,
  Plus,
  Route,
  Search,
  Settings,
  Sparkles,
  Stethoscope,
  Trophy,
  Gauge,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { draftFromEntry } from '../state/flowDraft';
import { useHub, type Section } from '../state/store';
import { cx } from './primitives';

interface PaletteItem {
  id: string;
  group: 'Recientes' | 'Acciones' | 'Secciones' | 'Tareas' | 'Flujos' | 'Prompts' | 'Reglas' | 'Worktrees' | 'Pull Requests';
  title: string;
  subtitle?: string;
  keywords?: string;
  icon: LucideIcon;
  run: () => void;
}

const RECENT_KEY = 'hub-ia:recent-commands';
const MAX_RECENT = 6;

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function pushRecent(id: string): string[] {
  const next = [id, ...readRecent().filter((x) => x !== id)].slice(0, MAX_RECENT);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors.
  }
  return next;
}

const SECTIONS: { id: Section; label: string; keywords: string; icon: LucideIcon }[] = [
  { id: 'map', label: 'Mapa del código', keywords: 'ciudad edificios modulos', icon: MapIcon },
  { id: 'tasks', label: 'Tareas (Kanban)', keywords: 'kanban tablero cola', icon: ListTodo },
  { id: 'canvas', label: 'Canvas de agentes', keywords: 'pipeline nodos flujo vivo', icon: Workflow },
  { id: 'workflows', label: 'Flujos de trabajo', keywords: 'yaml plantillas disparadores', icon: Route },
  { id: 'context', label: 'Context Hub', keywords: 'memoria decisiones traspasos notas documentos prompts reglas', icon: BrainCircuit },
  { id: 'worktrees', label: 'Worktrees', keywords: 'git ramas limpiar', icon: FolderGit2 },
  { id: 'prs', label: 'PRs y CI (GitHub)', keywords: 'pull request pr github ci checks review merge', icon: GitPullRequest },
  { id: 'quotas', label: 'Cuotas y ahorro', keywords: 'uso informe semanal', icon: Gauge },
  { id: 'achievements', label: 'Logros y premios', keywords: 'xp nivel cosmeticos', icon: Trophy },
  { id: 'settings', label: 'Ajustes', keywords: 'modelos editor tests notificaciones', icon: Settings },
];

/** Full ⌘K command palette (Plan 2, Fase 9.2): actions, sections, tasks, flows and worktrees. */
export function CommandPalette() {
  const open = useHub((s) => s.paletteOpen);
  const setOpen = useHub((s) => s.setPaletteOpen);
  const setSection = useHub((s) => s.setSection);
  const openTask = useHub((s) => s.openTask);
  const openDiff = useHub((s) => s.openDiff);
  const openDoctor = useHub((s) => s.openDoctor);
  const setDraft = useHub((s) => s.setDraft);
  const send = useHub((s) => s.send);
  const live = useHub((s) => s.mode === 'live');
  const tasks = useHub((s) => s.tasks);
  const flows = useHub((s) => s.flows);
  const workflows = useHub((s) => s.workflows);
  const worktrees = useHub((s) => s.worktrees);
  const prs = useHub((s) => s.prs);
  const selectPr = useHub((s) => s.selectPr);
  const openTaskId = useHub((s) => s.openTaskId);
  const runs = useHub((s) => s.runs);
  const prompts = useHub((s) => s.prompts);
  const rules = useHub((s) => s.rules);
  const buildings = useHub((s) => s.buildings);
  const cityScope = useHub((s) => s.cityScope);
  const openPlan = useHub((s) => s.openPlan);
  const setContextTab = useHub((s) => s.setContextTab);

  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!useHub.getState().paletteOpen);
      } else if (e.key === 'Escape' && useHub.getState().paletteOpen) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setOpen]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    setRecent(readRecent());
    if (live && !worktrees) send({ c: 'worktrees.list' });
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [open, live, worktrees, send]);

  const openTaskObj = useMemo(() => tasks.find((t) => t.id === openTaskId), [tasks, openTaskId]);
  const openWf = useMemo(
    () => workflows.find((w) => w.taskId === openTaskId && (w.status === 'running' || w.status === 'paused' || w.status === 'waiting_approval')),
    [workflows, openTaskId],
  );
  const activeWorkflows = useMemo(() => workflows.filter((w) => w.status === 'running'), [workflows]);
  const activeRuns = useMemo(() => runs.filter((r) => r.status === 'running'), [runs]);

  const baseItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [];

    items.push({
      id: 'action:new-task',
      group: 'Acciones',
      title: 'Crear tarea nueva',
      subtitle: 'Enfoca el campo de nueva tarea en la barra superior',
      keywords: 'nueva crear task',
      icon: Plus,
      run: () => setTimeout(() => document.getElementById('new-task')?.focus(), 20),
    });

    if (live && openTaskObj) {
      if (openWf?.status === 'running') {
        items.push({
          id: `action:pause-wf`,
          group: 'Acciones',
          title: `Pausar flujo «${openWf.name}»`,
          subtitle: openTaskObj.title,
          keywords: 'pausar detener flujo',
          icon: Pause,
          run: () => send({ c: 'workflow.pause', taskId: openTaskObj.id }),
        });
      } else if (openWf?.status === 'paused') {
        items.push({
          id: `action:resume-wf`,
          group: 'Acciones',
          title: `Reanudar flujo «${openWf.name}»`,
          subtitle: openTaskObj.title,
          keywords: 'reanudar seguir flujo',
          icon: Play,
          run: () => send({ c: 'workflow.resume', taskId: openTaskObj.id }),
        });
      }
      items.push({
        id: 'action:queue-quota',
        group: 'Acciones',
        title: openTaskObj.queuedAt ? 'Dejar de esperar cuota' : 'Esperar cuota en la tarea abierta',
        subtitle: openTaskObj.title,
        keywords: 'cuota cola esperar',
        icon: Clock,
        run: () => send({ c: 'run.queue', taskId: openTaskObj.id, queued: !openTaskObj.queuedAt }),
      });
      items.push({
        id: 'action:open-diff',
        group: 'Acciones',
        title: 'Ver diff de la tarea abierta',
        subtitle: openTaskObj.title,
        keywords: 'diff cambios fusionar merge',
        icon: FileDiff,
        run: () => openDiff(openTaskObj.id),
      });
      if (!openWf) {
        for (const f of flows.filter((x) => !x.error)) {
          items.push({
            id: `apply:${f.slug}`,
            group: 'Acciones',
            title: `Aplicar flujo «${f.name}»`,
            subtitle: `a «${openTaskObj.title}»`,
            keywords: `aplicar flujo ${f.slug}`,
            icon: Route,
            run: () => send({ c: 'flow.apply', taskId: openTaskObj.id, slug: f.slug }),
          });
        }
      }
    }

    if (live && (activeWorkflows.length > 0 || activeRuns.length > 0)) {
      items.push({
        id: 'action:pause-all',
        group: 'Acciones',
        title: 'Pausar todo el trabajo en curso',
        subtitle: `${activeWorkflows.length} flujos · ${activeRuns.length} ejecuciones`,
        keywords: 'pausar detener todo',
        icon: Pause,
        run: () => {
          for (const w of activeWorkflows) send({ c: 'workflow.pause', taskId: w.taskId });
          for (const r of activeRuns) send({ c: 'run.cancel', runId: r.id });
        },
      });
    }

    if (live) {
      items.push({
        id: 'action:doctor',
        group: 'Acciones',
        title: 'Ejecutar Nexo Doctor (diagnóstico y reparación)',
        subtitle: 'Comprueba CLIs, statusLine de Claude, SQLite y worktrees huérfanos',
        keywords: 'doctor diagnostico reparar statusline salud cli',
        icon: Stethoscope,
        run: () => openDoctor('doctor'),
      });
      items.push({
        id: 'action:onboarding',
        group: 'Acciones',
        title: 'Abrir guía de inicio (Onboarding)',
        subtitle: 'Checklist rápido de configuración inicial',
        keywords: 'onboarding guia inicio configuracion',
        icon: Compass,
        run: () => openDoctor('onboarding'),
      });
      items.push({
        id: 'action:city-organize',
        group: 'Acciones',
        title: 'Organizar ciudad del código con IA',
        subtitle: 'Agrupa carpetas en módulos limpios (.hub/city.json)',
        keywords: 'ciudad mapa ia modulos',
        icon: Sparkles,
        run: () => {
          setSection('map');
          useHub.setState({ organizingCity: true });
          send({ c: 'city.organize' });
        },
      });
      items.push({
        id: 'action:city-relayout',
        group: 'Acciones',
        title: 'Reorganizar posiciones del mapa',
        subtitle: 'Recalcula el layout según los imports',
        keywords: 'ciudad mapa relayout',
        icon: LayoutGrid,
        run: () => {
          setSection('map');
          send({ c: 'city.relayout' });
        },
      });
    }

    for (const s of SECTIONS) {
      items.push({
        id: `section:${s.id}`,
        group: 'Secciones',
        title: `Ir a ${s.label}`,
        keywords: s.keywords,
        icon: s.icon,
        run: () => setSection(s.id),
      });
    }

    for (const t of [...tasks].reverse()) {
      items.push({
        id: `task:${t.id}`,
        group: 'Tareas',
        title: t.title,
        subtitle: `${t.module} · ${t.model.label}`,
        keywords: `${t.module} ${t.status}`,
        icon: ListTodo,
        run: () => openTask(t.id),
      });
    }

    for (const f of flows) {
      items.push({
        id: `flow:${f.slug}`,
        group: 'Flujos',
        title: f.name,
        subtitle: `${f.steps} pasos · ${f.trigger}`,
        keywords: `${f.slug} ${f.description ?? ''}`,
        icon: Route,
        run: () => {
          setDraft(draftFromEntry(f));
          setSection('workflows');
        },
      });
    }

    for (const p of prompts) {
      items.push({
        id: `prompt:${p.id}`,
        group: 'Prompts',
        title: p.title,
        subtitle: `/${p.slug}${p.description ? ` · ${p.description}` : ''}`,
        keywords: `prompt plantilla ${p.slug} ${p.tags.join(' ')}`,
        icon: MessageSquareText,
        run: () => {
          setContextTab('prompts', p.id);
          setSection('context');
        },
      });
    }

    for (const r of rules) {
      items.push({
        id: `rule:${r.id}`,
        group: 'Reglas',
        title: r.title,
        subtitle: `/${r.slug}${r.autoApply ? ' · auto-aplicada' : ''}`,
        keywords: `regla norma ${r.slug} ${r.tags.join(' ')}`,
        icon: ScrollText,
        run: () => {
          setContextTab('rules', r.id);
          setSection('context');
        },
      });
    }

    for (const w of worktrees ?? []) {
      items.push({
        id: `wt:${w.key}`,
        group: 'Worktrees',
        title: w.taskTitle ?? w.key,
        subtitle: w.branch ?? w.path,
        keywords: `${w.key} ${w.branch ?? ''} ${w.kind}`,
        icon: GitBranch,
        run: () => {
          if (w.taskId) openTask(w.taskId);
          else setSection('worktrees');
        },
      });
    }

    for (const pr of prs) {
      items.push({
        id: `pr:${pr.number}`,
        group: 'Pull Requests',
        title: `#${pr.number} ${pr.title}`,
        subtitle: `${pr.headRefName} → ${pr.baseRefName} · @${pr.author}`,
        keywords: `pr pull request #${pr.number} ${pr.headRefName} ${pr.baseRefName} ${pr.author} ${pr.state}`,
        icon: GitPullRequest,
        run: () => {
          setSection('prs');
          selectPr(pr.number);
        },
      });
    }

    if (live && cityScope.length === 0) {
      for (const b of buildings) {
        items.push({
          id: `plan:${b.module}`,
          group: 'Acciones',
          title: `Plano: «${b.module}»`,
          keywords: 'plano grafo archivos edificio imports',
          icon: MapIcon,
          run: () => openPlan(b.module),
        });
      }
    }

    return items;
  }, [live, openTaskObj, openWf, activeWorkflows, activeRuns, flows, tasks, prompts, rules, worktrees, prs, buildings, cityScope, openPlan, send, setSection, setContextTab, openTask, openDiff, openDoctor, setDraft, selectPr]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const byId = new Map(baseItems.map((i) => [i.id, i]));
      const recentItems = recent
        .map((id) => byId.get(id))
        .filter((x): x is PaletteItem => !!x)
        .map((x) => ({ ...x, group: 'Recientes' as const }));
      const recentIds = new Set(recentItems.map((x) => x.id));
      return [...recentItems, ...baseItems.filter((i) => !recentIds.has(i.id))].slice(0, 40);
    }
    const words = q.split(/\s+/).filter(Boolean);
    const matches = baseItems.filter((item) => {
      const hay = `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''} ${item.group}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    const directCreate: PaletteItem = {
      id: `create-direct:${query.trim()}`,
      group: 'Acciones',
      title: `Crear tarea: «${query.trim()}»`,
      subtitle: 'Crea la tarea ahora mismo',
      icon: Plus,
      run: () => send({ c: 'task.create', title: query.trim() }),
    };
    return [...matches.slice(0, 30), directCreate];
  }, [baseItems, query, recent, send]);

  useEffect(() => setCursor(0), [query]);

  const execute = (item?: PaletteItem) => {
    if (!item) return;
    if (!item.id.startsWith('create-direct:')) setRecent(pushRecent(item.id));
    setOpen(false);
    item.run();
  };

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Paleta de comandos"
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg-deep/70 px-4 pt-[12vh] backdrop-blur-sm"
    >
      <div className="glass flex max-h-[70vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[22px] border border-line-strong !bg-panel-solid/95 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Search size={16} className="shrink-0 text-text-muted" />
          <input
            ref={inputRef}
            aria-label="Buscar acciones, tareas, flujos o worktrees"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setCursor((c) => Math.min(filtered.length - 1, c + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setCursor((c) => Math.max(0, c - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(filtered[cursor]);
              }
            }}
            placeholder="Busca una acción, sección, tarea, flujo o worktree…"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-text placeholder:text-text-muted focus:outline-none"
          />
          <kbd className="inline-flex items-center gap-0.5 rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-text-muted">
            <Command size={11} />K
          </kbd>
        </div>

        <ul role="listbox" className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.map((item, idx) => {
            const showGroup = idx === 0 || filtered[idx - 1]!.group !== item.group;
            const Icon = item.icon;
            const active = idx === cursor;
            return (
              <li key={`${item.group}:${item.id}`}>
                {showGroup && <p className="label-mono px-3 pb-1 pt-2.5 first:pt-1">{item.group}</p>}
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => execute(item)}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                    active ? 'bg-glass-hover text-text' : 'text-text-2 hover:bg-glass',
                  )}
                >
                  <Icon size={15} className={cx('shrink-0', active ? 'text-cta' : 'text-text-muted')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] text-text">{item.title}</span>
                    {item.subtitle && <span className="block truncate text-[11.5px] text-text-muted">{item.subtitle}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>

        <div className="flex items-center justify-between border-t border-line px-4 py-2 font-mono text-[11px] text-text-muted">
          <span>↑↓ navegar · ↵ ejecutar · Esc cerrar</span>
          <span>{filtered.length} resultados</span>
        </div>
      </div>
    </div>
  );
}
