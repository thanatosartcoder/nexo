import { FLY_MS } from './welcomeLogic';
import { reducedMotion } from './sceneTiming';

const PULSE_MS = 1100;
const SPARK_PATH = 'M18 15.1L18.8 17.2L20.9 18L18.8 18.8L18 20.9L17.2 18.8L15.1 18L17.2 17.2Z';

/**
 * Closing: the rail logo (#nexo-logo) pulses twice, a ring of the theme glow around it. When Lumi flew too, a spark
 * leaves her for the logo and the pulse waits for her landing. Nothing happens with reduced motion or without a logo.
 */
export function celebrateClose(flew: boolean, from?: Element | null): void {
  if (typeof document === 'undefined' || reducedMotion()) return;
  const logo = document.getElementById('nexo-logo');
  if (!logo || typeof logo.animate !== 'function') return;
  const to = logo.getBoundingClientRect();
  if (flew && from) {
    const a = from.getBoundingClientRect();
    flySpark(a.left + a.width / 2, a.top + a.height / 2, to.left + to.width / 2, to.top + to.height / 2);
  }
  const glow = getComputedStyle(logo).getPropertyValue('--bg-glow-rgb').trim() || '201 164 126';
  const ring = (a: number) => `drop-shadow(0 0 ${a * 10}px rgb(${glow} / ${a}))`;
  logo.animate(
    [
      { transform: 'scale(1)', filter: ring(0) },
      { transform: 'scale(1.15)', filter: ring(0.7), offset: 0.4 },
      { transform: 'scale(1)', filter: ring(0) },
    ],
    { duration: PULSE_MS, iterations: 2, delay: flew ? FLY_MS : 0, easing: 'ease-out' },
  );
}

/** A small spark that travels from (x0,y0) to (x1,y1) by transform and removes itself on arrival. */
function flySpark(x0: number, y0: number, x1: number, y1: number): void {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '14 14 8 8');
  svg.setAttribute('aria-hidden', 'true');
  const half = 7;
  Object.assign(svg.style, {
    position: 'fixed',
    left: `${x0 - half}px`,
    top: `${y0 - half}px`,
    width: '14px',
    height: '14px',
    zIndex: '70',
    pointerEvents: 'none',
    filter: 'drop-shadow(0 0 6px var(--logo-a))',
  });
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', SPARK_PATH);
  path.setAttribute('fill', 'var(--logo-a)');
  svg.appendChild(path);
  document.body.appendChild(svg);
  const move = svg.animate(
    [
      { transform: 'translate(0,0) scale(1)', opacity: 1 },
      { transform: `translate(${x1 - x0}px,${y1 - y0}px) scale(.8)`, opacity: 1 },
    ],
    { duration: FLY_MS, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' },
  );
  move.onfinish = () => svg.remove();
}
