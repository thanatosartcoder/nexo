import { beforeEach, describe, expect, it } from 'vitest';
import type { ThemePalette } from '@hub/ui';
import { setLocale, t } from '../i18n';
import { themeText } from './themeLabel';

const theme = (id: string, name: string, subtitle: string) => ({ id, name, subtitle }) as unknown as ThemePalette;

describe('themeText', () => {
  beforeEach(async () => setLocale('en', { persist: false }));

  it('uses the dictionary for a known theme', () => {
    const th = theme('ocean', 'Abismo', 'Azul medianoche y bruma');
    expect(themeText(th, 'name', t)).toBe(t('settings.theme.ocean.name'));
    expect(themeText(th, 'name', t)).not.toBe('settings.theme.ocean.name');
  });

  it("falls back to the theme's own name and subtitle when there is no key", () => {
    const th = theme('aurora', 'Aurora', 'Verde y violeta');
    expect(themeText(th, 'name', t)).toBe('Aurora');
    expect(themeText(th, 'subtitle', t)).toBe('Verde y violeta');
  });
});
