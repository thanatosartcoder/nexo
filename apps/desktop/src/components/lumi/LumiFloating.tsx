import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Lumi, useMascotEnabled } from './Lumi';
import { useLumiState } from './useLumiState';
import { BUBBLE_GAP, dockBox, isDrag, nearestCorner, type LumiCorner } from './lumiDock';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { uiText } from '../../state/uiText';
import { CHECKLIST } from '../../state/checklist';

// Only opens on click, so it stays out of the main chunk.
const LumiPanel = lazy(() => import('./LumiPanel').then((m) => ({ default: m.LumiPanel })));
// Only mounts when a checklist step is celebrated.
const Confetti = lazy(() => import('./Confetti').then((m) => ({ default: m.Confetti })));

const isCheer = (b?: { text: unknown }): boolean => !!(b?.text as { key?: string } | undefined)?.key?.startsWith('lumi.bubble.cheer');
const RING_R = 29;
const RING_C = 2 * Math.PI * RING_R;

export function LumiFloating() {
  const enabled = useMascotEnabled();
  // While the first-install welcome is open Lumi stays out of the way (she is the big one there).
  const welcomeOpen = useHub((s) => s.welcomeOpen);
  if (!enabled || welcomeOpen) return null;
  return <Floating />;
}

function Floating() {
  const t = useT();
  const { mood, agents, label } = useLumiState();
  const quotas = useHub((s) => s.quotas);
  const bubbles = useHub((s) => s.lumiBubbles);
  const dock = useHub((s) => s.lumiDock);
  const setLumiDock = useHub((s) => s.setLumiDock);
  const drawerOpen = useHub((s) => Boolean(s.openTaskId));
  // The city is on screen: Lumi herself hides (she lives in the pond), only her bubbles keep coming.
  const cityVisible = useHub((s) => s.section === 'map' && s.mapView === 'city');
  const lumiTick = useHub((s) => s.lumiTick);
  const lumiHover = useHub((s) => s.lumiHover);
  const lumiOpenTarget = useHub((s) => s.lumiOpenTarget);
  const lumiDismiss = useHub((s) => s.lumiDismiss);
  const stepsLeft = useHub((s) => CHECKLIST.length - s.checklist.done.length);
  const checklistHidden = useHub((s) => s.checklist.dismissed);
  const [open, setOpen] = useState(false);
  // The bubble id the confetti is for; cleared when it ends.
  const [confetti, setConfetti] = useState<number | undefined>();
  const endConfetti = useCallback(() => setConfetti(undefined), []);
  const [hover, setHover] = useState(false);
  const [overBubble, setOverBubble] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const wrap = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; id: number } | null>(null);
  const dragged = useRef(false);
  const current = bubbles.current;
  const busy = !!current || bubbles.queue.length > 0;
  const { corner, min } = dock;
  const bottom = corner[0] === 'b';
  const right = corner[1] === 'r';
  const px = min ? 28 : 64;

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

  const cheerId = isCheer(current) ? current?.id : undefined;
  useEffect(() => {
    if (cheerId !== undefined) setConfetti(cheerId);
  }, [cheerId]);

  const tooltip = useMemo(() => {
    if (agents.length === 0) return t('lumi.tooltip.idle');
    const w = quotas.filter((q) => q.model === '*' && !q.stale).sort((a, b) => b.usedPct - a.usedPct)[0];
    return w
      ? t('lumi.tooltip.summary', { n: agents.length, quota: t('quotas.pct', { pct: Math.round(w.usedPct) }) })
      : t('lumi.tooltip.summaryNoQuota', { n: agents.length });
  }, [agents.length, quotas, t]);

  if (cityVisible && !current) return null;

  const box = dockBox(dock, drawerOpen);
  const place: CSSProperties = {
    position: 'fixed',
    zIndex: 40,
    width: px,
    height: px,
    [box.edge]: box.edgeOffset,
    [box.side]: box.sideOffset,
    ...(cityVisible ? { pointerEvents: 'none' } : null),
  };

  // Dragging moves the element through style.transform on a ref: no React state per pointermove.
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    dragged.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || !wrap.current) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!dragged.current && !isDrag(dx, dy)) return;
    dragged.current = true;
    wrap.current.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    e.currentTarget.releasePointerCapture(p.id);
    if (dragged.current) {
      if (wrap.current) wrap.current.style.transform = '';
      const next: LumiCorner = nearestCorner(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
      if (next !== corner) setLumiDock({ ...dock, corner: next });
    } else {
      setOpen((o) => !o);
    }
  };
  const onPointerCancel = () => {
    press.current = null;
    if (wrap.current) wrap.current.style.transform = '';
  };

  return (
    <>
    <div
      ref={wrap}
      style={place}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onFocus={() => setHover(true)}
      onBlur={() => setHover(false)}
    >
      {!cityVisible && (
        <>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={open}
            title={tooltip}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            // Pointer clicks are handled on pointerup (so a drag is not a click); this is the keyboard path.
            onClick={(e) => e.detail === 0 && setOpen((o) => !o)}
            style={{ width: px, height: px, touchAction: 'none', cursor: 'grab' }}
            className="inline-flex items-center justify-center rounded-full hover:bg-glass-hover"
          >
            <span style={{ display: 'inline-flex', transform: hover ? 'scale(1.1)' : undefined, transition: 'transform .15s' }}>
              <Lumi size={min ? 'sm' : 'md'} mood={mood} agents={agents} label={label} />
            </span>
          </button>
          <button
            type="button"
            aria-label={min ? t('lumi.dock.restore') : t('lumi.dock.minimize')}
            onClick={() => {
              setOpen(false);
              setLumiDock({ ...dock, min: !min });
            }}
            style={{
              position: 'absolute',
              top: -6,
              [right ? 'left' : 'right']: -6,
              width: 20,
              height: 20,
              opacity: hover ? 1 : 0,
              transition: 'opacity .15s',
            }}
            className="inline-flex items-center justify-center rounded-full border border-line-strong bg-panel-solid text-[13px] text-text-2"
          >
            <span aria-hidden>{min ? '+' : '\u2212'}</span>
          </button>
        </>
      )}
      {!cityVisible && !min && !checklistHidden && stepsLeft > 0 && stepsLeft < CHECKLIST.length && (
        // Quiet progress: a thin arc around Lumi, drawn only once a step is done and never animated at rest.
        <svg
          aria-hidden
          width={px}
          height={px}
          viewBox="0 0 64 64"
          style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          data-checklist-arc={CHECKLIST.length - stepsLeft}
        >
          <circle
            cx="32"
            cy="32"
            r={RING_R}
            fill="none"
            stroke="var(--color-gemini)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeOpacity="0.7"
            strokeDasharray={RING_C}
            strokeDashoffset={RING_C * (stepsLeft / CHECKLIST.length)}
            transform="rotate(-90 32 32)"
          />
        </svg>
      )}
      {confetti !== undefined && !cityVisible && (
        <Suspense fallback={null}>
          <Confetti key={confetti} onDone={endConfetti} />
        </Suspense>
      )}
      {open && !cityVisible && (
        <Suspense fallback={null}>
          <LumiPanel onClose={close} anchor={wrap} placement={bottom ? 'up' : 'down'} align={right ? 'right' : 'left'} />
        </Suspense>
      )}
    </div>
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
          // Its own fixed sibling (not inside Lumi's stacking-context wrapper) so its zIndex of 55 really clears the modals and toasts.
          style={{
            position: 'fixed',
            zIndex: 55,
            [box.edge]: box.edgeOffset + px + BUBBLE_GAP,
            [box.side]: box.sideOffset,
          }}
          className="flex w-max max-w-[340px] cursor-pointer items-center gap-2 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <Lumi size="md" mood={current.mood} label={label} />
          <span className="pr-2 text-[13px] text-text-2">{uiText(current.text)}</span>
        </div>
      )}
    </>
  );
}
