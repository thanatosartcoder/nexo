import { beforeEach, describe, expect, it } from 'vitest';
import { useHub } from './store';

const finished = { t: 'workflow.finished', id: 'w1', taskId: 't1', module: 'm', slug: 'add-login' } as never;
const task = { id: 't1', title: 'Add login', status: 'review', model: { provider: 'claude', model: 'm', label: 'm' } };

describe('Lumi store wiring', () => {
  beforeEach(() =>
    useHub.setState({ toasts: [], lumiBubbles: { queue: [] }, lumiHistory: [], lumiFlash: undefined, settings: {} as never, prs: [], routePreview: [], tasks: [task] as never }),
  );

  it('turns an important event into a bubble instead of a toast when the mascot is on', () => {
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts.some((t) => JSON.stringify(t.text).includes('workflowFinished'))).toBe(false);
  });
  it('keeps the old toast when the mascot is off', () => {
    useHub.setState({ settings: { mascot: false } as never });
    useHub.getState().apply(finished);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(0);
    expect(useHub.getState().toasts.length).toBeGreaterThan(0);
  });
  it('showing a success or error bubble sets the flash and records history', () => {
    useHub.getState().apply(finished);
    useHub.getState().lumiTick(1000);
    expect(useHub.getState().lumiBubbles.current?.mood).toBe('success');
    expect(useHub.getState().lumiFlash).toEqual({ mood: 'success', until: 1000 + 4000 });
    expect(useHub.getState().lumiHistory[0]?.mood).toBe('success');
  });
  it('keeps the undo toast on switch.confirmed even with a bubble', () => {
    useHub.getState().apply({ t: 'switch.confirmed', taskId: 't1' } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts.some((t) => t.kind === 'undo')).toBe(true);
  });
  it('replaces only the tests.failed toast and keeps other notices', () => {
    useHub.getState().apply({ t: 'notice', tone: 'warn', msg: { code: 'tests.failed', message: 'x' } } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts).toHaveLength(0);
    useHub.getState().apply({ t: 'notice', tone: 'info', msg: { code: 'other', message: 'y' } } as never);
    expect(useHub.getState().toasts).toHaveLength(1);
  });
  it('caps history at 5, newest first', () => {
    for (let i = 0; i < 7; i++) {
      useHub.getState().apply(finished);
      useHub.getState().lumiTick(10_000 * (i + 1));
    }
    const h = useHub.getState().lumiHistory;
    expect(h).toHaveLength(5);
    expect(h[0]!.id).toBeGreaterThan(h[4]!.id);
  });
  it('lumiOpenTarget opens the task', () => {
    useHub.getState().lumiOpenTarget({ id: 1, mood: 'success', text: 'x' as never, kind: 'workflowFinished', at: 0, target: { type: 'task', taskId: 't1' } });
    expect(useHub.getState().openTaskId).toBe('t1');
  });
});
