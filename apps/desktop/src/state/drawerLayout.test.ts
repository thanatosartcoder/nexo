import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, clampDrawerX, drawerAtRight, escapeAction, modeOnOpen, readDrawerLayout, writeDrawerLayout } from './drawerLayout';

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('drawerLayout', () => {
  it('keeps the side panel inside the window: not past the right edge, not over the icon rail', () => {
    // 1290 px window: the panel (480 px) can travel left until its edge is at 92 px.
    expect(clampDrawerX(0, 1290)).toBe(0);
    expect(clampDrawerX(40, 1290)).toBe(0);
    expect(clampDrawerX(-300, 1290)).toBe(-300);
    expect(clampDrawerX(-5000, 1290)).toBe(-(1290 - 20 - 480 - 92));
    expect(clampDrawerX(Number.NaN, 1290)).toBe(0);
  });

  it('a window too narrow to move the panel keeps it at its spot', () => {
    expect(clampDrawerX(-100, 500)).toBe(0);
  });

  it('remembers the layout and falls back to the side panel on bad data', () => {
    const s = memory();
    expect(readDrawerLayout(s)).toEqual(DEFAULT_LAYOUT);
    writeDrawerLayout({ mode: 'full', x: -120 }, s);
    expect(readDrawerLayout(s)).toEqual({ mode: 'full', x: -120 });
    s.setItem('nexo:drawer-layout', '{"mode":"huge","x":"left"}');
    expect(readDrawerLayout(s)).toEqual(DEFAULT_LAYOUT);
    s.setItem('nexo:drawer-layout', 'not json');
    expect(readDrawerLayout(s)).toEqual(DEFAULT_LAYOUT);
  });

  it('opening a task brings a minimized drawer back; full screen stays', () => {
    expect(modeOnOpen('min')).toBe('normal');
    expect(modeOnOpen('full')).toBe('full');
    expect(modeOnOpen('normal')).toBe('normal');
  });

  it('Escape stops editing first, then leaves full screen, then closes', () => {
    expect(escapeAction('full', true)).toBe('stopEditing');
    expect(escapeAction('full', false)).toBe('exitFull');
    expect(escapeAction('normal', false)).toBe('close');
  });

  it('the drawer takes the right edge only at its spot: not full screen, minimized or dragged well away', () => {
    expect(drawerAtRight({ mode: 'normal', x: 0 })).toBe(true);
    expect(drawerAtRight({ mode: 'normal', x: -60 })).toBe(true);
    expect(drawerAtRight({ mode: 'normal', x: -150 })).toBe(false);
    expect(drawerAtRight({ mode: 'full', x: 0 })).toBe(false);
    expect(drawerAtRight({ mode: 'min', x: 0 })).toBe(false);
  });
});
