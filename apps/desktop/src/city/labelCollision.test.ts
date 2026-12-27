import { describe, expect, it } from 'vitest';
import { labelSize, visibleLabels } from './labelCollision';

const L = (id: string, x: number, y: number, priority: number, always = false) => ({ id, x, y, w: 80, h: 24, priority, always });

describe('visibleLabels', () => {
  it('keeps separated labels', () => {
    expect([...visibleLabels([L('a', 0, 0, 1), L('b', 100, 0, 1), L('c', 0, 40, 1)])].sort()).toEqual(['a', 'b', 'c']);
  });
  it('hides the lower-priority of two overlapping labels', () => {
    const s = visibleLabels([L('small', 10, 5, 1), L('big', 0, 0, 9)]);
    expect(s.has('big')).toBe(true);
    expect(s.has('small')).toBe(false);
  });
  it('always shows selected/hovered, hiding the others that overlap it', () => {
    const s = visibleLabels([L('big', 0, 0, 99), L('sel', 5, 2, 0, true)]);
    expect(s.has('sel')).toBe(true);
    expect(s.has('big')).toBe(false);
  });
  it('touching rects do not count as overlap and results are deterministic', () => {
    expect(visibleLabels([L('a', 0, 0, 1), L('b', 80, 0, 1)]).size).toBe(2);
    expect([...visibleLabels([L('b', 0, 0, 1), L('a', 0, 0, 1)])]).toEqual(['a']);
  });
  it('labelSize grows with text', () => {
    expect(labelSize(10).w).toBeGreaterThan(labelSize(3).w);
  });
});
