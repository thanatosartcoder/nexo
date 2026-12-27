import { msg, type AssignmentTable, type Msg, type PriorityRow } from '@hub/shared';

export const MAX_CHAIN = 5;

/** SPEC §7.2 defaults, as ordered chains (Fase 19). Labels stay Spanish data; the desktop translates the defaults. */
export const DEFAULT_TABLE: AssignmentTable = {
  version: 2,
  defaultChain: ['gemini-4-neon', 'claude-sonnet-5-5'],
  rows: [
    { levels: [1, 2], label: 'Renombrar, tests simples, docs', chain: ['gemini-4-hydrogen', 'claude-haiku-5-5'] },
    { levels: [3], label: 'Features normales', chain: ['gemini-4-neon', 'claude-sonnet-5-5'] },
    { levels: [4, 5], label: 'Arquitectura, bugs difíciles, tareas largas', chain: ['gemini-4-carbon', 'claude-opus-5-5'] },
  ],
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []);
const clean = (list: string[]): string[] => [...new Set(list)].slice(0, MAX_CHAIN);

function row(r: unknown): PriorityRow | undefined {
  if (!isObj(r) || !Array.isArray(r.levels)) return undefined;
  const levels = r.levels.filter((n): n is number => typeof n === 'number');
  const label = typeof r.label === 'string' ? r.label : '';
  const chain = clean('chain' in r ? ids(r.chain) : ids([r.gemini, r.claude]));
  return levels.length && chain.length ? { levels, label, chain } : undefined;
}

/** Reads v1 (claude/gemini columns) or v2 (chains); anything unusable becomes the default table. */
export function normalizeTable(raw: unknown): AssignmentTable {
  if (!isObj(raw) || !Array.isArray(raw.rows)) return DEFAULT_TABLE;
  const rows = raw.rows.map(row).filter((r): r is PriorityRow => !!r);
  const def = clean(raw.version === 2 ? ids(raw.defaultChain) : ids([raw.defaultModel, raw.defaultClaude]));
  return {
    version: 2,
    defaultChain: def.length ? def : DEFAULT_TABLE.defaultChain,
    rows: rows.length ? rows : DEFAULT_TABLE.rows,
  };
}

function checkChain(chain: string[]): Msg | undefined {
  if (!chain.length) return msg('routing.table.emptyChain');
  if (chain.length > MAX_CHAIN) return msg('routing.table.tooLong');
  if (new Set(chain).size !== chain.length) return msg('routing.table.duplicate');
  return undefined;
}

export function validateTable(t: AssignmentTable): Msg | undefined {
  for (const c of [t.defaultChain, ...t.rows.map((r) => r.chain)]) {
    const bad = checkChain(c);
    if (bad) return bad;
  }
  return undefined;
}

export function chainFor(t: AssignmentTable, level: number | undefined): string[] {
  const r = level === undefined ? undefined : t.rows.find((x) => x.levels.includes(level));
  return r?.chain ?? t.defaultChain;
}

export const rowKey = (levels: number[]): string => levels.join(',');
