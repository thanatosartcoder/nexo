import { Suspense, lazy, useId } from 'react';
import type { Provider } from '@hub/shared';
import { providerColor } from '@hub/ui';
import type { LumiMood, LumiPose, LumiSize } from './types';

export type { LumiMood, LumiPose, LumiSize } from './types';
export { useMascotEnabled } from './useMascot';

// Props only render at lg with a pose, so keep them out of the main chunk.
const PoseAccessory = lazy(() => import('./poses').then((m) => ({ default: m.PoseAccessory })));

const PX: Record<LumiSize, number> = { sm: 28, md: 64, lg: 160 };
/** Mantle gradient per mood (light, mid, dark), from the approved sketch. Shared with the 3D city. */
export const MANTLE: Record<LumiMood, [string, string, string]> = {
  idle: ['#b9c8ff', '#6d8cf0', '#34459c'],
  working: ['#b9c8ff', '#6d8cf0', '#34459c'],
  success: ['#c8ffe0', '#5fd394', '#22794a'],
  error: ['#ffb9b0', '#e06a5e', '#8e2f28'],
  sleeping: ['#c3c9d4', '#7f8899', '#444b58'],
};
const REST = '#4a63c4';
// Eight tentacle paths (from the head rim at y≈54-58 down to y≈82), left to right.
// Index 7 (the last, outermost on the viewer's side) is the tentacle the first-install welcome waves:
// welcomeStyles targets `.lumi-body>g:nth-child(8)`, so keep the order or update that selector.
const TENTACLES = [
  'M30 50 q-16 8 -18 24', 'M34 54 q-12 12 -10 26', 'M40 57 q-6 14 -4 25', 'M46 58 q-2 14 -1 24',
  'M54 58 q2 14 1 24', 'M60 57 q6 14 4 25', 'M66 54 q12 12 10 26', 'M70 50 q16 8 18 24',
];
// Lit order: centre outwards, so 1-2 agents read clearly.
const LIT_ORDER = [3, 4, 2, 5, 1, 6, 0, 7];

function Face({ mood, size }: { mood: LumiMood; size: LumiSize }) {
  const ink = '#141a24';
  const sm = size === 'sm';
  const sw = sm ? 4 : 2.2;
  const line = { fill: 'none', stroke: ink, strokeWidth: sw, strokeLinecap: 'round' } as const;
  const cheeks = !sm && mood !== 'sleeping' && (
    <g fill="#ff9fb0" opacity=".35">
      <ellipse cx="32" cy="48" rx="3.5" ry="2" />
      <ellipse cx="68" cy="48" rx="3.5" ry="2" />
    </g>
  );
  if (mood === 'sleeping')
    return (
      <g {...line}>
        <path d="M34 40 q6 4 12 0M54 40 q6 4 12 0" />
        <path d="M46 49 q4 2 8 0" />
      </g>
    );
  if (mood === 'success')
    return (
      <g>
        <g {...line}>
          <path d="M34 41 q6 -7 12 0M54 41 q6 -7 12 0" />
          <path d="M42 47 q8 8 16 0" />
        </g>
        {cheeks}
      </g>
    );
  if (mood === 'working')
    return (
      <g>
        <g {...line}>
          <path d="M34 39 q6 -5 12 0M54 39 q6 -5 12 0" />
        </g>
        <circle cx="50" cy="49" r={sm ? 2.6 : 2.2} fill={ink} />
        {cheeks}
      </g>
    );
  return (
    <g>
      <g className={mood === 'idle' ? 'lumi-blink' : undefined}>
        <ellipse cx="40" cy="39" rx="6.5" ry="7.5" fill="#fff" />
        <ellipse cx="60" cy="39" rx="6.5" ry="7.5" fill="#fff" />
        <circle cx="40" cy="40" r="3.6" fill={ink} />
        <circle cx="60" cy="40" r="3.6" fill={ink} />
        {!sm && <circle cx="41.2" cy="38.4" r="1.2" fill="#fff" />}
        {!sm && <circle cx="61.2" cy="38.4" r="1.2" fill="#fff" />}
      </g>
      <g {...line}>
        {mood === 'error' ? <path d="M33 29 l11 4M67 29 l-11 4M42 51 q2 -3 4 0 t4 0 t4 0 t4 0" /> : <path d="M44 49 q6 5 12 0" />}
      </g>
      {cheeks}
    </g>
  );
}

