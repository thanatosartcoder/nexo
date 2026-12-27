import { describe, expect, it } from 'vitest';
import { LUMI_UNDO_MS, undoable, panelPlacement, panelShift } from './LumiPanel';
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

describe('LumiPanel placement', () => {
  const r = (top: number, bottom = top + 64) => ({ top, bottom });
  it('opens toward the roomier side when lifted to the middle', () => {
    // 800px window, lifted bottom dock: top 336, bottom 400 -> more room below
    expect(panelPlacement(r(336), 800)).toEqual({ dir: 'down', maxH: 800 - 400 - 24 });
  });
  it('opens down near the top', () => {
    expect(panelPlacement(r(20), 800)).toEqual({ dir: 'down', maxH: 800 - 84 - 24 });
  });
  it('opens up near the bottom, capped to the room above', () => {
    expect(panelPlacement(r(700), 800)).toEqual({ dir: 'up', maxH: 700 - 24 });
  });
  it('small window keeps a usable minimum and breaks ties by preference', () => {
    expect(panelPlacement(r(60, 124), 200, 'up').maxH).toBe(120);
    expect(panelPlacement(r(100, 164), 264, 'up').dir).toBe('up');
  });
  it('shifts the panel back inside the window horizontally', () => {
    expect(panelShift({ left: 10, right: 74 }, 1000, 'left')).toBe(6);
    expect(panelShift({ left: 940, right: 1004 }, 1000, 'left')).toBe(-276);
    expect(panelShift({ left: 940, right: 1004 }, 1000, 'right')).toBe(-20);
    expect(panelShift({ left: 400, right: 464 }, 1000, 'left')).toBe(0);
  });
});
