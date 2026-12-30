import { describe, expect, it } from 'vitest';
import { flowHoldKey, sendHoldEnds } from './sendHold';

describe('sendHold', () => {
  it('a hold lasts while the state and the error count stay the same', () => {
    expect(sendHoldEnds({ key: 'a', errorSeq: 2 }, 'a', 2)).toBe(false);
  });

  it('a hold ends when the state changes or an error arrives', () => {
    expect(sendHoldEnds({ key: 'a', errorSeq: 2 }, 'b', 2)).toBe(true);
    expect(sendHoldEnds({ key: 'a', errorSeq: 2 }, 'a', 3)).toBe(true);
  });

  it('the flow key changes when the flow appears, runs, moves step or reaches a checkpoint', () => {
    const waiting = { id: 'wf1', status: 'waiting_approval' as const, step: 0, checkpoint: undefined };
    const keys = [
      flowHoldKey(undefined),
      flowHoldKey(waiting),
      flowHoldKey({ ...waiting, status: 'running' }),
      flowHoldKey({ ...waiting, status: 'running', step: 1 }),
      flowHoldKey({ ...waiting, step: 1, checkpoint: { step: 1 } as never }),
      flowHoldKey({ ...waiting, publish: true }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
    expect(flowHoldKey(waiting)).toBe(flowHoldKey({ ...waiting }));
  });
});
