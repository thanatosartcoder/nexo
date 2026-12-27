import { describe, expect, it } from 'vitest';
import { LUMI_DOCK_KEY, isDrag, nearestCorner, readLumiDock, writeLumiDock } from './lumiDock';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('lumiDock', () => {
  it('picks the corner of the quadrant the point falls in', () => {
    expect(nearestCorner(900, 700, 1000, 800)).toBe('br');
    expect(nearestCorner(100, 700, 1000, 800)).toBe('bl');
    expect(nearestCorner(900, 100, 1000, 800)).toBe('tr');
    expect(nearestCorner(100, 100, 1000, 800)).toBe('tl');
    expect(nearestCorner(500, 400, 1000, 800)).toBe('br');
  });
  it('treats less than 4 px as a click', () => {
    expect(isDrag(3, 0)).toBe(false);
    expect(isDrag(3, 3)).toBe(true);
  });
  it('defaults to bottom-right, expanded', () => {
    expect(readLumiDock(mem())).toEqual({ corner: 'br', min: false });
  });
  it('round-trips a written dock', () => {
    const s = mem();
    writeLumiDock({ corner: 'tl', min: true }, s);
    expect(readLumiDock(s)).toEqual({ corner: 'tl', min: true });
  });
  it('ignores unknown values and storage errors', () => {
    const s = mem();
    s.setItem(LUMI_DOCK_KEY, 'zz:min');
    expect(readLumiDock(s)).toEqual({ corner: 'br', min: false });
    s.setItem(LUMI_DOCK_KEY, '');
    expect(readLumiDock(s)).toEqual({ corner: 'br', min: false });
    expect(readLumiDock({ getItem: () => { throw new Error('denied'); } })).toEqual({ corner: 'br', min: false });
  });
  it('survives a localStorage getter that throws', () => {
    const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      expect(readLumiDock()).toEqual({ corner: 'br', min: false });
      expect(() => writeLumiDock({ corner: 'bl', min: false })).not.toThrow();
    } finally {
      if (desc) Object.defineProperty(globalThis, 'localStorage', desc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});
