import type { Effort } from '@hub/shared';

export const EFFORT_FACTOR: Record<Effort, number> = { low: 0.6, medium: 1, high: 1.5 };
export const EFFORT_LABEL: Record<Effort, string> = { low: 'bajo', medium: 'medio', high: 'alto' };

export interface QuotaSample {
  /** Epoch ms. */
  at: number;
  usedPct: number;
}

export interface ProjectionInput {
  usedPct: number;
  /** Epoch ms of the window reset; undefined if unknown. */
  resetsAt?: number;
  now: number;
  /** Samples of this window, any order; only the last hour is used. */
  samples: QuotaSample[];
  effort?: Effort;
  /** Quota % the task is expected to use at medium effort, if known. */
  taskPct?: number;
}

export interface Projection {
  /** %/h over the last hour, scaled by effort. */
  ratePerHour: number;
  /** Expected % at reset (can exceed 100). */
  pctAtReset?: number;
  /** Epoch ms when the window hits 100 %, if before reset. */
  exhaustsAt?: number;
  minutesBeforeReset?: number;
  /** false if finishing the task would push the window past 100 %. */
  taskFits: boolean;
}

const HOUR = 3_600_000;

/** Consumption slope over the last hour from quota samples (%/h, ≥ 0). */
export function hourlyRate(samples: QuotaSample[], now: number): number {
  const recent = samples.filter((s) => s.at >= now - HOUR && s.at <= now).sort((a, b) => a.at - b.at);
  if (recent.length < 2) return 0;
  const first = recent[0]!;
  const last = recent.at(-1)!;
  const span = (last.at - first.at) / HOUR;
  // Under 5 minutes of data the slope is noise.
  if (span < 5 / 60) return 0;
  // A drop means the window reset in between: measure only after it.
  const afterReset = recent.slice(recent.findLastIndex((s, i) => i > 0 && s.usedPct < recent[i - 1]!.usedPct));
  if (afterReset.length >= 2 && afterReset[0] !== first) return hourlyRate(afterReset, now);
  return Math.max(0, (last.usedPct - first.usedPct) / span);
}

/** SPEC §8.4: does the quota reach the reset at the current pace and effort? */
export function project(input: ProjectionInput): Projection {
  const factor = EFFORT_FACTOR[input.effort ?? 'medium'];
  const ratePerHour = hourlyRate(input.samples, input.now) * factor;
  const taskPct = input.taskPct !== undefined ? input.taskPct * factor : undefined;
  const taskFits = taskPct === undefined ? input.usedPct < 100 : input.usedPct + taskPct <= 100;

  if (input.resetsAt === undefined || input.resetsAt <= input.now) return { ratePerHour, taskFits };
  const hoursLeft = (input.resetsAt - input.now) / HOUR;
  const pctAtReset = input.usedPct + ratePerHour * hoursLeft;
  if (ratePerHour <= 0 || pctAtReset < 100) return { ratePerHour, pctAtReset, taskFits };

  const exhaustsAt = input.now + ((100 - input.usedPct) / ratePerHour) * HOUR;
  return {
    ratePerHour,
    pctAtReset,
    exhaustsAt,
    minutesBeforeReset: Math.max(0, Math.round((input.resetsAt - exhaustsAt) / 60_000)),
    taskFits,
  };
}

export interface Forecast {
  text: string;
  tone: 'ok' | 'warn' | 'danger';
}

const WINDOW_LABEL = { '5h': 'Sesión', '7d': 'Semana' } as const;

function duration(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Human messages (SPEC §8.4): "Sesión · se agota 18 min antes del reinicio" and,
 * when a lower effort would make it, "Con esfuerzo medio, Opus duraría hasta después del reinicio."
 */
export function forecast(window: '5h' | '7d', input: ProjectionInput, modelLabel: string): Forecast[] {
  const effort = input.effort ?? 'medium';
  const p = project(input);
  const out: Forecast[] = [];
  if (input.usedPct >= 100) return [{ text: `${WINDOW_LABEL[window]} · agotada`, tone: 'danger' }];
  if (p.minutesBeforeReset === undefined) {
    if (p.pctAtReset !== undefined && p.ratePerHour > 0) {
      out.push({ text: `${WINDOW_LABEL[window]} · llega al reinicio (~${Math.round(p.pctAtReset)} %)`, tone: 'ok' });
    }
    return out;
  }
  out.push({
    text: `${WINDOW_LABEL[window]} · se agota ${duration(p.minutesBeforeReset)} antes del reinicio`,
    tone: p.minutesBeforeReset > 60 ? 'danger' : 'warn',
  });
  for (const lower of (['medium', 'low'] as const).filter((e) => EFFORT_FACTOR[e] < EFFORT_FACTOR[effort])) {
    if (project({ ...input, effort: lower }).minutesBeforeReset === undefined) {
      out.push({ text: `Con esfuerzo ${EFFORT_LABEL[lower]}, ${modelLabel} duraría hasta después del reinicio.`, tone: 'ok' });
      break;
    }
  }
  return out;
}
