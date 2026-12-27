import { useEffect, useRef, useState } from 'react';
import {
  BrainCircuit,
  Building2,
  Check,
  FolderGit2,
  Gauge,
  GitPullRequest,
  ListTodo,
  Palette,
  Route,
  Settings,
  Trophy,
  Workflow,
  type LucideIcon,
} from 'lucide-react';
import { THEME_LIST, color, themeGradientCss } from '@hub/ui';
import { useHub, type Section } from '../state/store';
import { themeText } from '../state/themeLabel';
import { cx } from './primitives';
import { useT, type MessageKey } from '../i18n';

const ITEMS: { id: Section; label: MessageKey; icon: LucideIcon }[] = [
  { id: 'tasks', label: 'nav.tasks', icon: ListTodo },
  { id: 'canvas', label: 'nav.canvas', icon: Workflow },
  { id: 'map', label: 'nav.map', icon: Building2 },
  { id: 'workflows', label: 'nav.workflows', icon: Route },
  { id: 'worktrees', label: 'nav.worktrees', icon: FolderGit2 },
  { id: 'prs', label: 'nav.prs', icon: GitPullRequest },
  { id: 'achievements', label: 'nav.achievements', icon: Trophy },
  { id: 'context', label: 'nav.context', icon: BrainCircuit },
  { id: 'quotas', label: 'nav.quotas', icon: Gauge },
];

type PrCiBadgeState = 'running' | 'failed' | 'none';

function PrCiBadge() {
  const badge = useHub<PrCiBadgeState>((s) => {
    let hasFailure = false;
    for (const pr of s.prs) {
      if (pr.state !== 'OPEN') continue;
      for (const ch of pr.checks) {
        if (ch.status === 'queued' || ch.status === 'in_progress') return 'running';
        if (ch.conclusion === 'failure' || ch.conclusion === 'timed_out' || ch.conclusion === 'action_required') {
          hasFailure = true;
        }
      }
    }
    return hasFailure ? 'failed' : 'none';
  });
  if (badge === 'none') return null;
  return (
    <span
      aria-hidden
      className={cx(
        'pointer-events-none absolute right-2 top-2 h-2 w-2 rounded-full ring-2 ring-bg-deep',
        badge === 'running' ? 'bg-warning animate-pulse' : 'bg-danger',
      )}
    />
  );
}

function RailButton({ id, label, icon: Icon }: { id: Section; label: string; icon: LucideIcon }) {
  const active = useHub((s) => s.section === id);
  const setSection = useHub((s) => s.setSection);
  return (
    <button
      type="button"
      onClick={() => setSection(id)}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'group relative grid h-11 w-11 place-items-center rounded-[14px] transition-colors',
        // i18n-ignore: CSS class names, not text
        active ? 'bg-cta text-cta-text' : 'text-text-muted hover:bg-glass-hover hover:text-text',
      )}
    >
      <Icon size={20} strokeWidth={1.75} />
      {id === 'prs' && <PrCiBadge />}
      <span
        role="tooltip"
        className="glass pointer-events-none absolute left-[calc(100%+12px)] z-50 whitespace-nowrap rounded-[var(--radius-chip)] px-3 py-1.5 text-xs text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {label}
      </span>
    </button>
  );
}

function XpAvatar() {
  const t = useT();
  const { xp, level, levelXp, levelSize = 500 } = useHub((s) => s.player);
  const setSection = useHub((s) => s.setSection);
  const into = levelXp ?? xp % levelSize;
  const pct = into / levelSize;
  const r = 19;
  const c = 2 * Math.PI * r;
  return (
    <button
      type="button"
      onClick={() => setSection('achievements')}
      aria-label={t('nav.levelAria', { level, into, size: levelSize })}
      className="relative grid h-12 w-12 place-items-center"
    >
      <svg width="48" height="48" className="-rotate-90">
        <circle cx="24" cy="24" r={r} fill="none" stroke="rgb(255 236 214 / 0.1)" strokeWidth="3" />
        <circle
          cx="24"
          cy="24"
          r={r}
          fill="none"
          stroke={color.gold}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - pct)}
          style={{ transition: 'stroke-dashoffset 600ms ease' }}
        />
      </svg>
      <span className="absolute font-mono text-sm text-gold">{level}</span>
    </button>
  );
}

