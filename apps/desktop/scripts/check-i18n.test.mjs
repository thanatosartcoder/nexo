import { describe, expect, it } from 'vitest';
import { scan } from './check-i18n.mjs';

describe('check-i18n scan', () => {
  it('flags Spanish literals, JSX text and literal attributes', () => {
    const src = [
      "const a = 'Configuración';",
      '<p>Hola mundo</p>',
      '<button title="Cerrar panel" />',
      '  Texto suelto en JSX',
    ].join('\n');
    expect(scan(src, true).map((h) => h.rule)).toEqual(['accent', 'jsx-text', 'attr', 'jsx-text']);
  });
  it('ignores t() calls, comments and i18n-ignore lines', () => {
    const src = [
      "<p>{t('common.close')}</p>",
      '// Comentario con acentos: configuración',
      "const x = 'Español'; // i18n-ignore",
      '<span>{count}</span>',
      'if (a > b && c < d) return;',
    ].join('\n');
    expect(scan(src, true)).toEqual([]);
  });
});

describe('check-i18n scan, expressions and template literals', () => {
  it.each([
    ['<p>Hola {name}, bienvenido</p>', ['jsx-text']],
    ['<p>Guardar: {x}</p>', ['jsx-text']],
    ['<button aria-label={`Close panel`} />', ['attr']],
  ])('flags %s', (line, rules) => {
    expect(scan(line, true).map((h) => h.rule)).toEqual(rules);
  });
  it.each([
    'if (a > b && c < d) return;',
    '<span>{a > b ? x : y}</span>',
    'const s = `${a}`;',
  ])('ignores %s', (line) => {
    expect(scan(line, true)).toEqual([]);
  });
});
