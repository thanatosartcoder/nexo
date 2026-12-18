import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Clock,
  Command,
  Compass,
  FileDiff,
  GitBranch,
  GitPullRequest,
  LayoutGrid,
  ListTodo,
  Map as MapIcon, // i18n-ignore icon import alias
  MessageSquareText,
  ScrollText,
  Pause,
  Play,
  Plus,
  Route,
  Search,
  Sparkles,
  Stethoscope,
  type LucideIcon,
} from 'lucide-react';
import { draftFromEntry } from '../state/flowDraft';
import { useHub } from '../state/store';
import { cx } from './primitives';
import { moduleLabel } from '../city/moduleLabel';
import { bothLanguages, describeMsg, preloadEnglish, useLocale, useT } from '../i18n';
import { GROUP_LABEL, matchItems, sectionItems, type PaletteItem } from './paletteSearch';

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

/** Full ⌘K command palette (Plan 2, Fase 9.2): actions, sections, tasks, flows and worktrees. */
export function CommandPalette() {
  const t = useT();
  const locale = useLocale((s) => s.locale);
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
  // Search matches both languages: English is loaded on first open, then the items are rebuilt with it.
  const [bothLoaded, setBothLoaded] = useState(false);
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

  useEffect(() => {
    if (open && !bothLoaded) void preloadEnglish().then(() => setBothLoaded(true), () => undefined);
  }, [open, bothLoaded]);

  const openTaskObj = useMemo(() => tasks.find((x) => x.id === openTaskId), [tasks, openTaskId]);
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
      group: 'actions',
      title: t('palette.newTask'),
      subtitle: t('palette.newTaskHint'),
      keywords: bothLanguages('palette.keywords.newTask'),
      icon: Plus,
      run: () => setTimeout(() => document.getElementById('new-task')?.focus(), 20),
    });

    if (live && openTaskObj) {
      if (openWf?.status === 'running') {
        items.push({
          id: `action:pause-wf`,
          group: 'actions',
          title: t('palette.pauseFlow', { name: openWf.name }),
          subtitle: openTaskObj.title,
          keywords: bothLanguages('palette.keywords.pauseFlow'),
          icon: Pause,
          run: () => send({ c: 'workflow.pause', taskId: openTaskObj.id }),
        });
      } else if (openWf?.status === 'paused') {
        items.push({
          id: `action:resume-wf`,
          group: 'actions',
          title: t('palette.resumeFlow', { name: openWf.name }),
          subtitle: openTaskObj.title,
          keywords: bothLanguages('palette.keywords.resumeFlow'),
          icon: Play,
          run: () => send({ c: 'workflow.resume', taskId: openTaskObj.id }),
        });
      }
      items.push({
        id: 'action:queue-quota',
        group: 'actions',
        title: openTaskObj.queuedAt ? t('palette.queueStop') : t('palette.queueWait'),
        subtitle: openTaskObj.title,
        keywords: bothLanguages('palette.keywords.queue'),
        icon: Clock,
        run: () => send({ c: 'run.queue', taskId: openTaskObj.id, queued: !openTaskObj.queuedAt }),
      });
      items.push({
        id: 'action:open-diff',
        group: 'actions',
        title: t('palette.viewDiff'),
        subtitle: openTaskObj.title,
        keywords: bothLanguages('palette.keywords.diff'),
        icon: FileDiff,
        run: () => openDiff(openTaskObj.id),
      });
      if (!openWf) {
        for (const f of flows.filter((x) => !x.error)) {
          items.push({
            id: `apply:${f.slug}`,
            group: 'actions',
            title: t('palette.applyFlow', { name: f.name }),
            subtitle: t('palette.applyTo', { title: openTaskObj.title }),
            keywords: `${bothLanguages('palette.keywords.applyFlow')} ${f.slug}`,
            icon: Route,
            run: () => send({ c: 'flow.apply', taskId: openTaskObj.id, slug: f.slug }),
          });
        }
      }
    }

    if (live && (activeWorkflows.length > 0 || activeRuns.length > 0)) {
      items.push({
        id: 'action:pause-all',
        group: 'actions',
        title: t('palette.pauseAll'),
        subtitle: t('palette.pauseAllHint', { flows: activeWorkflows.length, runs: activeRuns.length }),
        keywords: bothLanguages('palette.keywords.pauseAll'),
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
        group: 'actions',
        title: t('palette.doctor'),
        subtitle: t('palette.doctorHint'),
        keywords: bothLanguages('palette.keywords.doctor'),
        icon: Stethoscope,
        run: () => openDoctor('doctor'),
      });
      items.push({
        id: 'action:onboarding',
        group: 'actions',
        title: t('palette.onboarding'),
        subtitle: t('palette.onboardingHint'),
        keywords: bothLanguages('palette.keywords.onboarding'),
        icon: Compass,
        run: () => openDoctor('onboarding'),
      });
      items.push({
        id: 'action:city-organize',
        group: 'actions',
        title: t('palette.cityOrganize'),
        subtitle: t('palette.cityOrganizeHint'),
        keywords: bothLanguages('palette.keywords.cityOrganize'),
        icon: Sparkles,
        run: () => {
          setSection('map');
          useHub.setState({ organizingCity: true });
          send({ c: 'city.organize' });
        },
      });
      items.push({
        id: 'action:city-relayout',
        group: 'actions',
        title: t('palette.cityRelayout'),
        subtitle: t('palette.cityRelayoutHint'),
        keywords: bothLanguages('palette.keywords.cityRelayout'),
        icon: LayoutGrid,
        run: () => {
          setSection('map');
          send({ c: 'city.relayout' });
        },
      });
    }

    items.push(...sectionItems(setSection));

    for (const task of [...tasks].reverse()) {
      items.push({
        id: `task:${task.id}`,
        group: 'tasks',
        title: task.title,
        subtitle: `${task.module} · ${task.model.label}`,
        keywords: `${task.module} ${task.status}`,
        icon: ListTodo,
        run: () => openTask(task.id),
      });
    }

    for (const f of flows) {
      items.push({
        id: `flow:${f.slug}`,
        group: 'flows',
        title: f.name,
        subtitle: t('palette.flowSubtitle', { steps: f.steps, trigger: describeMsg(f.triggerMsg, f.trigger) }),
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
        group: 'prompts',
        title: p.title,
        subtitle: `/${p.slug}${p.description ? ` · ${p.description}` : ''}`,
        keywords: `${bothLanguages('palette.keywords.prompt')} ${p.slug} ${p.tags.join(' ')}`,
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
        group: 'rules',
        title: r.title,
        subtitle: r.autoApply ? t('palette.ruleAuto', { slug: r.slug }) : `/${r.slug}`,
        keywords: `${bothLanguages('palette.keywords.rule')} ${r.slug} ${r.tags.join(' ')}`,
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
        group: 'worktrees',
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
        group: 'pullRequests',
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
          group: 'actions',
          title: t('palette.plan', { module: moduleLabel(b.module, t) }),
          keywords: bothLanguages('palette.keywords.plan'),
          icon: MapIcon,
          run: () => openPlan(b.module),
        });
      }
    }

    return items;
  }, [live, openTaskObj, openWf, activeWorkflows, activeRuns, flows, tasks, prompts, rules, worktrees, prs, buildings, cityScope, openPlan, send, setSection, setContextTab, openTask, openDiff, openDoctor, setDraft, selectPr, t, locale, bothLoaded]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const byId = new Map(baseItems.map((i) => [i.id, i]));
      const recentItems = recent
        .map((id) => byId.get(id))
        .filter((x): x is PaletteItem => !!x)
        .map((x) => ({ ...x, group: 'recent' as const }));
      const recentIds = new Set(recentItems.map((x) => x.id));
      return [...recentItems, ...baseItems.filter((i) => !recentIds.has(i.id))].slice(0, 40);
    }
    const matches = matchItems(baseItems, q);
    const directCreate: PaletteItem = {
      id: `create-direct:${query.trim()}`,
      group: 'actions',
      title: t('palette.createTask', { title: query.trim() }),
      subtitle: t('palette.createNow'),
      icon: Plus,
      run: () => send({ c: 'task.create', title: query.trim() }),
    };
    return [...matches.slice(0, 30), directCreate];
  }, [baseItems, query, recent, send, t]);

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
      aria-label={t('palette.dialogLabel')}
      onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-bg-deep/70 px-4 pt-[12vh] backdrop-blur-sm"
    >
      <div className="glass flex max-h-[70vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[22px] border border-line-strong !bg-panel-solid/95 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-line px-4 py-3.5">
          <Search size={16} className="shrink-0 text-text-muted" />
          <input
            ref={inputRef}
            aria-label={t('palette.searchLabel')}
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
            placeholder={t('palette.placeholder')}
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
                {showGroup && <p className="label-mono px-3 pb-1 pt-2.5 first:pt-1">{t(GROUP_LABEL[item.group])}</p>}
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => execute(item)}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                    active ? 'bg-glass-hover text-text' : 'text-text-2 hover:bg-glass', // i18n-ignore class names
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
          <span>{t('palette.footerHint')}</span>
          <span>{t('palette.results', { n: filtered.length })}</span>
        </div>
      </div>
    </div>
  );
}
