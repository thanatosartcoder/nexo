import type { CliToolStatus, Provider } from '@hub/shared';
import { dockBox, type LumiDock } from '../lumi/lumiDock';
import { ONBOARDING_SEEN_KEY } from './welcomeGate';

export const FLY_MS = 600;
/** Steps are 0-based (0..5): hello, features, AIs, project, quick settings, first step. */
export const WELCOME_STEPS = 6;

/** Horizontal position (vw) of the background glow on each step, so it drifts as you advance. */
export const GLOW_X = [50, 25, 70, 40, 60, 50] as const;

/** Moves the glow by transform only (motion rule: never animate geometry). */
export function glowTransform(step: number): string {
  return `translateX(calc(${GLOW_X[step] ?? 50}vw - 50%))`;
}

/** Steps that show the big Lumi (1, 3 and 6): the only ones she can fly to her dock from. */
const LUMI_STEPS: readonly number[] = [0, 2, 5];

/**
 * Whether closing flies Lumi to her dock. Steps 2, 4 and 5 show no Lumi, so closing there (Skip, Escape) is an
 * instant close: no Lumi is added just to fly her. Never over the city (it hides her dock) or with the mascot off.
 */
export function shouldFly(x: { step: number; cityVisible: boolean; mascotOn: boolean }): boolean {
  return x.mascotOn && !x.cityVisible && LUMI_STEPS.includes(x.step);
}

/** The features step 2 tells as stories (keys under welcome.features.<id>). */
export const FEATURE_IDS = ['city', 'worktrees', 'router', 'context', 'flows', 'tickets'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];

/** Feature chips are stored as one `a|b|c` string per language. */
export function chipList(s: string): string[] {
  return s
    .split('|')
    .map((x) => x.trim())
    .filter(Boolean);
}

/** CLIs Nexo drives, in display order, with the provider each one lights up. */
export const KNOWN_CLIS: { id: string; provider: Provider }[] = [
  { id: 'claude-code', provider: 'claude' },
  { id: 'antigravity', provider: 'gemini' },
  { id: 'opencode', provider: 'opencode' },
];

/** Providers ready to work: installed CLIs that are not signed out, plus the local AI when configured. */
export function readyProviders(cliTools: CliToolStatus[], localConfigured: boolean): Provider[] {
  const out: Provider[] = [];
  for (const k of KNOWN_CLIS) {
    const c = cliTools.find((t) => t.id === k.id);
    if (c && c.installed && c.authenticated !== false) out.push(k.provider);
  }
  if (localConfigured) out.push('local');
  return out;
}

/** Translation and scale that take the big Lumi to the centre of her floating dock (same margin and sizes as LumiFloating). */
export function flyDelta(
  from: { left: number; top: number; width: number; height: number },
  dock: LumiDock,
  vw: number,
  vh: number,
): { dx: number; dy: number; scale: number } {
  // The welcome covers the task drawer, so it is never open here.
  const { px, edge, side, edgeOffset, sideOffset } = dockBox(dock, false);
  const cx = side === 'right' ? vw - sideOffset - px / 2 : sideOffset + px / 2;
  const cy = edge === 'bottom' ? vh - edgeOffset - px / 2 : edgeOffset + px / 2;
  return { dx: cx - (from.left + from.width / 2), dy: cy - (from.top + from.height / 2), scale: px / from.width };
}

export interface FinisherDeps {
  /** Resolved lazily: reading `localStorage` itself can throw. */
  storage: () => Pick<Storage, 'setItem'> | undefined;
  reducedMotion: () => boolean;
  /** Starts the fly animation; return false when there is nothing to animate. */
  fly: () => boolean | void;
  close: () => void;
  /** Called once when finishing starts, with whether Lumi flies (the closing spark and logo pulse hang off it). */
  celebrate?: (flew: boolean) => void;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

/** Marks the welcome as seen, then closes it (after the fly animation unless skipped). Idempotent. */
export function createFinisher(d: FinisherDeps): { finish: (o?: { fly?: boolean }) => void; cancel: () => void } {
  let done = false;
  let timer: unknown;
  return {
    finish(o) {
      if (done) return;
      done = true;
      try {
        d.storage()?.setItem(ONBOARDING_SEEN_KEY, '1');
      } catch {
        /* private mode: it will show again */
      }
      const flew = !(o?.fly === false || d.reducedMotion() || d.fly() === false);
      d.celebrate?.(flew);
      if (!flew) {
        d.close();
        return;
      }
      timer = d.setTimeout(d.close, FLY_MS);
    },
    cancel() {
      if (timer !== undefined) d.clearTimeout(timer);
      timer = undefined;
    },
  };
}
