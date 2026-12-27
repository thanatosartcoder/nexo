import { describe, expect, it } from 'vitest';
import type { MachineInfo } from '@hub/shared';
import { SCREEN_H, SCREEN_W, screenContent, screenLayout } from './machineScreen';

const M: MachineInfo = { totalRamGb: 24, freeRamGb: 13.4, chip: 'Apple M4', unifiedMemory: true, vendor: 'Apple', model: 'MacBook Air', formFactor: 'laptop' };
const MENU = { file: 'Archivo', edit: 'Editar', view: 'Ver', window: 'Ventana' };
const at = new Date(2026, 11, 27, 9, 5);

describe('machineScreen', () => {
  it('content: generic menu with the translated labels, a static clock and the window data', () => {
    const c = screenContent({ machine: M, menu: MENU, now: at, modelIds: ['gemma4:e4b', 'qwen3:14b', 'third'] });
    expect(c.menu).toEqual(['Nexo', 'Archivo', 'Editar', 'Ver', 'Ventana']);
    expect(c.clock).toBe('09:05');
    expect(c.title).toBe('Apple · MacBook Air');
    expect(c.chip).toBe('Apple M4');
    expect(c.ramPct).toBe(44.2);
    expect(c.ramLabel).toBe('10.6 / 24 GB');
    expect(c.rows).toEqual(['gemma4:e4b', 'qwen3:14b']);
  });
  it('content: no menu labels or models still draws, with placeholder rows and the chip as title', () => {
    const c = screenContent({ machine: { ...M, vendor: undefined, model: undefined }, now: at });
    expect(c.menu).toEqual(['Nexo']);
    expect(c.title).toBe('Apple M4');
    expect(c.rows).toEqual([]);
    expect(c.placeholderRows).toBe(2);
    expect(screenContent({ machine: { ...M, chip: 'unknown', vendor: undefined, model: undefined }, now: at }).chip).toBe('');
  });
  it('layout: menu bar on top, window centred between it and the dock, all inside the screen', () => {
    const l = screenLayout(SCREEN_W, SCREEN_H);
    expect(SCREEN_W).toBe(1024);
    expect(SCREEN_H).toBe(640);
    expect(l.menuBar).toEqual({ x: 0, y: 0, w: 1024, h: l.menuBar.h });
    expect(l.window.x + l.window.w / 2).toBeCloseTo(512, 0);
    expect(l.window.y).toBeGreaterThan(l.menuBar.h);
    expect(l.window.y + l.window.h).toBeLessThan(l.dock.y);
    expect(l.dock.y + l.dock.h).toBeLessThanOrEqual(640);
    expect(l.dock.icons).toHaveLength(5);
    for (const i of l.dock.icons) {
      expect(i.x).toBeGreaterThanOrEqual(l.dock.x);
      expect(i.x + i.size).toBeLessThanOrEqual(l.dock.x + l.dock.w);
    }
  });
});
