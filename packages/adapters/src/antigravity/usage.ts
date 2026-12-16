import type { AdapterEvent } from '@hub/shared';

interface Bucket {
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface Group {
  name?: string;
  buckets?: (Bucket & { id?: string })[];
}

/**
 * Parses `agy -p /usage --output-format json`. Only the "Gemini Models" group
 * is reported for now; the Claude-via-Google group arrives with the router
 * (Fase 2). Quota is shared by all models of a group → scope 'account'.
 */
export function parseAgyUsage(json: unknown): AdapterEvent[] {
  const groups = ((json as { command?: { data?: { groups?: Group[] } } }).command?.data?.groups ?? []) as Group[];
  const gemini = groups.find((g) => (g.buckets ?? []).some((b) => b.id?.startsWith('gemini')) || /gemini/i.test(g.name ?? ''));
  if (!gemini) return [];
  const out: AdapterEvent[] = [];
  for (const b of gemini.buckets ?? []) {
    const window = b.window === '5h' ? '5h' : b.window === 'weekly' ? '7d' : undefined;
    if (!window || typeof b.remaining_fraction !== 'number') continue;
    out.push({
      type: 'quota_hint',
      window,
      usedPct: Math.round((1 - b.remaining_fraction) * 1000) / 10,
      resetsAt: b.reset_time,
      scope: 'account',
    });
  }
  return out;
}
