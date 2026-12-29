import type { BrowserReport } from '@hub/shared';
import { AGENT } from './agent-text';

export type BrowserVerdict = { kind: 'pass' } | { kind: 'fail' | 'blocked'; reason: string };

/** What a browser step's report means for the flow. Without a report nothing counts as checked. */
export function browserVerdict(report?: BrowserReport): BrowserVerdict {
  const checks = report?.checks ?? [];
  if (!checks.length) return { kind: 'blocked', reason: AGENT.browserNoReport };
  for (const kind of ['fail', 'blocked'] as const) {
    const hit = checks.filter((c) => c.result === kind);
    if (hit.length) return { kind, reason: hit.map((c) => (c.note ? `${c.criterion}: ${c.note}` : c.criterion)).join('; ').slice(0, 1500) };
  }
  return { kind: 'pass' };
}
