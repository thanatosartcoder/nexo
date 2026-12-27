import { describe, expect, it } from 'vitest';
import { allChainsExhausted, lumiMood, tentacleAgents } from './lumi';

const step = (model: string, code?: string) => ({ model, ...(code ? { skipped: { code, params: {}, message: code } } : {}) }) as never;

describe('lumiMood', () => {
  it('flash wins while it lasts, then falls back', () => {
    expect(lumiMood({ running: 2, flash: { mood: 'error', until: 10 }, exhausted: false, now: 5 })).toBe('error');
    expect(lumiMood({ running: 2, flash: { mood: 'error', until: 10 }, exhausted: false, now: 10 })).toBe('working');
  });
  it('sleeps only when every chain is out of quota and nothing runs', () => {
    expect(lumiMood({ running: 0, exhausted: true, now: 0 })).toBe('sleeping');
    expect(lumiMood({ running: 1, exhausted: true, now: 0 })).toBe('working');
    expect(lumiMood({ running: 0, exhausted: false, now: 0 })).toBe('idle');
  });
});

describe('allChainsExhausted', () => {
  it('is true only when no row is chosen and every step is a quota skip', () => {
    expect(allChainsExhausted([])).toBe(false);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.session'), step('b', 'router.skip.weekly')] }])).toBe(true);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.session')], chosen: 'b' }])).toBe(false);
    expect(allChainsExhausted([{ key: 'default', steps: [step('a', 'router.skip.offline')] }])).toBe(false);
  });
});

describe('tentacleAgents', () => {
  it('lists running tasks in list order, at most eight', () => {
    const task = (id: string, provider: string, status: string) => ({ id, status, model: { provider, model: 'm', label: 'm' } }) as never;
    const tasks = [task('1', 'claude', 'running'), task('2', 'local', 'running'), task('3', 'gemini', 'review')];
    expect(tentacleAgents(tasks)).toEqual(['claude', 'local']);
    expect(tentacleAgents(Array.from({ length: 10 }, (_, i) => task(String(i), 'opencode', 'running'))).length).toBe(8);
  });
});
