import { useEffect } from 'react';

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
