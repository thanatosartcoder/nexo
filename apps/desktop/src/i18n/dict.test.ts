import { describe, expect, it } from 'vitest';
import { flatten, pseudoize } from './dict';

describe('dict helpers', () => {
  it('flattens nested zones into dotted keys', () => {
    expect([...flatten({ a: { b: 'x', c: { d: 'y' } }, e: 'z' })]).toEqual([
      ['a.b', 'x'],
      ['a.c.d', 'y'],
      ['e', 'z'],
    ]);
  });
  it('pseudoizes text but keeps placeholders intact', () => {
    expect(pseudoize('Texto {name}')).toBe('⟦Ţéxţö {name}⟧');
  });
});
