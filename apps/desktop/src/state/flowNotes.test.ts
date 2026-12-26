import { msg } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { isWaitingForQuota } from './flowNotes';

describe('isWaitingForQuota', () => {
  it('detects the coded note, whatever its text', () => {
    const noteMsg = msg('flow.waitingQuota', { model: 'Claude', reason: 'is out', days: 0, time: '14:00' });
    expect(isWaitingForQuota({ status: 'paused', note: noteMsg.message, noteMsg })).toBe(true);
    expect(isWaitingForQuota({ status: 'running', note: noteMsg.message, noteMsg })).toBe(false);
  });

  it('other coded notes are not quota waits, even if their text looks like one', () => {
    expect(isWaitingForQuota({ status: 'paused', note: 'Esperando cuota: …', noteMsg: msg('flow.pausedByUser') })).toBe(false);
  });

  it('falls back to the stored Spanish text for rows from before Fase 18', () => {
    expect(isWaitingForQuota({ status: 'paused', note: 'Esperando cuota: Claude llegó al límite; sigue sola a las 14:00.' })).toBe(true);
    expect(isWaitingForQuota({ status: 'paused', note: 'Detenido por el usuario.' })).toBe(false);
    expect(isWaitingForQuota({ status: 'paused' })).toBe(false);
  });
});
