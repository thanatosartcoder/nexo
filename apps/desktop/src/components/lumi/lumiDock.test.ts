import { describe, expect, it } from 'vitest';
import { LUMI_DOCK_KEY, dockBox, toastLift, sectionLift, isDrag, nearestCorner, readLumiDock, writeLumiDock } from './lumiDock';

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

  it('dockBox follows the corner, size and drawer', () => {
    expect(dockBox({ corner: 'br', min: false }, false)).toEqual({ px: 64, edge: 'bottom', side: 'right', edgeOffset: 20, sideOffset: 20 });
    expect(dockBox({ corner: 'br', min: true }, true)).toMatchObject({ px: 28, sideOffset: 512 });
    expect(dockBox({ corner: 'tl', min: false }, true)).toMatchObject({ edge: 'top', side: 'left', sideOffset: 20 });
  });

  it('sectionLift raises bottom docks on the PRs screen only', () => {
    expect(sectionLift('prs', 'br', 800)).toBe(320);
    expect(sectionLift('prs', 'bl', 801)).toBe(320);
    expect(sectionLift('prs', 'tr', 800)).toBe(0);
    expect(sectionLift('map', 'br', 800)).toBe(0);
  });

  it('toastLift clears Lumi or her bubble only where they share the corner', () => {
    const base = { mascot: true, dock: { corner: 'br' as const, min: false }, drawerOpen: false, cityVisible: false, bubble: false };
    expect(toastLift(base)).toBe(100);
    expect(toastLift({ ...base, bubble: true })).toBe(156);
    expect(toastLift({ ...base, cityVisible: true })).toBeUndefined();
    expect(toastLift({ ...base, cityVisible: true, bubble: true })).toBe(156);
    expect(toastLift({ ...base, drawerOpen: true, bubble: true })).toBeUndefined();
    expect(toastLift({ ...base, dock: { corner: 'bl', min: false } })).toBeUndefined();
    expect(toastLift({ ...base, mascot: false })).toBeUndefined();
    expect(toastLift({ ...base, bubble: true, lifted: true })).toBeUndefined();
  });
});
