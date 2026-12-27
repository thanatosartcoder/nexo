import type { FitVerdict, HubEvent, LocalModelFit, MachineFormFactor, MachineInfo } from '@hub/shared';

/** Pure helpers for the "Your machine and models" visual: bar sizes, colours and the 3D shape. */

const round1 = (n: number) => Math.round(n * 10) / 10;

/** `part` as a percentage of `total`, clamped to 0–100 and rounded to one decimal. */
export function pct(part: number, total: number): number {
  if (!(total > 0)) return 0;
  return round1(Math.min(100, Math.max(0, (part / total) * 100)));
}

export interface RamTick {
  id: string;
  needGb: number;
  pct: number;
  fit: FitVerdict;
}

/** RAM in use (total minus available) and one tick per installed local model at its estimated memory. */
export function ramBar(m: MachineInfo, fits: LocalModelFit[] = []): { usedGb: number; usedPct: number; ticks: RamTick[] } {
  const usedGb = round1(Math.max(0, m.totalRamGb - m.freeRamGb));
  const ticks = fits
    .filter((f) => !f.cloud && f.needGb !== undefined)
    .map((f) => ({ id: f.id, needGb: f.needGb!, pct: pct(f.needGb!, m.totalRamGb), fit: f.fit }))
    .sort((a, b) => a.needGb - b.needGb);
  return { usedGb, usedPct: pct(usedGb, m.totalRamGb), ticks };
}

export function diskBar(m: MachineInfo): { freeGb: number; totalGb: number; usedPct: number } | undefined {
  if (m.diskFreeGb === undefined || m.diskTotalGb === undefined) return undefined;
  return { freeGb: m.diskFreeGb, totalGb: m.diskTotalGb, usedPct: pct(m.diskTotalGb - m.diskFreeGb, m.diskTotalGb) };
}

const FIT_CLASS: Record<FitVerdict, string> = { good: 'bg-gemini', tight: 'bg-warning', no: 'bg-danger', unknown: 'bg-text-muted' };

/** Background class for a verdict (success, warning, danger, muted). */
export function fitClass(fit: FitVerdict): string {
  return FIT_CLASS[fit];
}

/** The small bar of a model card: its estimated memory against total RAM, coloured by verdict; empty without an estimate. */
export function fitBar(f: LocalModelFit, totalRamGb: number): { className: string; pct: number } {
  return { className: FIT_CLASS[f.fit], pct: f.needGb === undefined ? 0 : pct(f.needGb, totalRamGb) };
}

export type MachineShape = 'laptop' | 'mini' | 'allInOne' | 'tower' | 'monitor';
const SHAPES: Record<MachineFormFactor, MachineShape> = { laptop: 'laptop', mini: 'mini', desktop: 'allInOne', tower: 'tower', unknown: 'monitor' };

/** The procedural geometry to draw. Older cores send no form factor: a plain monitor. */
export function machineShape(f: MachineFormFactor | undefined): MachineShape {
  return SHAPES[f ?? 'unknown'];
}

export function machineFinish(vendor: string | undefined): 'aluminum' | 'graphite' {
  return vendor === 'Apple' ? 'aluminum' : 'graphite';
}

/** The three lines painted on the screen (data, not translated). Brand as text only; never a logo. */
export function screenLines(m: MachineInfo): string[] {
  return [m.vendor, m.model, m.chip === 'unknown' ? undefined : m.chip].filter((s): s is string => !!s);
}

/** The machine an event carries for the store: `machine.info`, or a `local.testResult` that has one. */
export function machineFromEvent(e: HubEvent): MachineInfo | undefined {
  if (e.t === 'machine.info') return e.machine;
  if (e.t === 'local.testResult') return e.machine;
  return undefined;
}
