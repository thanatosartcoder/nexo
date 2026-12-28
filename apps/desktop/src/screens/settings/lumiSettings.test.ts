import { describe, expect, it } from 'vitest';
import { automationOf, clampDailyCap, commitDailyCap, withAutomation } from './lumiSettings';

describe('withAutomation', () => {
  it('fills the defaults when nothing is stored', () => {
    expect(withAutomation(undefined, {})).toEqual({
      enabled: false,
      kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true },
      dailyCap: 3,
      scope: 'mine',
    });
  });
  it('always returns the full object, keeping the other kinds', () => {
    const cur = { automation: { enabled: true, kinds: { ci: false, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: 5, scope: 'all' as const } };
    const out = withAutomation(cur, { kinds: { conflicts: false } });
    expect(out).toEqual({ enabled: true, kinds: { ci: false, taskFailed: true, testsFailed: true, conflicts: false }, dailyCap: 5, scope: 'all' });
  });
  it('clamps dailyCap to 1-20', () => {
    expect(withAutomation(undefined, { dailyCap: 99 }).dailyCap).toBe(20);
    expect(withAutomation(undefined, { dailyCap: 0 }).dailyCap).toBe(1);
    expect(clampDailyCap(7.6)).toBe(8);
    expect(clampDailyCap(NaN)).toBe(3);
    expect(automationOf({ automation: { enabled: true, kinds: { ci: true, taskFailed: true, testsFailed: true, conflicts: true }, dailyCap: -4, scope: 'mine' } }).dailyCap).toBe(1);
  });
});

describe('commitDailyCap', () => {
  it('restores the saved value when the text is empty or not a number', () => {
    expect(commitDailyCap('', 3)).toEqual({ draft: '3' });
    expect(commitDailyCap('  ', 3)).toEqual({ draft: '3' });
    expect(commitDailyCap('-', 3)).toEqual({ draft: '3' });
  });
  it('clamps and sends only when the value changed', () => {
    expect(commitDailyCap('25', 3)).toEqual({ draft: '20', send: 20 });
    expect(commitDailyCap('0', 3)).toEqual({ draft: '1', send: 1 });
    expect(commitDailyCap('3', 3)).toEqual({ draft: '3' });
    expect(commitDailyCap('5', 3)).toEqual({ draft: '5', send: 5 });
  });
});
