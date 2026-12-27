import { describe, expect, it } from 'vitest';
import type { CliToolStatus } from '@hub/shared';
import { flyDelta, readyProviders } from './welcomeLogic';
import { shouldOpenWelcome } from './welcomeGate';

const base = { mode: 'live' as const, connected: 'ws' as const, seen: false, taskCount: 0 };
const cli = (id: string, installed: boolean, authenticated?: boolean): CliToolStatus =>
  ({ id, label: id, bin: id, installed, authenticated }) as CliToolStatus;

describe('shouldOpenWelcome', () => {
  it('opens on a fresh live workspace', () => expect(shouldOpenWelcome(base)).toBe(true));
  it('not outside live mode', () => expect(shouldOpenWelcome({ ...base, mode: 'demo' as never })).toBe(false));
  it('not before the websocket is up', () => expect(shouldOpenWelcome({ ...base, connected: 'connecting' as never })).toBe(false));
  it('not once seen', () => expect(shouldOpenWelcome({ ...base, seen: true })).toBe(false));
  it('not when there are tasks', () => expect(shouldOpenWelcome({ ...base, taskCount: 2 })).toBe(false));
});

describe('readyProviders', () => {
  it('maps installed, signed-in CLIs to providers', () => {
    expect(readyProviders([cli('claude-code', true, true), cli('antigravity', true), cli('opencode', true, true)], false)).toEqual([
      'claude',
      'gemini',
      'opencode',
    ]);
  });
  it('skips a CLI that is missing or signed out, and unknown tools', () => {
    expect(readyProviders([cli('claude-code', true, false), cli('opencode', false), cli('gh', true, true)], false)).toEqual([]);
  });
  it('adds local when the local AI is configured', () => {
    expect(readyProviders([cli('claude-code', true, true)], true)).toEqual(['claude', 'local']);
  });
});

describe('flyDelta', () => {
  const from = { left: 400, top: 200, width: 160, height: 160 };
  it('moves the centre onto the bottom-right dock and shrinks to 64px', () => {
    const d = flyDelta(from, { corner: 'br', min: false }, 1000, 800);
    expect(d.scale).toBeCloseTo(0.4);
    expect(d.dx).toBe(1000 - 20 - 32 - 480);
    expect(d.dy).toBe(800 - 20 - 32 - 280);
  });
  it('uses the small size when collapsed and the top-left corner', () => {
    const d = flyDelta(from, { corner: 'tl', min: true }, 1000, 800);
    expect(d.scale).toBeCloseTo(28 / 160);
    expect(d.dx).toBe(20 + 14 - 480);
    expect(d.dy).toBe(20 + 14 - 280);
  });
});

import { vi } from 'vitest';
import { FLY_MS, createFinisher, type FinisherDeps } from './welcomeLogic';
import { ONBOARDING_SEEN_KEY } from './welcomeGate';

describe('createFinisher', () => {
  const make = (over: Record<string, unknown> = {}) => {
    const setItem = vi.fn();
    const close = vi.fn();
    const fly = vi.fn(() => true as boolean | void);
    const st = vi.fn((_fn: () => void, _ms: number) => 7);
    const ct = vi.fn();
    const f = createFinisher({ storage: () => ({ setItem }), reducedMotion: () => false, fly, close, setTimeout: st, clearTimeout: ct, ...over } as never);
    return { f, setItem, close, fly, st, ct };
  };
  it('writes the seen key and closes after FLY_MS when it flies', () => {
    const { f, setItem, close, fly, st } = make();
    f.finish();
    expect(setItem).toHaveBeenCalledWith(ONBOARDING_SEEN_KEY, '1');
    expect(fly).toHaveBeenCalled();
    expect(st).toHaveBeenCalledWith(close, FLY_MS);
    expect(close).not.toHaveBeenCalled();
  });
  it('closes immediately under reduced motion', () => {
    const { f, close, fly, st } = make({ reducedMotion: () => true });
    f.finish();
    expect(close).toHaveBeenCalledTimes(1);
    expect(fly).not.toHaveBeenCalled();
    expect(st).not.toHaveBeenCalled();
  });
  it('closes immediately with fly:false, still marking it seen', () => {
    const { f, close, setItem, fly } = make();
    f.finish({ fly: false });
    expect(setItem).toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
    expect(fly).not.toHaveBeenCalled();
  });
  it('closes immediately when there is nothing to animate', () => {
    const { f, close } = make({ fly: () => false });
    f.finish();
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('is idempotent', () => {
    const { f, setItem, st } = make();
    f.finish();
    f.finish({ fly: false });
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(st).toHaveBeenCalledTimes(1);
  });
  it('swallows storage errors', () => {
    const { f, close } = make({ storage: () => { throw new Error('blocked'); } });
    expect(() => f.finish({ fly: false })).not.toThrow();
    expect(close).toHaveBeenCalled();
  });
  it('cancel clears the pending close', () => {
    const { f, ct } = make();
    f.finish();
    f.cancel();
    expect(ct).toHaveBeenCalledWith(7);
  });
});

import { FEATURE_IDS, GLOW_X, WELCOME_STEPS, chipList, glowTransform } from './welcomeLogic';

describe('welcome 2.0 step helpers', () => {
  it('has six steps, each with its own glow position', () => {
    expect(WELCOME_STEPS).toBe(6);
    expect(GLOW_X).toHaveLength(WELCOME_STEPS);
    expect(new Set(GLOW_X.slice(0, 5)).size).toBe(5);
  });
  it('moves the glow with a transform, centred on its x (never left)', () => {
    expect(glowTransform(0)).toBe('translateX(calc(50vw - 50%))');
    expect(glowTransform(1)).toBe('translateX(calc(25vw - 50%))');
    expect(glowTransform(99)).toBe('translateX(calc(50vw - 50%))');
  });
  it('lists the six features in story order', () => {
    expect(FEATURE_IDS).toEqual(['city', 'worktrees', 'router', 'context', 'flows', 'tickets']);
  });
  it('splits feature chips and drops blanks', () => {
    expect(chipList('Kanban|Diff estilo IDE| |Terminal')).toEqual(['Kanban', 'Diff estilo IDE', 'Terminal']);
  });
});

import { shouldFly } from './welcomeLogic';

describe('shouldFly', () => {
  const ok = { cityVisible: false, mascotOn: true };
  it('flies only from the steps that show Lumi (1, 3 and 6)', () => {
    expect([0, 1, 2, 3, 4, 5].filter((step) => shouldFly({ step, ...ok }))).toEqual([0, 2, 5]);
  });
  it('never over the city or with the mascot off', () => {
    expect(shouldFly({ step: 0, cityVisible: true, mascotOn: true })).toBe(false);
    expect(shouldFly({ step: 5, cityVisible: false, mascotOn: false })).toBe(false);
  });
});

describe('createFinisher celebrate', () => {
  const run = (o?: { fly?: boolean }, over: Partial<FinisherDeps> = {}) => {
    const celebrate = vi.fn();
    const f = createFinisher({ storage: () => undefined, reducedMotion: () => false, fly: () => true, close: vi.fn(), celebrate, setTimeout: () => 1, clearTimeout: vi.fn(), ...over });
    f.finish(o);
    return celebrate;
  };
  it('tells whether Lumi flew, once', () => {
    expect(run()).toHaveBeenCalledWith(true);
    expect(run({ fly: false })).toHaveBeenCalledWith(false);
    expect(run(undefined, { reducedMotion: () => true })).toHaveBeenCalledWith(false);
    expect(run(undefined, { fly: () => false })).toHaveBeenCalledWith(false);
  });
});
