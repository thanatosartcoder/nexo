import type { AssignmentTable, PriorityRow, Provider } from '@hub/shared';

export const PRESETS = ['saving', 'balanced', 'quality'] as const;
export type PresetKind = (typeof PRESETS)[number];

/**
 * Model tiers, small → large, per provider. They mirror the router's DEFAULT_TABLE (packages/router/src/table.ts):
 * levels 1–2 use the small tier, 3 the mid tier and 4–5 the large one, and the default chain is the mid tier.
 * Duplicated, like MAX_STEPS in priorityChain.ts, so the welcome chunk does not import the router.
 */
const TIERS: Partial<Record<Provider, readonly [string, string, string]>> = {
  gemini: ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon'],
  claude: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'],
};
/** Same order as the default chains: Gemini first, Claude as the fallback. */
const ORDER: Provider[] = ['gemini', 'claude'];
const SHIFT: Record<PresetKind, number> = { saving: -1, balanced: 0, quality: 1 };

/** Tier of a level band in the default table: by its highest level. */
const band = (levels: number[]): number => {
  const top = Math.max(...levels);
  return top <= 2 ? 0 : top === 3 ? 1 : 2;
};

/** One chain of the given tier: available providers first, the others kept as fallbacks (the router skips them). */
function chain(tier: number, available: Provider[]): string[] {
  const k = Math.min(2, Math.max(0, tier));
  const ranked = [...ORDER.filter((p) => available.includes(p)), ...ORDER.filter((p) => !available.includes(p))];
  return ranked.map((p) => TIERS[p]![k]!);
}

/**
 * "Saving / Balanced / Quality" as a phase-19 priority table, sent with the same `settings.update { table }` that
 * Settings → Routing uses. Balanced is the default tiering; saving moves every band one tier down, quality one up.
 * The user's rows (levels and labels) are kept. Null when there is no table yet or no provider the tiers can rank
 * (only OpenCode or the local AI): the welcome then hides the selector.
 */
export function priorityPreset(kind: PresetKind, available: Provider[], current: AssignmentTable | undefined): AssignmentTable | null {
  if (!current || !ORDER.some((p) => available.includes(p))) return null;
  const d = SHIFT[kind];
  return {
    version: 2,
    defaultChain: chain(1 + d, available),
    rows: current.rows.map((r): PriorityRow => ({ levels: r.levels, label: r.label, chain: chain(band(r.levels) + d, available) })),
  };
}

const sameTable = (a: AssignmentTable, b: AssignmentTable): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Which preset the table currently matches, if any (the pressed pill). */
export function presetOf(current: AssignmentTable | undefined, available: Provider[]): PresetKind | undefined {
  return PRESETS.find((k) => {
    const p = priorityPreset(k, available, current);
    return p !== null && current !== undefined && sameTable(p, current);
  });
}
