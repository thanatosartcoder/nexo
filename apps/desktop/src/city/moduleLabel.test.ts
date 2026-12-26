import { describe, expect, it } from 'vitest';
import { setLocale, t } from '../i18n/locale';
import { moduleLabel } from './moduleLabel';

describe('moduleLabel', () => {
  it('labels the root group in the UI language and leaves other names alone', async () => {
    await setLocale('en', { persist: false });
    expect(moduleLabel('(raíz)', t)).toBe('(root)');
    expect(moduleLabel('components', t)).toBe('components');
    await setLocale('es', { persist: false });
    expect(moduleLabel('(raíz)', t)).toBe('(raíz)');
  });
});
