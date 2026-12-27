import { describe, expect, it } from 'vitest';
import { LUMI_UNDO_MS, undoable } from './LumiPanel';
import type { LumiBubble } from '../../state/lumiBubbles';

const sw = (id: number, taskId: string, at: number, key = 'lumi.bubble.switched'): LumiBubble =>
  ({ id, mood: 'working', kind: 'quotaExhausted', at, text: { key, params: { model: 'M' } }, target: { type: 'task', taskId } }) as never;
const done: LumiBubble = { id: 9, mood: 'success', kind: 'workflowFinished', at: 0, text: 'x', target: { type: 'task', taskId: 'z' } };

describe('LumiPanel undoable', () => {
  it('offers Undo for the newest switch only, inside the toast window', () => {
    const history = [done, sw(2, 't2', 1000), sw(1, 't1', 1000)];
    expect(undoable(history, [], 1000 + LUMI_UNDO_MS - 1)).toEqual({ id: 2, taskId: 't2' });
    expect(undoable(history, [], 1000 + LUMI_UNDO_MS)).toBeUndefined();
  });
  it('hides Undo once the switch was undone', () => {
    expect(undoable([sw(2, 't2', 0)], ['t2'], 10)).toBeUndefined();
  });
  it('counts the plain switch text too', () => {
    expect(undoable([sw(3, 't3', 0, 'lumi.bubble.switchedPlain')], [], 10)).toEqual({ id: 3, taskId: 't3' });
  });
  it('nothing to undo without a switch', () => {
    expect(undoable([done], [], 0)).toBeUndefined();
  });
});
