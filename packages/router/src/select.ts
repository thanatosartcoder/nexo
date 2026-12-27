import { msg, type ModelRef, type Msg, type Provider, type RouteStep } from '@hub/shared';
import type { Projection } from './projection';

export type SkipReason = 'unknownModel' | 'excluded' | 'session' | 'weekly' | 'noRoom' | 'offline' | 'notInstalled';

export interface StepState {
  /** undefined = not in the catalog. */
  model?: ModelRef;
  used5h?: number;
  used7d?: number;
  /** Worst projection among the provider's windows for this task. */
  projection?: Projection;
  /** Local server is down. */
  offline?: boolean;
  /** The provider's adapter exists but is not installed (or signed out); `model` may be undefined. */
  notInstalled?: boolean;
}

export interface PickInput {
  chain: string[];
  /** Manual assignment: always respected (SPEC §7.3). */
  manual?: string;
  states: Map<string, StepState>;
  /** Providers to leave out (e.g. the one that just ran out). */
  exclude?: Provider[];
  /** 5 h usage at which a provider is not used for new work. */
  switchAtPct: number;
}

/**
 * Provider a model id belongs to, from its shape alone (for ids missing from the catalog):
 * `local/…` is local, `claude…` Claude, `gemini…` Gemini, any other `vendor/model` OpenCode.
 */
export function providerOf(id: string): Provider | undefined {
  if (id.startsWith('local/')) return 'local';
  if (id.startsWith('claude')) return 'claude';
  if (id.startsWith('gemini')) return 'gemini';
  if (id.includes('/')) return 'opencode';
  return undefined;
}

function skipFor(s: StepState | undefined, input: PickInput): Msg | undefined {
  // A step can be not installed without a catalog entry: a missing CLI lists no models.
  if (s?.notInstalled) return msg('router.skip.notInstalled');
  if (!s?.model) return msg('router.skip.unknownModel');
  if (s.offline) return msg('router.skip.offline');
  if (input.exclude?.includes(s.model.provider)) return msg('router.skip.excluded');
  if ((s.used5h ?? 0) >= input.switchAtPct) return msg('router.skip.session', { pct: Math.round(s.used5h!) });
  if ((s.used7d ?? 0) >= 100) return msg('router.skip.weekly');
  if (s.projection && !s.projection.taskFits) return msg('router.skip.noRoom');
  return undefined;
}

/** Fase 19: strict priority — the first available step of the chain wins. */
export function pick(input: PickInput): { chosen?: ModelRef; steps: RouteStep[] } {
  if (input.manual) {
    const m = input.states.get(input.manual)?.model;
    if (m) return { chosen: m, steps: [{ model: input.manual }] };
  }
  const steps: RouteStep[] = [];
  for (const id of input.chain) {
    const skipped = skipFor(input.states.get(id), input);
    steps.push(skipped ? { model: id, skipped } : { model: id });
    if (!skipped) return { chosen: input.states.get(id)!.model, steps };
  }
  return { steps };
}
