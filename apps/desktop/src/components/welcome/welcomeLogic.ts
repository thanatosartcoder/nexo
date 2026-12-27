import type { CliToolStatus, Provider } from '@hub/shared';
import type { LumiDock } from '../lumi/lumiDock';

export const ONBOARDING_SEEN_KEY = 'nexo:onboarding-seen';
export const FLY_MS = 600;
export const WELCOME_STEPS = 4;

/** CLIs Nexo drives, in display order, with the provider each one lights up. */
export const KNOWN_CLIS: { id: string; provider: Provider }[] = [
  { id: 'claude-code', provider: 'claude' },
  { id: 'antigravity', provider: 'gemini' },
  { id: 'opencode', provider: 'opencode' },
];

/** Only a fresh live workspace: connected, never seen, and nothing created yet. */
export function shouldOpenWelcome(x: { mode: string; connected: string; seen: boolean; taskCount: number }): boolean {
  return x.mode === 'live' && x.connected === 'ws' && !x.seen && x.taskCount === 0;
}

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

const MARGIN = 20;

/** Translation and scale that take the big Lumi to the centre of her floating dock (same margin and sizes as LumiFloating). */
export function flyDelta(
  from: { left: number; top: number; width: number; height: number },
  dock: LumiDock,
  vw: number,
  vh: number,
): { dx: number; dy: number; scale: number } {
  const px = dock.min ? 28 : 64;
  const cx = dock.corner[1] === 'r' ? vw - MARGIN - px / 2 : MARGIN + px / 2;
  const cy = dock.corner[0] === 'b' ? vh - MARGIN - px / 2 : MARGIN + px / 2;
  return { dx: cx - (from.left + from.width / 2), dy: cy - (from.top + from.height / 2), scale: px / from.width };
}
