import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HubEvent } from '@hub/shared';
import { FakeCore } from './core';

describe('FakeCore', () => {
  let core: FakeCore;
  let events: HubEvent[];

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
  });
  afterEach(() => {
    core.close();
    vi.useRealTimers();
  });

  function start(autoplay = false) {
    core = new FakeCore({ autoplay, stepMs: 1_000 });
    core.subscribe((e) => events.push(e));
  }

  it('sends a snapshot on hello', () => {
    start();
    core.send({ c: 'hello' });
    expect(events[0]?.t).toBe('snapshot');
  });

  it('proposes a switch at 95% and switches on its own after the countdown', () => {
    start();
    core.send({ c: 'dev.simulateQuota', provider: 'claude', pct: 95 });
    const proposed = events.find((e) => e.t === 'switch.proposed');
    expect(proposed).toMatchObject({ taskId: 't2', to: { provider: 'gemini' }, reasonMsg: { code: 'quota.switch.sessionAt' } });

    vi.advanceTimersByTime(6_000);
    expect(events.some((e) => e.t === 'switch.confirmed')).toBe(true);
    expect(core.snapshot().tasks.find((t) => t.id === 't2')?.model.provider).toBe('gemini');
  });

  it('keeps the provider when the user cancels', () => {
    start();
    core.send({ c: 'dev.simulateQuota', provider: 'claude', pct: 95 });
    core.send({ c: 'switch.cancel', taskId: 't2' });
    vi.advanceTimersByTime(10_000);
    expect(events.some((e) => e.t === 'switch.confirmed')).toBe(false);
    expect(core.snapshot().tasks.find((t) => t.id === 't2')?.model.provider).toBe('claude');
  });

  it('undo restores the original model and the building colour', () => {
    start();
    core.send({ c: 'dev.simulateQuota', provider: 'claude', pct: 95 });
    core.send({ c: 'switch.confirm', taskId: 't2' });
    core.send({ c: 'switch.undo', taskId: 't2' });
    const snap = core.snapshot();
    expect(snap.tasks.find((t) => t.id === 't2')?.model.model).toBe('claude-sonnet-5-5');
    expect(snap.buildings.find((b) => b.module === 'reservas')?.activeAgents[0]?.provider).toBe('claude');
  });

  it('a finished workflow earns a floor and 120 XP', () => {
    start(true);
    vi.advanceTimersByTime(2_000 + 4 * 1_000);
    expect(events).toContainEqual({ t: 'xp.gained', amount: 120, reason: 'Flujo terminado: Feature completa' });
    expect(core.snapshot().buildings.find((b) => b.module === 'reportes')?.floorsEarned).toBe(1);
  });
});
