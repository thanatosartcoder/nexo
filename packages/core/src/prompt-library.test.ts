import { describe, expect, it } from 'vitest';
import { extractPromptVariables, isValidLibrarySlug, renderPromptTemplate, slugifyLibraryName } from '@hub/shared';

describe('prompt template helpers (@hub/shared)', () => {
  it('slugifies Spanish titles into clean lowercase slugs', () => {
    expect(slugifyLibraryName('Revisión de PR (Backend / PHP)')).toBe('revision-de-pr-backend-php');
    expect(slugifyLibraryName('   !!!   ')).toBe('item');
    expect(slugifyLibraryName('   !!!   ', 'regla')).toBe('regla');
    expect(isValidLibrarySlug('estilo-php-12')).toBe(true);
    expect(isValidLibrarySlug('Estilo PHP')).toBe(false);
    expect(isValidLibrarySlug('-bad')).toBe(false);
  });

  it('extracts deduplicated builtin and custom variables with defaults', () => {
    const vars = extractPromptVariables(
      'Analiza {{tarea}} en {{rama}} (entorno {{entorno|staging}}) y revisa {{modulo}} + {{entorno|prod}} + {{ticket}}.',
    );
    expect(vars).toEqual([
      { name: 'tarea', builtin: true },
      { name: 'rama', builtin: true },
      { name: 'entorno', defaultValue: 'staging', builtin: false },
      { name: 'modulo', builtin: true },
      { name: 'ticket', builtin: false },
    ]);
  });

  it('renders provided values, falls back to defaults, and preserves missing placeholders safely', () => {
    const out = renderPromptTemplate(
      'Tarea: {{tarea}}\nEntorno: {{entorno|staging}}\nTicket: {{ticket}}\nRama: {{rama}}',
      { tarea: 'APP-101', rama: 'feature/APP-101', entorno: '' },
    );
    expect(out).toBe('Tarea: APP-101\nEntorno: staging\nTicket: {{ticket}}\nRama: feature/APP-101');
  });
});
