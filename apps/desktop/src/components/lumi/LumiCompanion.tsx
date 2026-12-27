import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import type { Provider } from '@hub/shared';
import { Lumi, useMascotEnabled } from './Lumi';
import type { LumiMood } from './types';
import { useHub } from '../../state/store';
import { allChainsExhausted, lumiMood, tentacleAgents } from '../../state/lumi';
import { useT } from '../../i18n';
import { uiText } from '../../state/uiText';

// Only opens on click, so it stays out of the main chunk.
const LumiPanel = lazy(() => import('./LumiPanel').then((m) => ({ default: m.LumiPanel })));

/** Mood, lit tentacles and aria label for Lumi, from stable store selectors. */
export function useLumiState(): { mood: LumiMood; agents: Provider[]; label: string } {
  const t = useT();
  const tasks = useHub((s) => s.tasks);
  const routePreview = useHub((s) => s.routePreview);
  const flash = useHub((s) => s.lumiFlash);
  const [now, setNow] = useState(() => Date.now());
  // A clock only while a flash is live, so an idle app has no timer.
  useEffect(() => {
    if (!flash) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    const stop = setTimeout(() => setNow(Date.now()), Math.max(0, flash.until - Date.now()) + 50);
    return () => {
      clearInterval(id);
      clearTimeout(stop);
    };
  }, [flash]);
  const agents = useMemo(() => tentacleAgents(tasks), [tasks]);
  const exhausted = useMemo(() => allChainsExhausted(routePreview), [routePreview]);
  const mood = lumiMood({ running: agents.length, flash, exhausted, now });
  return { mood, agents, label: t(`lumi.aria.${mood}`, { n: agents.length }) };
}

export function LumiCompanion() {
  const enabled = useMascotEnabled();
  if (!enabled) return null;
  return <Companion />;
}

function Companion() {
  const t = useT();
  const { mood, agents, label } = useLumiState();
  const quotas = useHub((s) => s.quotas);
  const bubbles = useHub((s) => s.lumiBubbles);
  const lumiTick = useHub((s) => s.lumiTick);
  const lumiHover = useHub((s) => s.lumiHover);
  const lumiOpenTarget = useHub((s) => s.lumiOpenTarget);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [overBubble, setOverBubble] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const current = bubbles.current;
  const busy = !!current || bubbles.queue.length > 0;

  // The tick runs only while there is a bubble showing or waiting.
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => lumiTick(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy, lumiTick]);

  // A bubble that appears under the pointer must start paused: pause() ignores "no current".
  const hovered = hover || overBubble;
  const currentId = current?.id;
  useEffect(() => {
    if (currentId !== undefined && hovered) lumiHover(true, Date.now());
  }, [currentId, hovered, lumiHover]);

  const tooltip = useMemo(() => {
    if (agents.length === 0) return t('lumi.tooltip.idle');
    const w = quotas.filter((q) => q.model === '*' && !q.stale).sort((a, b) => b.usedPct - a.usedPct)[0];
    return t('lumi.tooltip.summary', { n: agents.length, quota: w ? t('quotas.pct', { pct: Math.round(w.usedPct) }) : '' });
  }, [agents.length, quotas, t]);

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={tooltip}
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => {
          setHover(true);
        }}
        onMouseLeave={() => {
          setHover(false);
          if (!overBubble) lumiHover(false, Date.now());
        }}
        className="inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-glass-hover"
      >
        <span style={{ display: 'inline-flex', transform: hover ? 'scale(1.15)' : undefined, transition: 'transform .15s' }}>
          <Lumi size="sm" mood={mood} agents={agents} label={label} />
        </span>
      </button>
      {current && !open && (
        <div
          role="status"
          aria-live="polite"
          onMouseEnter={() => setOverBubble(true)}
          onMouseLeave={() => {
            setOverBubble(false);
            if (!hover) lumiHover(false, Date.now());
          }}
          onClick={() => lumiOpenTarget(current)}
          className="absolute left-0 top-[calc(100%+8px)] z-40 flex w-max max-w-[340px] cursor-pointer items-center gap-2 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <Lumi size="md" mood={current.mood} label={label} />
          <span className="pr-2 text-[13px] text-text-2">{uiText(current.text)}</span>
        </div>
      )}
      {open && (
        <Suspense fallback={null}>
          <LumiPanel onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </div>
  );
}
