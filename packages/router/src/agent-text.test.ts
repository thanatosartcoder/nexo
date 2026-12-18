import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('agent text', () => {
  it('is English only', () => {
    const src = readFileSync(new URL('./agent-text.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });
});
