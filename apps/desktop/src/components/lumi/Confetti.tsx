import { useCallback, useEffect, useRef, useState } from 'react';
import { useHub } from '../../state/store';

export const CONFETTI_MS = 1100;
const COLORS = ['var(--color-gemini)', 'var(--color-gold)', 'var(--color-claude)', 'var(--color-blueprint)', 'var(--color-cta)'];
const PIECES = 14;

const reduced = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A one-shot burst around Lumi: pure CSS, gone after CONFETTI_MS. Nothing at all with reduced motion. */
export function Confetti({ onDone }: { onDone: () => void }) {
  const skip = reduced();
  useEffect(() => {
    const id = setTimeout(onDone, skip ? 0 : CONFETTI_MS);
    return () => clearTimeout(id);
  }, [onDone, skip]);
  if (skip) return null;
  return (
    <span aria-hidden style={{ position: 'absolute', left: '50%', top: '50%', width: 0, height: 0, pointerEvents: 'none' }}>
      <style>{`@keyframes nx-lc-burst{from{transform:translate(0,0) rotate(0);opacity:1}to{transform:translate(var(--nx-x),var(--nx-y)) rotate(var(--nx-r));opacity:0}}.nx-lc-bit{animation:nx-lc-burst ${CONFETTI_MS}ms cubic-bezier(.2,.7,.3,1) forwards}`}</style>
      {Array.from({ length: PIECES }, (_, i) => {
        // Fixed fan so renders are deterministic: angle spread over the upper half-plane, alternating distance.
        const a = (Math.PI * (i + 0.5)) / PIECES + Math.PI;
        const d = i % 2 ? 54 : 38;
        return (
          <span
            key={i}
            className="nx-lc-bit"
            style={
              {
                position: 'absolute',
                left: -3,
                top: -3,
                width: 6,
                height: i % 3 ? 6 : 3,
                borderRadius: i % 3 === 1 ? 3 : 1,
                background: COLORS[i % COLORS.length],
                '--nx-x': `${Math.round(Math.cos(a) * d)}px`,
                '--nx-y': `${Math.round(Math.sin(a) * d + 14)}px`,
                '--nx-r': `${(i % 2 ? 1 : -1) * (120 + i * 17)}deg`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </span>
  );
}

const RING_R = 29;
const RING_C = 2 * Math.PI * RING_R;

/** Quiet progress around the floating Lumi: a thin arc, drawn once a step is done and never animated at rest. */
export function ChecklistArc({ px, left }: { px: number; left: number }) {
  return (
    <svg aria-hidden width={px} height={px} viewBox="0 0 64 64" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} data-checklist-arc={6 - left}>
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
        strokeDashoffset={(RING_C * left) / 6}
        transform="rotate(-90 32 32)"
      />
    </svg>
  );
}

/** Everything Lumi adds around herself for the checklist: the quiet arc, and confetti when a step is celebrated. */
export default function LumiFx({ px, min }: { px: number; min: boolean }) {
  const left = useHub((s) => 6 - s.checklist.done.length);
  const off = useHub((s) => s.checklist.dismissed);
  const cheer = useHub((s) => (s.lumiBubbles.current?.celebrate ? s.lumiBubbles.current.id : undefined));
  // The bubble id the confetti is for; cleared when it ends.
  const [shown, setShown] = useState<number | undefined>();
  // The cheer already current at mount belongs to the past (left the city and came back): only new ones burst.
  const initial = useRef(cheer);
  useEffect(() => {
    if (cheer !== undefined && cheer !== initial.current) setShown(cheer);
  }, [cheer]);
  const end = useCallback(() => setShown(undefined), []);
  return (
    <>
      {!min && !off && left > 0 && left < 6 && <ChecklistArc px={px} left={left} />}
      {shown !== undefined && <Confetti key={shown} onDone={end} />}
    </>
  );
}
