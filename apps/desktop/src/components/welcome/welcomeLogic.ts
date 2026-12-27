import type { CliToolStatus, Provider } from '@hub/shared';
import { dockBox, type LumiDock } from '../lumi/lumiDock';
import { ONBOARDING_SEEN_KEY } from './welcomeGate';

export const FLY_MS = 600;
export const WELCOME_STEPS = 4;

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
      if (o?.fly === false || d.reducedMotion() || d.fly() === false) {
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
