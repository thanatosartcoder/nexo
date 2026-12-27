import type { RouteStep, Task } from '@hub/shared';

/** Mirrors MAX_CHAIN in @hub/router, duplicated so the Settings chunk does not import the router. */
export const MAX_STEPS = 5;

export function moveStep(chain: string[], index: number, dir: -1 | 1): string[] {
  const to = index + dir;
  if (index < 0 || index >= chain.length || to < 0 || to >= chain.length) return [...chain];
  const next = [...chain];
  [next[index], next[to]] = [next[to]!, next[index]!];
  return next;
}

/** A chain always keeps at least one step. */
export function removeStep(chain: string[], index: number): string[] {
  if (chain.length <= 1) return [...chain];
  return chain.filter((_, i) => i !== index);
}

export function canAdd(chain: string[]): boolean {
  return chain.length < MAX_STEPS;
}

export function addStep(chain: string[], model: string): string[] {
  if (!canAdd(chain) || chain.includes(model)) return [...chain];
  return [...chain, model];
}

export function stepStatus(step: RouteStep | undefined, chosen: string | undefined, model: string): 'chosen' | 'skipped' | 'unreached' {
  if (step?.skipped) return 'skipped';
  if (chosen === model) return 'chosen';
  return 'unreached';
}

export type RouteLine = { n?: number; model?: string; skipped: RouteStep[] };

/**
 * What the task drawer shows about the router's walk. A manual switch starts a run with an explicit model, so the
 * stored walk can describe a model the task no longer has: then nothing is shown rather than a stale step number.
 */
export function routeLine(task: Pick<Task, 'model' | 'routeSteps'>): RouteLine | undefined {
  const steps = task.routeSteps;
  if (!steps?.length) return undefined;
  const skipped = steps.filter((s) => s.skipped);
  const at = steps.findIndex((s) => !s.skipped && s.model === task.model.model);
  if (at >= 0) {
    const before = steps.slice(0, at).filter((s) => s.skipped);
    return steps.length > 1 || before.length ? { n: at + 1, model: steps[at]!.model, skipped: before } : undefined;
  }
  return skipped.length === steps.length ? { skipped } : undefined;
}
