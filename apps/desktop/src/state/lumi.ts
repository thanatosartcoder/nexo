import type { Provider, RoutePreview, Task } from '@hub/shared';
import type { LumiMood } from '../components/lumi/types';

export const LUMI_FLASH_MS = 4000;
const QUOTA_SKIPS = new Set(['router.skip.session', 'router.skip.weekly']);

export function allChainsExhausted(preview: RoutePreview[]): boolean {
  return preview.length > 0 && preview.every((r) => !r.chosen && r.steps.length > 0 && r.steps.every((s) => !!s.skipped && QUOTA_SKIPS.has(s.skipped.code)));
}

/** Providers of the running tasks, in list order (`Task` carries no start time), at most eight. */
export function tentacleAgents(tasks: Task[]): Provider[] {
  return tasks
    .filter((t) => t.status === 'running')
    .slice(0, 8)
    .map((t) => t.model.provider);
}

export function lumiMood(x: { running: number; flash?: { mood: 'success' | 'error'; until: number }; exhausted: boolean; now: number }): LumiMood {
  if (x.flash && x.now < x.flash.until) return x.flash.mood;
  if (x.exhausted && x.running === 0) return 'sleeping';
  return x.running > 0 ? 'working' : 'idle';
}