function ThemePopover() {
  const t = useT();
  const theme = useHub((s) => s.theme);
  const setTheme = useHub((s) => s.setTheme);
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

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={t('nav.themeChange')}
        aria-expanded={open}
        aria-haspopup="menu"
        className={cx(
          'group relative grid h-11 w-11 place-items-center rounded-[14px] transition-colors',
          // i18n-ignore: CSS class names, not text
          open ? 'bg-cta text-cta-text' : 'text-text-muted hover:bg-glass-hover hover:text-text',
        )}
      >
        <Palette size={20} strokeWidth={1.75} />
        {!open && (
          <span
            role="tooltip"
            className="glass pointer-events-none absolute left-[calc(100%+12px)] z-50 whitespace-nowrap rounded-[var(--radius-chip)] px-3 py-1.5 text-xs text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          >
            {t('nav.themeTooltip')}
          </span>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label={t('nav.themeMenu')}
          className="absolute bottom-0 left-[calc(100%+12px)] z-50 w-64 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <p className="label-mono px-2 pb-2 pt-0.5">{t('nav.themeHeader')}</p>
          <div className="grid grid-cols-2 gap-2">
            {THEME_LIST.map((th) => {
              const active = th.id === theme;
              return (
                <button
                  key={th.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  onClick={() => setTheme(th.id)}
                  className={cx(
                    'group flex flex-col gap-1.5 rounded-[12px] border p-2 text-left transition-all',
                    // i18n-ignore: CSS class names, not text
                    active ? 'border-cta/70 bg-glass-hover' : 'border-line hover:border-line-strong hover:bg-glass',
                  )}
                >
                  <div
                    className="relative h-10 w-full rounded-[8px] border border-white/10"
                    style={{ background: themeGradientCss(th) }}
                  >
                    {active && (
                      <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-cta text-cta-text">
                        <Check size={10} strokeWidth={2.5} />
                      </span>
                    )}
                  </div>
                  <span className="text-xs font-medium text-text">{themeText(th, 'name', t)}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function CliDots() {
  const t = useT();
  const cliTools = useHub((s) => s.cliTools);
  const openDoctor = useHub((s) => s.openDoctor);
  const mode = useHub((s) => s.mode);
  if (mode !== 'live' || cliTools.length === 0) return null;
  const shown = cliTools.filter((c) => c.id === 'claude-code' || c.id === 'antigravity' || c.id === 'opencode' || c.id === 'gh');
  const summary = shown
    .map((tool) => `${tool.label}: ${!tool.installed ? t('nav.cliNotInstalled') : tool.authenticated === false ? t('nav.cliNoSession') : t('nav.cliReady')}`)
    .join(' · ');
  return (
    <button
      type="button"
      onClick={() => openDoctor('doctor')}
      aria-label={t('nav.openDoctor', { summary })}
      className="group relative flex h-7 items-center gap-1 rounded-full border border-line bg-glass px-2 transition-colors hover:border-line-strong hover:bg-glass-hover"
    >
      {shown.map((tool) => (
        <span
          key={tool.id}
          className="h-1.5 w-1.5 rounded-full"
          style={{
            background: !tool.installed ? 'rgb(255 236 214 / 0.22)' : tool.authenticated === false ? color.warning : color.gemini,
          }}
        />
      ))}
      <span
        role="tooltip"
        className="glass pointer-events-none absolute left-[calc(100%+12px)] z-50 whitespace-nowrap rounded-[var(--radius-chip)] px-3 py-1.5 text-xs text-text opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {t('nav.doctorTooltip', { summary })}
      </span>
    </button>
  );
}

export function IconRail() {
  const t = useT();
  return (
    <nav
      aria-label={t('nav.sections')}
      className="flex w-[72px] shrink-0 flex-col items-center gap-2 pb-4 pt-11"
      data-tauri-drag-region
    >
      <div className="mb-4 grid h-11 w-11 place-items-center" aria-hidden>
        <Logo />
      </div>
      {ITEMS.map((it) => (
        <RailButton key={it.id} id={it.id} label={t(it.label)} icon={it.icon} />
      ))}
      <div className="mt-auto flex flex-col items-center gap-3">
        <ThemePopover />
        <RailButton id="settings" label={t('nav.settings')} icon={Settings} />
        <CliDots />
        <XpAvatar />
      </div>
    </nav>
  );
}

/** Nexo interlocking knot mark in warm ivory & champagne gold with central spark. */
export function Logo() {
  return (
    // i18n-ignore: aria-label is the product name
    <svg width="30" height="30" viewBox="0 0 36 36" fill="none" aria-label="Nexo" id="nexo-logo">
      <defs>
        <linearGradient id="nexo-gold" x1="14" y1="6" x2="32" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--logo-a)" />
          <stop offset="100%" stopColor="var(--logo-b)" />
        </linearGradient>
      </defs>
      {/* Back champagne-gold right loop */}
      <path
        d="M30.5 9.5V26.5L13.5 18L30.5 9.5Z"
        stroke="url(#nexo-gold)"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Front warm-ivory left loop */}
      <path
        d="M5.5 9.5V26.5L22.5 18L5.5 9.5Z"
        stroke="var(--color-text)"
        strokeWidth="2.4"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* Over-under weave accent: right bottom ribbon crossing cleanly over left */}
      <path
        d="M15.2 18.85L30.5 26.5"
        stroke="url(#nexo-gold)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      {/* Central 4-point spark */}
      <path d="M18 15.1L18.8 17.2L20.9 18L18.8 18.8L18 20.9L17.2 18.8L15.1 18L17.2 17.2Z" fill="var(--logo-a)" />
    </svg>
  );
}