function Suckers() {
  return (
    <g fill="#8ea2ec" aria-hidden>
      <circle data-sucker cx="19" cy="66" r="1.5" />
      <circle data-sucker cx="16" cy="71" r="1.3" />
      <circle data-sucker cx="81" cy="66" r="1.5" />
      <circle data-sucker cx="84" cy="71" r="1.3" />
    </g>
  );
}

function Sparkles() {
  return (
    <g fill="#ffd27a">
      <circle className="lumi-rise" cx="20" cy="22" r="2.2" />
      <circle className="lumi-rise" cx="82" cy="18" r="2.6" style={{ animationDelay: '.8s' }} />
      <circle className="lumi-rise" cx="88" cy="40" r="1.8" style={{ animationDelay: '1.6s' }} />
    </g>
  );
}

function Ink() {
  return (
    <g fill="#141a24" opacity=".7">
      <ellipse cx="82" cy="80" rx="8" ry="4" />
      <ellipse cx="92" cy="84" rx="4" ry="2.4" />
    </g>
  );
}

function Zzz() {
  return (
    <g fill="#c3c9d4" fontWeight="700" fontFamily="sans-serif">
      <text className="lumi-rise" x="74" y="20" fontSize="10">z</text>
      <text className="lumi-rise" x="82" y="12" fontSize="7" style={{ animationDelay: '1.2s' }}>z</text>
    </g>
  );
}

export function Lumi({
  mood,
  agents = [],
  size,
  pose = 'default',
  label,
}: {
  mood: LumiMood;
  agents?: Provider[];
  size: LumiSize;
  pose?: LumiPose;
  label: string;
}) {
  const uid = useId().replace(/:/g, '');
  const lit = new Map<number, string>();
  agents.slice(0, 8).forEach((p, i) => lit.set(LIT_ORDER[i]!, providerColor[p] ?? REST));
  const [c0, c1, c2] = MANTLE[mood];
  const w = PX[size];
  const detailed = size !== 'sm';
  return (
    <svg
      role="img"
      aria-label={label}
      data-mood={mood}
      width={w}
      height={(w * 90) / 100}
      viewBox="0 0 100 90"
      className={`lumi lumi-${mood}`}
    >
      <defs>
        <radialGradient id={`lm-${uid}`} cx="38%" cy="28%" r="80%">
          <stop offset="0" stopColor={c0} />
          <stop offset=".5" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </radialGradient>
      </defs>
      <g className="lumi-body" aria-hidden>
        {TENTACLES.map((d, i) => {
          const colour = lit.get(i);
          return (
            <g key={i} className={colour && mood === 'working' ? 'lumi-tentacle-active' : undefined}>
              <path
                d={d}
                stroke={colour ?? (mood === 'sleeping' ? '#5a6475' : REST)}
                strokeWidth={size === 'sm' ? 6 : 5}
                strokeLinecap="round"
                fill="none"
                data-tentacle={colour ? 'lit' : 'rest'}
              />
            </g>
          );
        })}
        {detailed && <Suckers />}
        <path d="M50 12 C72 12 80 30 77 42 C74 54 64 58 50 58 C36 58 26 54 23 42 C20 30 28 12 50 12Z" fill={`url(#lm-${uid})`} />
        {detailed && <ellipse cx="42" cy="22" rx="9" ry="4.5" fill="#fff" opacity=".3" />}
        {detailed && (
          <g fill={c2} opacity=".35">
            <circle cx="64" cy="24" r="3" />
            <circle cx="70" cy="34" r="2" />
            <circle cx="33" cy="32" r="1.6" />
          </g>
        )}
        <Face mood={mood} size={size} />
        {size === 'lg' && pose !== 'default' && (
          <Suspense fallback={null}>
            <PoseAccessory pose={pose} />
          </Suspense>
        )}
        {mood === 'success' && <Sparkles />}
        {mood === 'error' && <Ink />}
        {mood === 'sleeping' && <Zzz />}
      </g>
    </svg>
  );
}
