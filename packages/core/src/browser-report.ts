import type { HubDb } from '@hub/db';
import { msg, type BrowserCheck, type BrowserReport, type Msg } from '@hub/shared';
import { AGENT } from './agent-text';

/** `reason` goes to the agent, in English; `reasonMsg` is the same for the person when Nexo wrote it. */
export type BrowserVerdict = { kind: 'pass' } | { kind: 'fail' | 'blocked'; reason: string; reasonMsg?: Msg };

/** What a browser step's report means for the flow. Without a report nothing counts as checked. */
export function browserVerdict(report?: Pick<BrowserReport, 'checks'>): BrowserVerdict {
  const checks = report?.checks ?? [];
  if (!checks.length) return { kind: 'blocked', reason: AGENT.browserNoReport, reasonMsg: msg('browser.noReport') };
  for (const kind of ['fail', 'blocked'] as const) {
    const hit = checks.filter((c) => c.result === kind);
    if (hit.length) return { kind, reason: hit.map((c) => (c.note ? `${c.criterion}: ${c.note}` : c.criterion)).join('; ').slice(0, 1500) };
  }
  return { kind: 'pass' };
}

/** Defensive read of `browser_reports.checks`: it runs while loading tasks, so bad JSON or a non-array gives an empty list. */
export function parseBrowserChecks(raw: string | null | undefined): BrowserCheck[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as BrowserCheck[]) : [];
  } catch {
    return [];
  }
}

/** Finished runs whose browser check was blocked: statistics count them neither as a success nor as a failure. */
export function blockedRuns(db: HubDb): Set<string> {
  const rows = db.prepare("SELECT b.run_id, b.checks FROM browser_reports b JOIN runs r ON r.id = b.run_id WHERE r.status = 'done'").all() as { run_id: string; checks: string | null }[];
  return new Set(rows.filter((r) => browserVerdict({ checks: parseBrowserChecks(r.checks) }).kind === 'blocked').map((r) => r.run_id));
}
