import type { WorkflowView } from '@hub/shared';

/** A flow paused until a provider gets quota back (the core's `flow.waitingQuota` note). */
export function isWaitingForQuota(w: Pick<WorkflowView, 'status' | 'note' | 'noteMsg'>): boolean {
  if (w.status !== 'paused') return false;
  if (w.noteMsg) return w.noteMsg.code === 'flow.waitingQuota';
  // Rows paused before Fase 18 have no code, only their stored Spanish note (mirrors the core's budget fallback).
  // i18n-ignore: legacy Spanish note text, matched only for rows without a code
  return !!w.note?.startsWith('Esperando cuota');
}
