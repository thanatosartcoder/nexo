import { msg, type ModelRef, type Msg, type Provider } from '@hub/shared';
import type { Projection } from './projection';

/** Capability tier, comparable to a task level (by API price class). */
const TIERS: Record<string, number> = {
  'claude-haiku-5-5': 1.5,
  'gemini-4-hydrogen': 1.5,
  'claude-sonnet-5-5': 3,
  'gemini-4-neon': 3,
  'claude-opus-5-5': 5,
  'gemini-4-carbon': 5,
};

export function tierOf(model: string): number {
  return TIERS[model] ?? 3;
}

export interface CandidateState {
  model: ModelRef;
  used5h?: number;
  used7d?: number;
  /** Worst projection among the provider's windows for this task. */
  projection?: Projection;
  /** Equivalent USD for the task's estimated tokens. */
  costUsd?: number;
}

export interface Scored {
  model: ModelRef;
  score: number;
  /** Why the candidate was dropped (`router.discard.*`). */
  discarded?: Msg;
}

export const DEFAULT_DEFAULT_BONUS = 0.15;
const COST_WEIGHT = 0.05;

/** Fit between model and level: being underpowered hurts more than overkill. */
export function qualityFor(model: string, level: number): number {
  const tier = tierOf(model);
  return 1 - 0.25 * Math.max(0, level - tier) - 0.05 * Math.max(0, tier - level);
}

/** 0 while there's room; grows fast past 50 % (5 h) and 60 % (7 d). */
export function quotaPenalty(used5h = 0, used7d = 0): number {
  const a = Math.max(0, (used5h - 50) / 50);
  const b = Math.max(0, (used7d - 60) / 40);
  return 0.6 * a * a + 0.4 * b * b;
}

export interface SelectInput {
  level: number;
  candidates: CandidateState[];
  defaultModel: string;
  /** Manual assignment: always respected (SPEC §7.3). */
  manual?: string;
  /** Providers to leave out (e.g. the one that just ran out). */
  exclude?: Provider[];
  /** 5 h usage at which a provider is not used for new work. */
  switchAtPct?: number;
}

/** SPEC §7.3: drop candidates that won't finish, then score quality − quota − cost. */
export function select(input: SelectInput): { chosen?: ModelRef; ranked: Scored[] } {
  if (input.manual) {
    const m = input.candidates.find((c) => c.model.model === input.manual);
    if (m) return { chosen: m.model, ranked: [{ model: m.model, score: 1 }] };
  }
  const limit = input.switchAtPct ?? 95;
  const ranked: Scored[] = input.candidates.map((c) => {
    const base = { model: c.model };
    if (input.exclude?.includes(c.model.provider)) return { ...base, score: -Infinity, discarded: msg('router.discard.excluded') };
    if ((c.used5h ?? 0) >= limit) return { ...base, score: -Infinity, discarded: msg('router.discard.session', { pct: Math.round(c.used5h!) }) };
    if ((c.used7d ?? 0) >= 100) return { ...base, score: -Infinity, discarded: msg('router.discard.weekly') };
    if (c.projection && !c.projection.taskFits) return { ...base, score: -Infinity, discarded: msg('router.discard.noRoom') };
    const score =
      qualityFor(c.model.model, input.level) +
      (c.model.model === input.defaultModel ? DEFAULT_DEFAULT_BONUS : 0) -
      quotaPenalty(c.used5h, c.used7d) -
      // Running out before the reset at the current pace costs up to 0.3.
      (c.projection?.minutesBeforeReset ? Math.min(0.3, c.projection.minutesBeforeReset / 300) : 0) -
      (c.costUsd ?? 0) * COST_WEIGHT;
    return { ...base, score };
  });
  ranked.sort((a, b) => b.score - a.score);
  const chosen = ranked.find((r) => !r.discarded)?.model;
  return { chosen, ranked };
}
