import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Lumi, useMascotEnabled } from './Lumi';
import { useLumiState } from './useLumiState';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { uiText } from '../../state/uiText';

// Only opens on click, so it stays out of the main chunk.
const LumiPanel = lazy(() => import('./LumiPanel').then((m) => ({ default: m.LumiPanel })));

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
  const lumiDismiss = useHub((s) => s.lumiDismiss);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [overBubble, setOverBubble] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const wrap = useRef<HTMLDivElement>(null);
  const current = bubbles.current;
  const busy = !!current || bubbles.queue.length > 0;

  // The tick runs only while there is a bubble showing or waiting.
  useEffect(() => {
    if (!busy) return;
    const id = setInterval(() => lumiTick(Date.now()), 500);
    return () => clearInterval(id);
  }, [busy, lumiTick]);

  // The queue waits while the pointer is on Lumi or its bubble, or while the panel is open.
  // Re-run per bubble: one that appears while paused must start paused, since pause() ignores "no current".
  const paused = hover || overBubble || open;
  const currentId = current?.id;
  useEffect(() => {
    lumiHover(paused, Date.now());
  }, [currentId, paused, lumiHover]);

  const tooltip = useMemo(() => {
    if (agents.length === 0) return t('lumi.tooltip.idle');
    const w = quotas.filter((q) => q.model === '*' && !q.stale).sort((a, b) => b.usedPct - a.usedPct)[0];
    return w
      ? t('lumi.tooltip.summary', { n: agents.length, quota: t('quotas.pct', { pct: Math.round(w.usedPct) }) })
      : t('lumi.tooltip.summaryNoQuota', { n: agents.length });
  }, [agents.length, quotas, t]);

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        title={tooltip}
        onClick={() => setOpen((o) => !o)}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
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
          onMouseLeave={() => setOverBubble(false)}
          onClick={() => {
            lumiOpenTarget(current);
            // The bubble unmounts under the pointer, so no mouseleave will clear the hover pause.
            setOverBubble(false);
            lumiDismiss();
          }}
          // Above the z-50 modals and toasts, so a bubble is never shown (and expired) behind them.
          style={{ zIndex: 55 }}
          className="absolute left-0 top-[calc(100%+8px)] flex w-max max-w-[340px] cursor-pointer items-center gap-2 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <Lumi size="md" mood={current.mood} label={label} />
          <span className="pr-2 text-[13px] text-text-2">{uiText(current.text)}</span>
        </div>
      )}
      {open && (
        <Suspense fallback={null}>
          <LumiPanel onClose={close} anchor={wrap} />
        </Suspense>
      )}
    </div>
  );
}
