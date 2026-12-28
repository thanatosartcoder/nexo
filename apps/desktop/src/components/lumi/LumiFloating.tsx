import { Suspense, lazy, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Lumi, useMascotEnabled } from './Lumi';
import { useLumiState } from './useLumiState';
import { BUBBLE_GAP, dockBox, isDrag, nearestCorner, sectionLift, type LumiCorner } from './lumiDock';
import { useHub } from '../../state/store';
import { useT } from '../../i18n';
import { uiText } from '../../state/uiText';
import { bubbleClickIgnored, type LumiBubble } from '../../state/lumiBubbles';

// Only opens on click, so it stays out of the main chunk.
const LumiPanel = lazy(() => import('./LumiPanel').then((m) => ({ default: m.LumiPanel })));
// The checklist arc and the celebration confetti live in their own small chunk.
const LumiFx = lazy(() => import('./Confetti'));

/** The bubble's "Send to an agent" button: sends the fix without the bubble's own click (open the target, dismiss). */
export function sendFixClick(e: { stopPropagation: () => void }, b: LumiBubble, sendFix: (b: LumiBubble) => void): void {
  e.stopPropagation();
  sendFix(b);
}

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
  // Only a drawer at its spot on the right takes Lumi's corner (not full screen, minimized or dragged away).
  const drawerOpen = useHub((s) => Boolean(s.openTaskId) && s.drawerAtRight);
  // The city is on screen: Lumi herself hides (she lives in the pond), only her bubbles keep coming.
  const cityVisible = useHub((s) => s.section === 'map' && s.mapView === 'city');
  const onPrs = useHub((s) => s.section === 'prs');
  const lumiTick = useHub((s) => s.lumiTick);
  const lumiHover = useHub((s) => s.lumiHover);
  const lumiOpenTarget = useHub((s) => s.lumiOpenTarget);
  const lumiDismiss = useHub((s) => s.lumiDismiss);
  const lumiSendFix = useHub((s) => s.lumiSendFix);
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(false);
  const [overBubble, setOverBubble] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drop = useRef<DOMRect | undefined>(undefined);
  const close = useCallback(() => setOpen(false), []);
  const wrap = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const current = bubbles.current;
  const busy = !!current || bubbles.queue.length > 0;
  const { corner, min } = dock;
  const bottom = corner[0] === 'b';
  const right = corner[1] === 'r';
  const px = min ? 28 : 64;
  // The lift is transform-only so it stays composited.
  const lift = sectionLift(onPrs ? 'prs' : '', corner, globalThis.innerHeight ?? 0);
  const liftTf = lift ? `translateY(-${lift}px)` : '';
  // Only the section-change lift uses the slow transition; while dragging the wrapper follows the pointer with none.
  const slowTr = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? undefined : 'transform .5s ease-out';
  const slide: CSSProperties = { transform: liftTf || undefined, transition: dragging ? 'none' : slowTr };

  // FLIP: the new corner is committed; animate from where she was let go to rest (Web Animations, no state or timers).
  useLayoutEffect(() => {
    const el = wrap.current;
    const from = drop.current;
    if (!el || !from) return;
    drop.current = undefined;
    // Rest without the slow CSS transition (it would outrank the animation and slide from a wrong origin).
    el.style.transition = 'none';
    el.style.transform = liftTf;
    const r = el.getBoundingClientRect();
    el.style.transition = slowTr ?? '';
    const x = from.left - r.left;
    const y = from.top - r.top;
    if (slowTr && isDrag(x, y)) el.animate([{ transform: `translate(${x}px, ${y}px) ${liftTf}` }, { transform: liftTf || 'none' }], { duration: 280, easing: 'ease-out' });
  }, [dragging]);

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

  // Cheap enough to derive per render (renders are rare: no per-pointermove state).
  const w = quotas.filter((q) => q.model === '*' && !q.stale).sort((a, b) => b.usedPct - a.usedPct)[0];
  const tooltip = !agents.length
    ? t('lumi.tooltip.idle')
    : w
      ? t('lumi.tooltip.summary', { n: agents.length, quota: t('quotas.pct', { pct: Math.round(w.usedPct) }) })
      : t('lumi.tooltip.summaryNoQuota', { n: agents.length });

  if (cityVisible && !current) return null;

  const box = dockBox(dock, drawerOpen);
  const place: CSSProperties = {
    position: 'fixed',
    zIndex: 40,
    width: px,
    height: px,
    [box.edge]: box.edgeOffset,
    [box.side]: box.sideOffset,
    ...slide,
    ...(cityVisible ? { pointerEvents: 'none' } : null),
  };

  // Dragging moves the element through style.transform on a ref: no React state per pointermove.
  const endDrag = () => {
    drop.current = wrap.current?.getBoundingClientRect();
    setDragging(false);
  };
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    press.current = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || !wrap.current) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!dragged.current && !isDrag(dx, dy)) return;
    if (!dragged.current) setDragging(true);
    dragged.current = true;
    wrap.current.style.transform = `translate(${dx}px, ${dy}px) ${liftTf}`;
  };
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    if (!press.current) return;
    press.current = null; // capture is released implicitly on pointerup
    if (dragged.current) {
      endDrag();
      const next: LumiCorner = nearestCorner(e.clientX, e.clientY, window.innerWidth, window.innerHeight);
      if (next !== corner) setLumiDock({ ...dock, corner: next });
    } else {
      setOpen((o) => !o);
    }
  };
  const onPointerCancel = () => {
    press.current = null;
    if (dragged.current) endDrag();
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
            style={{ width: px, height: px, touchAction: 'none', userSelect: 'none', cursor: 'grab', ...(dragging && { cursor: 'grabbing', transform: 'scale(1.06)', boxShadow: '0 8px 16px #0006' }) }}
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
              top: -12,
              [right ? 'left' : 'right']: -12,
              width: 20,
              height: 20,
              opacity: hover && !dragging ? 1 : 0,
              transition: 'opacity .15s',
            }}
            className="inline-flex items-center justify-center rounded-full border border-line-strong bg-panel-solid text-[13px] text-text-2"
          >
            <span aria-hidden>{min ? '+' : '\u2212'}</span>
          </button>
        </>
      )}
      {!cityVisible && (
        <Suspense fallback={null}>
          <LumiFx px={px} min={min} />
        </Suspense>
      )}
      {open && !cityVisible && (
        <Suspense fallback={null}>
          <LumiPanel onClose={close} anchor={wrap} placement={bottom ? 'up' : 'down'} align={right ? 'right' : 'left'} />
        </Suspense>
      )}
    </div>
      {current && !open && !dragging && (
        <div
          role="status"
          aria-live="polite"
          onMouseEnter={() => setOverBubble(true)}
          onMouseLeave={() => setOverBubble(false)}
          onClick={(e) => {
            // A click on the disabled "sending" button reaches the bubble: it must not open or dismiss it.
            if (bubbleClickIgnored(e.target, current)) return;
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
            ...slide,
          }}
          className="flex w-max max-w-[340px] cursor-pointer items-center gap-2 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <Lumi size="md" mood={current.mood} label={label} />
          <span className="pr-2 text-[13px] text-text-2">{uiText(current.text)}</span>
          {current.action && (
            <button
              type="button"
              data-lumi-action
              disabled={current.action.state === 'sending'}
              onClick={(e) => sendFixClick(e, current, lumiSendFix)}
              className="rounded-full px-3 text-[12.5px] text-cta hover:bg-glass-hover"
              style={{ minHeight: 32, flexShrink: 0, whiteSpace: 'nowrap', opacity: current.action.state === 'sending' ? 0.6 : undefined }}
            >
              {t(current.action.state === 'sending' ? 'lumi.fix.sending' : 'lumi.fix.send')}
            </button>
          )}
        </div>
      )}
    </>
  );
}
