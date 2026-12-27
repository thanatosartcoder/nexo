import { describe, expect, it } from 'vitest';
import { DEFAULT_TABLE, MAX_CHAIN, chainFor, normalizeTable, rowKey, validateTable } from './table';

const V1 = {
  defaultModel: 'gemini-4-neon',
  defaultClaude: 'claude-sonnet-5-5',
  rows: [
    { levels: [1, 2], label: 'Renombrar, tests simples, docs', claude: 'claude-haiku-5-5', gemini: 'gemini-4-hydrogen' },
    { levels: [3], label: 'Features normales', claude: 'claude-sonnet-5-5', gemini: 'gemini-4-neon' },
    { levels: [4, 5], label: 'Arquitectura, bugs difíciles, tareas largas', claude: 'claude-opus-5-5', gemini: 'gemini-4-carbon' },
  ],
};

describe('normalizeTable', () => {
  it('migrates v1 rows to [gemini, claude] chains and keeps labels', () => {
    const t = normalizeTable(V1);
    expect(t.version).toBe(2);
    expect(t.defaultChain).toEqual(['gemini-4-neon', 'claude-sonnet-5-5']);
    expect(t.rows[0]).toEqual({ levels: [1, 2], label: 'Renombrar, tests simples, docs', chain: ['gemini-4-hydrogen', 'claude-haiku-5-5'] });
  });
  it('the default table equals the migrated v1 default', () => {
    expect(normalizeTable(V1)).toEqual(DEFAULT_TABLE);
  });
  it('drops empty and duplicate ids and caps chains', () => {
    const t = normalizeTable({ ...V1, rows: [{ levels: [3], label: 'x', claude: 'm', gemini: 'm' }] });
    expect(t.rows[0]!.chain).toEqual(['m']);
    const v2 = normalizeTable({ version: 2, defaultChain: ['a', 'a', '', 'b', 'c', 'd', 'e', 'f'], rows: [] });
    expect(v2.defaultChain).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
  it('falls back to the default table for garbage', () => {
    expect(normalizeTable(null)).toEqual(DEFAULT_TABLE);
    expect(normalizeTable({ version: 2, defaultChain: [], rows: 'x' })).toEqual(DEFAULT_TABLE);
  });
  it('fills an empty v2 chain from the default table', () => {
    const t = normalizeTable({ version: 2, defaultChain: [], rows: DEFAULT_TABLE.rows });
    expect(t.defaultChain).toEqual(DEFAULT_TABLE.defaultChain);
  });
});

describe('validateTable', () => {
  it('accepts the default table', () => expect(validateTable(DEFAULT_TABLE)).toBeUndefined());
  it('rejects empty, duplicated or too long chains', () => {
    expect(validateTable({ ...DEFAULT_TABLE, defaultChain: [] })?.code).toBe('routing.table.emptyChain');
    expect(validateTable({ ...DEFAULT_TABLE, defaultChain: ['a', 'a'] })?.code).toBe('routing.table.duplicate');
    expect(validateTable({ ...DEFAULT_TABLE, defaultChain: Array.from({ length: MAX_CHAIN + 1 }, (_, i) => `m${i}`) })?.code).toBe('routing.table.tooLong');
  });
});

describe('chainFor / rowKey', () => {
  it('uses the row of the level and the default chain otherwise', () => {
    expect(chainFor(DEFAULT_TABLE, 4)).toEqual(['gemini-4-carbon', 'claude-opus-5-5']);
    expect(chainFor(DEFAULT_TABLE, undefined)).toEqual(DEFAULT_TABLE.defaultChain);
    expect(chainFor(DEFAULT_TABLE, 9)).toEqual(DEFAULT_TABLE.defaultChain);
    expect(rowKey([1, 2])).toBe('1,2');
  });
});
