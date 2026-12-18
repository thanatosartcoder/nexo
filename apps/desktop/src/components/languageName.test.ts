import { afterEach, describe, expect, it } from 'vitest';
import { setLocale, t } from '../i18n';
import { languageName } from './LanguageBar';

describe('languageName', () => {
  afterEach(async () => setLocale('es', { persist: false }));

  it('paints the core\'s collapsed tail "Otros" in the UI language', async () => {
    expect(languageName('Otros', t)).toBe('Otros');
    await setLocale('en', { persist: false });
    expect(languageName('Otros', t)).toBe('Other');
  });

  it('leaves real language names alone', async () => {
    await setLocale('en', { persist: false });
    expect(languageName('TypeScript', t)).toBe('TypeScript');
  });
});

describe('task level label', () => {
  afterEach(async () => setLocale('es', { persist: false }));

  it('abbreviates the level per language', async () => {
    expect(t('tasks.card.level', { level: 3 })).toBe('N3');
    await setLocale('en', { persist: false });
    expect(t('tasks.card.level', { level: 3 })).toBe('L3');
  });
});
