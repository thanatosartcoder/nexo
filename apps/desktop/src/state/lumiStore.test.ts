import { beforeEach, describe, expect, it } from 'vitest';
import { useHub } from './store';

const finished = { t: 'workflow.finished', id: 'w1', taskId: 't1', module: 'm', slug: 'add-login' } as never;
const task = { id: 't1', title: 'Add login', status: 'review', model: { provider: 'claude', model: 'm', label: 'm' } };

describe('Lumi store wiring', () => {
  beforeEach(() =>
    useHub.setState({ checklist: { done: ['ai', 'repo', 'task', 'merge', 'flow', 'rule'], dismissed: true }, toasts: [], lumiBubbles: { queue: [] }, lumiHistory: [], lumiUndone: [], lumiFlash: undefined, settings: {} as never, prs: [], routePreview: [], tasks: [task] as never }),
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
  it('lumiDismiss drops the current bubble and the next one shows on the next tick', () => {
    useHub.getState().apply(finished);
    useHub.getState().apply(finished);
    useHub.getState().lumiTick(1000);
    useHub.getState().lumiHover(true, 1100);
    const first = useHub.getState().lumiBubbles.current!.id;
    useHub.getState().lumiDismiss();
    expect(useHub.getState().lumiBubbles).toEqual({ queue: [expect.objectContaining({ id: first + 1 })] });
    useHub.getState().lumiTick(1200);
    expect(useHub.getState().lumiBubbles.current?.id).toBe(first + 1);
  });
  it('lumiDismiss with nothing showing keeps the same queue reference', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().lumiDismiss();
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('switch.undone records the task, newest first, capped at 5', () => {
    for (let i = 0; i < 7; i++) useHub.getState().apply({ t: 'switch.undone', taskId: `t${i}` } as never);
    useHub.getState().apply({ t: 'switch.undone', taskId: 't4' } as never);
    expect(useHub.getState().lumiUndone).toEqual(['t4', 't6', 't5', 't3', 't2']);
  });
  it('events that cannot bubble leave the queue untouched', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().apply({ t: 'task.updated', task } as never);
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('lumiOpenTarget opens the task', () => {
    useHub.getState().lumiOpenTarget({ id: 1, mood: 'success', text: 'x' as never, kind: 'workflowFinished', at: 0, target: { type: 'task', taskId: 't1' } });
    expect(useHub.getState().openTaskId).toBe('t1');
  });
  it('idle lumiTick and lumiHover keep the same queue reference', () => {
    const q = useHub.getState().lumiBubbles;
    useHub.getState().lumiTick(1);
    useHub.getState().lumiTick(2);
    useHub.getState().lumiHover(true, 3);
    useHub.getState().lumiHover(false, 4);
    expect(useHub.getState().lumiBubbles).toBe(q);
  });
  it('merge ok gives a bubble and no toast; merge failure still toasts', () => {
    useHub.getState().apply({ t: 'pr.actionResult', action: 'merge', ok: true, number: 7, msg: { code: 'x', message: 'merged' } } as never);
    expect(useHub.getState().lumiBubbles.queue).toHaveLength(1);
    expect(useHub.getState().toasts).toHaveLength(0);
    useHub.getState().apply({ t: 'pr.actionResult', action: 'merge', ok: false, number: 7, msg: { code: 'x', message: 'failed' } } as never);
    expect(useHub.getState().toasts).toHaveLength(1);
  });
  it('lumiOpenTarget goes to prs and selects the PR, or to quotas', () => {
    useHub.setState({ section: 'tasks' });
    useHub.getState().lumiOpenTarget({ id: 2, mood: 'success', text: 'x' as never, kind: 'prOrCi', at: 0, target: { type: 'pr', number: 9 } });
    expect(useHub.getState().section).toBe('prs');
    expect(useHub.getState().prSelectedNumber).toBe(9);
    useHub.getState().lumiOpenTarget({ id: 3, mood: 'sleeping', text: 'x' as never, kind: 'quotaExhausted', at: 0, target: { type: 'quotas' } });
    expect(useHub.getState().section).toBe('quotas');
  });
});
