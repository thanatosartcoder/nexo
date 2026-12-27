import { describe, expect, it } from 'vitest';
import type { CliToolStatus } from '@hub/shared';
import { flyDelta, readyProviders, shouldOpenWelcome } from './welcomeLogic';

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
