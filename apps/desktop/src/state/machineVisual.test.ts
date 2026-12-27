import { describe, expect, it } from 'vitest';
import type { LocalModelFit, MachineInfo } from '@hub/shared';
import { diskBar, fitBar, machineFinish, machineFromEvent, machineShape, pct, ramBar, screenLines } from './machineVisual';

const M: MachineInfo = { totalRamGb: 24, freeRamGb: 13.4, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 83.5, diskTotalGb: 460.4, vendor: 'Apple', model: 'MacBook Air', formFactor: 'laptop' };
const fit = (id: string, extra: Partial<LocalModelFit>): LocalModelFit => ({ id, cloud: false, fit: 'unknown', agent: 'unknown', notes: [], ...extra });

describe('machineVisual', () => {
  it('pct clamps to 0–100 and survives a zero total', () => {
    expect(pct(6, 24)).toBe(25);
    expect(pct(30, 24)).toBe(100);
    expect(pct(-1, 24)).toBe(0);
    expect(pct(1, 0)).toBe(0);
    expect(pct(1, 3)).toBe(33.3);
  });
  it('ramBar fills the used part and ticks each local model by its estimated memory', () => {
    const r = ramBar(M, [
      fit('qwen3:14b', { needGb: 15.2, fit: 'tight' }),
      fit('gemma4:31b-cloud', { cloud: true }),
      fit('gemma4:e4b', { needGb: 12.1, fit: 'good' }),
      fit('nodata', {}),
      fit('huge', { needGb: 40, fit: 'no' }),
    ]);
    expect(r.usedGb).toBe(10.6);
    expect(r.usedPct).toBe(44.2);
    expect(r.ticks.map((t) => t.id)).toEqual(['gemma4:e4b', 'qwen3:14b', 'huge']);
    expect(r.ticks[0]).toMatchObject({ pct: 50.4, fit: 'good' });
    expect(r.ticks[2]).toMatchObject({ pct: 100, fit: 'no' });
  });
  it('diskBar needs the total disk', () => {
    expect(diskBar(M)).toEqual({ freeGb: 83.5, totalGb: 460.4, usedPct: 81.9 });
    expect(diskBar({ ...M, diskTotalGb: undefined })).toBeUndefined();
    expect(diskBar({ ...M, diskFreeGb: undefined })).toBeUndefined();
  });
  it('fitBar colours by verdict and sizes by memory against total RAM', () => {
    expect(fitBar(fit('a', { fit: 'good', needGb: 12 }), 24)).toEqual({ className: 'bg-gemini', pct: 50 });
    expect(fitBar(fit('a', { fit: 'tight', needGb: 18 }), 24)).toEqual({ className: 'bg-warning', pct: 75 });
    expect(fitBar(fit('a', { fit: 'no', needGb: 48 }), 24)).toEqual({ className: 'bg-danger', pct: 100 });
    expect(fitBar(fit('a', {}), 24)).toEqual({ className: 'bg-text-muted', pct: 0 });
  });
  it('machineShape picks the geometry per form factor, a monitor when unknown', () => {
    expect(machineShape('laptop')).toBe('laptop');
    expect(machineShape('mini')).toBe('mini');
    expect(machineShape('desktop')).toBe('allInOne');
    expect(machineShape('tower')).toBe('tower');
    expect(machineShape('unknown')).toBe('monitor');
    expect(machineShape(undefined)).toBe('monitor');
  });
  it('aluminum for Apple, graphite otherwise', () => {
    expect(machineFinish('Apple')).toBe('aluminum');
    expect(machineFinish('LENOVO')).toBe('graphite');
    expect(machineFinish(undefined)).toBe('graphite');
  });
  it('screenLines: vendor, model and chip, skipping what is missing', () => {
    expect(screenLines(M)).toEqual(['Apple', 'MacBook Air', 'Apple M4']);
    expect(screenLines({ ...M, vendor: undefined, model: undefined, chip: 'unknown' })).toEqual([]);
    expect(screenLines({ ...M, vendor: undefined, model: undefined, chip: 'Intel(R) Core(TM) i7' })).toEqual(['Intel(R) Core(TM) i7']);
  });
  it('machineFromEvent takes the machine from machine.info and from a test result that carries one', () => {
    expect(machineFromEvent({ t: 'machine.info', machine: M })).toBe(M);
    expect(machineFromEvent({ t: 'local.testResult', ok: true, ids: [], machine: M })).toBe(M);
    expect(machineFromEvent({ t: 'local.testResult', ok: false, ids: [] })).toBeUndefined();
    expect(machineFromEvent({ t: 'models.updated' } as never)).toBeUndefined();
  });
});
