/** Eager (App.tsx) side of the welcome: kept apart so the rest stays in the lazy chunk. */
export const ONBOARDING_SEEN_KEY = 'nexo:onboarding-seen';

/** Only a fresh live workspace: connected, never seen, and nothing created yet. */
export function shouldOpenWelcome(x: { mode: string; connected: string; seen: boolean; taskCount: number }): boolean {
  return x.mode === 'live' && x.connected === 'ws' && !x.seen && x.taskCount === 0;
}
