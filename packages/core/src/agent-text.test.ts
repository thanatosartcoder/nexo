import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT } from './agent-text';

describe('agent text', () => {
  it('is English only', () => {
    const src = readFileSync(new URL('./agent-text.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/[¿¡áéíóúñÁÉÍÓÚÑ]/);
  });

  it("passes the person's text through untouched", () => {
    const title = 'Corregir validación del año';
    const merge = AGENT.mergeConflictTask({ target: 'main', title, files: ['src/ñandú.ts'] });
    expect(merge).toContain(`"${title}"`);
    expect(merge).toContain('src/ñandú.ts');
    expect(AGENT.stepHeader({ n: 2, total: 3, flowName: 'Revisión rápida', label: 'Análisis', note: 'Sigue.' })).toBe(
      'Step 2/3 of flow "Revisión rápida": Análisis. Sigue.',
    );
    expect(AGENT.fixCiTask({ number: 4, title, head: 'a', base: 'b', url: 'u', checkNames: [] })).toContain(title);
  });
});
