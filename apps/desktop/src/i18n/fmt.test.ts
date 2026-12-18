import { beforeEach, describe, expect, it } from 'vitest';
import { fmt } from './fmt';
import { setLocale } from './locale';

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);

describe('fmt', () => {
  beforeEach(async () => setLocale('es', { persist: false }));
  it('formats numbers per locale', async () => {
    expect(fmt.number(12345)).toBe('12.345');
    await setLocale('en', { persist: false });
    expect(fmt.number(12345)).toBe('12,345');
  });
  it('formats compact token counts and dollars with the language decimal mark, keeping $', async () => {
    expect([fmt.tokensK(1_250_000), fmt.tokensK(12_400), fmt.tokensK(950)]).toEqual(['1,3M', '12k', '950']);
    expect([fmt.usd(3.5), fmt.usd(12.4), fmt.usd(1234)]).toEqual(['$3,50', '$12', '$1234']);
    await setLocale('en', { persist: false });
    expect([fmt.tokensK(1_250_000), fmt.tokensK(12_400), fmt.tokensK(950)]).toEqual(['1.3M', '12k', '950']);
    expect([fmt.usd(3.5), fmt.usd(12.4), fmt.usd(1234)]).toEqual(['$3.50', '$12', '$1,234']);
  });
  it('formats relative times', async () => {
    expect(fmt.relative(NOW - 10_000, NOW)).toBe('hace un momento');
    expect(fmt.relative(NOW - 5 * 60_000, NOW)).toBe('hace 5 min');
    expect(fmt.relative(NOW - 3 * 3_600_000, NOW)).toBe('hace 3 h');
    await setLocale('en', { persist: false });
    expect(fmt.relative(NOW - 5 * 60_000, NOW)).toBe('5 min. ago');
    expect(fmt.relative(NOW - 2 * 86_400_000, NOW)).toBe('2 days ago');
  });
  it('returns a dash for unparseable dates instead of throwing', () => {
    expect(fmt.relative('not a date', NOW)).toBe('—');
    expect(fmt.relative(Number.NaN, NOW)).toBe('—');
  });
});
