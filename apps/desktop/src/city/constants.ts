import { Color } from 'three';
import type { Building, Provider } from '@hub/shared';
import { color, providerColor } from '@hub/ui';

/** World units per earned floor (SPEC §10.1: height = log(LOC) + earned floors). */
export const FLOOR_HEIGHT = 0.55;
export const WINDOW_ROW = 0.5;

export function buildingHeight(b: Building): number {
  return b.baseHeight + b.floorsEarned * FLOOR_HEIGHT;
}

/** First active provider decides the tint (SPEC §10.3); undefined = idle clay. */
export function activeProvider(b: Building): Provider | undefined {
  return b.activeAgents[0]?.provider;
}

export const tint = {
  clay: new Color(color.clayTop),
  claude: new Color(color.claude),
  gemini: new Color(color.gemini),
  opencode: new Color(color.blueprint),
  local: new Color(providerColor.local),
};

/** Deterministic 0..1 noise so windows don't flicker between renders. */
export function hash(n: number): number {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
