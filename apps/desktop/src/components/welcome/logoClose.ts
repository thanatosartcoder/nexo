import { FLY_MS } from './welcomeLogic';
import { reducedMotion } from './sceneTiming';

const PULSE_MS = 1100;
const SPARK_PATH = 'M18 15.1L18.8 17.2L20.9 18L18.8 18.8L18 20.9L17.2 18.8L15.1 18L17.2 17.2Z';

type Rect = { left: number; top: number; width: number; height: number };
type Anim = { finished: Promise<unknown> };
type Frames = Keyframe[];
type Opts = KeyframeAnimationOptions;

/** A throwaway fixed element (the flying spark or the pulse ring) over the app. */
export interface Overlay {
  animate(k: Frames, o: Opts): Anim;
  remove(): void;
}
export interface CloseDeps {
  reduced: () => boolean;
  /** The rail logo, if it exists. */
  logo: () => { getBoundingClientRect(): Rect; animate(k: Frames, o: Opts): Anim } | null;
  /** Adds an overlay of `size` px centred on (x, y). */
  spawn: (kind: 'spark' | 'ring', x: number, y: number, size: number) => Overlay;
}

const centre = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/** Removes the overlay when its animation ends or is cancelled. */
function dispose(o: Overlay, a: Anim) {
  void a.finished.then(
    () => o.remove(),
    () => o.remove(),
  );
}

/**
 * Closing: the rail logo (#nexo-logo) pulses twice (scale only) with a ring of the theme glow growing from it. When
 * Lumi flew too, a spark leaves her for the logo and the pulse waits for the landing. Only transform and opacity move.
 * Nothing happens with reduced motion or without a logo.
 */
export function celebrateClose(flew: boolean, from?: { getBoundingClientRect(): Rect } | null, d: CloseDeps = domDeps()): void {
  if (d.reduced()) return;
  const logo = d.logo();
  if (!logo) return;
  const to = centre(logo.getBoundingClientRect());
  const delay = flew ? FLY_MS : 0;
  if (flew && from) {
    const a = centre(from.getBoundingClientRect());
    const spark = d.spawn('spark', a.x, a.y, 14);
    dispose(
      spark,
      spark.animate(
        [
          { transform: 'translate(0,0) scale(1)', opacity: 1 },
          { transform: `translate(${to.x - a.x}px,${to.y - a.y}px) scale(.8)`, opacity: 1 },
        ],
        { duration: FLY_MS, easing: 'cubic-bezier(.5,0,.3,1)', fill: 'forwards' },
      ),
    );
  }
  logo.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.15)', offset: 0.4 }, { transform: 'scale(1)' }], { duration: PULSE_MS, iterations: 2, delay, easing: 'ease-out' });
  const ring = d.spawn('ring', to.x, to.y, 30);
  dispose(
    ring,
    ring.animate([{ transform: 'scale(.7)', opacity: 0.8 }, { transform: 'scale(1.9)', opacity: 0 }], { duration: PULSE_MS, iterations: 2, delay, easing: 'ease-out' }),
  );
}

function domDeps(): CloseDeps {
  return {
    reduced: () => typeof document === 'undefined' || reducedMotion(),
    logo: () => {
      const el = document.getElementById('nexo-logo');
      return el && typeof el.animate === 'function' ? el : null;
    },
    spawn: (kind, x, y, size) => {
      const el: HTMLElement | SVGSVGElement = kind === 'ring' ? document.createElement('div') : document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      Object.assign(el.style, {
        position: 'fixed',
        left: `${x - size / 2}px`,
        top: `${y - size / 2}px`,
        width: `${size}px`,
        height: `${size}px`,
        zIndex: '70',
        pointerEvents: 'none',
      });
      if (kind === 'ring') {
        Object.assign(el.style, { borderRadius: '50%', border: '2px solid rgb(var(--bg-glow-rgb) / .7)', boxSizing: 'border-box', opacity: '0' });
      } else {
        el.setAttribute('viewBox', '14 14 8 8');
        el.setAttribute('aria-hidden', 'true');
        el.style.filter = 'drop-shadow(0 0 6px var(--logo-a))';
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', SPARK_PATH);
        path.setAttribute('fill', 'var(--logo-a)');
        el.appendChild(path);
      }
      document.body.appendChild(el);
      return el;
    },
  };
}
