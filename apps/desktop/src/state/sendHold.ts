import { useCallback, useEffect, useState } from 'react';
import type { WorkflowView } from '@hub/shared';
import { useHub } from './store';

/** How long a button stays held if the core never answers. */
export const SEND_HOLD_MS = 10_000;

export interface SendHold {
  /** The state key when the command was sent. */
  key: string;
  /** The store's error count when the command was sent. */
  errorSeq: number;
}

/** A hold ends once the state it was taken on changes, or the core reports an error. */
export function sendHoldEnds(hold: SendHold, key: string, errorSeq: number): boolean {
  return hold.key !== key || hold.errorSeq !== errorSeq;
}

/** What a flow button waits on: the flow appearing, or its status, step or checkpoint changing. */
export function flowHoldKey(wf?: Pick<WorkflowView, 'id' | 'status' | 'step' | 'checkpoint' | 'browserLogin' | 'publish'>): string {
  const login = wf?.browserLogin ? (wf.browserLogin.opening ? 'opening' : 'login') : '';
  return wf ? `${wf.id ?? ''}|${wf.status ?? ''}|${wf.step ?? ''}|${wf.checkpoint ? 'cp' : ''}${login}${wf.publish ? 'publish' : ''}` : '';
}

/**
 * Holds a button from the click until the state it acts on changes, an error arrives or 10 s pass,
 * so a second click during a slow start never sends a second, failing command.
 */
export function useSendHold(key: string): { held: boolean; hold: () => void } {
  const errorSeq = useHub((s) => s.errorSeq);
  const [hold, setHold] = useState<SendHold | undefined>();
  const held = !!hold && !sendHoldEnds(hold, key, errorSeq);

  useEffect(() => {
    if (!hold) return;
    if (sendHoldEnds(hold, key, errorSeq)) {
      setHold(undefined);
      return;
    }
    const id = window.setTimeout(() => setHold(undefined), SEND_HOLD_MS);
    return () => window.clearTimeout(id);
  }, [hold, key, errorSeq]);

  const take = useCallback(() => setHold({ key, errorSeq }), [key, errorSeq]);
  return { held, hold: take };
}
