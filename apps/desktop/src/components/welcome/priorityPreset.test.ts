import { describe, expect, it } from 'vitest';
import type { AssignmentTable } from '@hub/shared';
// Relative import on purpose (see routingRows.test.ts): only this test reads the router's defaults.
import { DEFAULT_TABLE } from '../../../../../packages/router/src/table';
import { PRESETS, presetOf, priorityPreset } from './priorityPreset';

/** The router's DEFAULT_TABLE (packages/router/src/table.ts), labels shortened. */
const DEFAULT: AssignmentTable = {
  version: 2,
  defaultChain: ['gemini-4-neon', 'claude-sonnet-5-5'],
  rows: [
    { levels: [1, 2], label: 'small', chain: ['gemini-4-hydrogen', 'claude-haiku-5-5'] },
    { levels: [3], label: 'mid', chain: ['gemini-4-neon', 'claude-sonnet-5-5'] },
    { levels: [4, 5], label: 'large', chain: ['gemini-4-carbon', 'claude-opus-5-5'] },
  ],
};
const both = ['claude', 'gemini'] as const;

describe('priorityPreset', () => {
  it('balanced with both providers is exactly the default table', () => {
    expect(priorityPreset('balanced', [...both], DEFAULT)).toEqual(DEFAULT);
  });

  it('saving moves every band one tier down (never below the smallest)', () => {
    const p = priorityPreset('saving', [...both], DEFAULT)!;
    expect(p.defaultChain).toEqual(['gemini-4-hydrogen', 'claude-haiku-5-5']);
    expect(p.rows.map((r) => r.chain)).toEqual([
      ['gemini-4-hydrogen', 'claude-haiku-5-5'],
      ['gemini-4-hydrogen', 'claude-haiku-5-5'],
      ['gemini-4-neon', 'claude-sonnet-5-5'],
    ]);
    // Row structure and labels are the user's own.
    expect(p.rows.map((r) => [r.levels, r.label])).toEqual(DEFAULT.rows.map((r) => [r.levels, r.label]));
    expect(p.version).toBe(2);
  });

  it('quality moves every band one tier up (never above the largest)', () => {
    const p = priorityPreset('quality', [...both], DEFAULT)!;
    expect(p.defaultChain).toEqual(['gemini-4-carbon', 'claude-opus-5-5']);
    expect(p.rows.map((r) => r.chain)).toEqual([
      ['gemini-4-neon', 'claude-sonnet-5-5'],
      ['gemini-4-carbon', 'claude-opus-5-5'],
      ['gemini-4-carbon', 'claude-opus-5-5'],
    ]);
  });

  it('puts the available provider first but keeps the other as a fallback', () => {
    const p = priorityPreset('balanced', ['claude'], DEFAULT)!;
    expect(p.defaultChain).toEqual(['claude-sonnet-5-5', 'gemini-4-neon']);
  });

  it('maps custom rows by their highest level', () => {
    const custom: AssignmentTable = { ...DEFAULT, rows: [{ levels: [1, 2, 3], label: 'easy', chain: ['x'] }, { levels: [5], label: 'hard', chain: ['y'] }] };
    expect(priorityPreset('balanced', [...both], custom)!.rows.map((r) => r.chain[0])).toEqual(['gemini-4-neon', 'gemini-4-carbon']);
  });

  it('is null (selector hidden) without the table or without a provider it can rank', () => {
    expect(priorityPreset('balanced', [...both], undefined)).toBeNull();
    expect(priorityPreset('balanced', ['opencode', 'local'], DEFAULT)).toBeNull();
    expect(priorityPreset('saving', [], DEFAULT)).toBeNull();
  });
});

describe('presetOf', () => {
  it('recognises the table each preset produces', () => {
    for (const k of PRESETS) expect(presetOf(priorityPreset(k, [...both], DEFAULT)!, [...both])).toBe(k);
  });
  it('is undefined for a hand-made table', () => {
    expect(presetOf({ ...DEFAULT, defaultChain: ['claude-opus-5-5'] }, [...both])).toBeUndefined();
    expect(presetOf(undefined, [...both])).toBeUndefined();
  });
});

describe('tier drift', () => {
  it('balanced over the router defaults reproduces DEFAULT_TABLE chains', () => {
    const t = priorityPreset('balanced', ['claude', 'gemini'], DEFAULT_TABLE);
    expect(t?.defaultChain).toEqual(DEFAULT_TABLE.defaultChain);
    expect(t?.rows.map((r) => r.chain)).toEqual(DEFAULT_TABLE.rows.map((r) => r.chain));
  });
});
