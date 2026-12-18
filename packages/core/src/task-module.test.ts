import { describe, expect, it } from 'vitest';
import { inferTaskModule } from './task-module';

const modules = ['core', 'desktop', 'Pagos'];
const moduleFor = (p: string) => (p.startsWith('packages/core/') ? 'core' : p.startsWith('apps/desktop/') ? 'desktop' : undefined);

describe('inferTaskModule', () => {
  it('reads the "Módulo:" line written by the city card (first segment of a drill-down scope)', () => {
    expect(inferTaskModule('Arreglar algo\nMódulo: desktop/Componentes\nRutas: apps/desktop/src', modules, moduleFor)).toBe('desktop');
  });

  it('uses the building most mentioned file paths belong to', () => {
    expect(inferTaskModule('Ver packages/core/src/a.ts y packages/core/src/b.ts, y apps/desktop/x.tsx', modules, moduleFor)).toBe('core');
  });

  it('falls back to exactly one building name mentioned as a word, case and accent insensitive', () => {
    expect(inferTaskModule('Refactor del módulo pagos', modules, moduleFor)).toBe('Pagos');
    expect(inferTaskModule('core y desktop', modules, moduleFor)).toBeUndefined();
    expect(inferTaskModule('nada que ver', modules, moduleFor)).toBeUndefined();
  });
});
