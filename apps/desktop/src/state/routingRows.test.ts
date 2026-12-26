import { describe, expect, it } from 'vitest';
// Relative import on purpose: the desktop bundle does not depend on @hub/router, only this test reads its defaults.
import { DEFAULT_TABLE } from '../../../../packages/router/src/select';
import { setLocale, t } from '../i18n/locale';
import { routingRowLabel } from './routingRows';

describe('routingRowLabel', () => {
  it('translates every untouched default row by its levels', async () => {
    await setLocale('en', { persist: false });
    for (const row of DEFAULT_TABLE.rows) {
      const label = routingRowLabel(row, t);
      expect(label).not.toBe(row.label);
      expect(label).not.toMatch(/[áéíóúñ]/);
    }
  });

  it('keeps a label the person edited, even on a default level', async () => {
    await setLocale('en', { persist: false });
    expect(routingRowLabel({ levels: [3], label: 'Mis features' }, t)).toBe('Mis features');
    expect(routingRowLabel({ levels: [3, 4], label: 'Features normales' }, t)).toBe('Features normales');
  });

  it('shows the Spanish default in Spanish', async () => {
    await setLocale('es', { persist: false });
    const row = DEFAULT_TABLE.rows[1]!;
    expect(routingRowLabel(row, t)).toBe(row.label);
  });
});
