import type { PrSummary } from '@hub/shared';

/** Conclusions that make a PR check failed: the same rule as the core (`isFailedCheck`) and the PR CI badge. */
const FAILED = new Set(['failure', 'timed_out', 'action_required']);

/** A failed PR check (failure, timed_out or action_required). Shared by Lumi's CI bubble and the screen summary. */
export const isFailedCheck = (c: PrSummary['checks'][number]): boolean => !!c.conclusion && FAILED.has(c.conclusion);
