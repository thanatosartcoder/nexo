import { describe, expect, it } from 'vitest';
import { PROG_GAP, introPlan, sparkX } from './knotLogic';

describe('introPlan', () => {
  it('plays the first time', () => expect(introPlan({ reduced: false, seenIntro: false })).toBe('play'));
  it('skips once seen', () => expect(introPlan({ reduced: false, seenIntro: true })).toBe('skip'));
  it('skips with reduced motion', () => expect(introPlan({ reduced: true, seenIntro: false })).toBe('skip'));
});

describe('sparkX', () => {
  const W = 6 * 22 + 5 * PROG_GAP;
  it('centres on each 22 px segment of the real bar', () => {
    expect(sparkX(0, 6, W)).toBe(11);
    expect(sparkX(1, 6, W)).toBe(39);
    expect(sparkX(5, 6, W)).toBe(151);
  });
  it('is monotonic and clamped to the bar', () => {
    const xs = [0, 1, 2, 3, 4, 5].map((i) => sparkX(i, 6, W));
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
    expect(sparkX(-3, 6, W)).toBe(xs[0]);
    expect(sparkX(99, 6, W)).toBe(xs[5]);
    expect(sparkX(0, 0, W)).toBe(0);
  });
});
