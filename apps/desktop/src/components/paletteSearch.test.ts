import { beforeEach, describe, expect, it } from 'vitest';
import { preloadEnglish, setLocale } from '../i18n';
import { matchItems, sectionItems } from './paletteSearch';

const ids = (query: string) => matchItems(sectionItems(() => {}), query).map((h) => h.id);

describe('palette search', () => {
  beforeEach(async () => setLocale('es', { persist: false }));

  it('finds Settings by its English name when the language is English', async () => {
    await setLocale('en', { persist: false });
    const hits = matchItems(sectionItems(() => {}), 'settings');
    expect(hits.map((h) => h.id)).toEqual(['section:settings']);
    expect(hits[0]!.title).toBe('Go to Settings');
  });

  it('finds Ajustes in Spanish and keeps Spanish keywords working in English', async () => {
    expect(ids('ajustes')).toEqual(['section:settings']);
    await setLocale('en', { persist: false });
    expect(ids('ajustes')).toEqual(['section:settings']);
  });

  it('matches an English query while the UI is in Spanish (labels and synonyms from en.ts)', async () => {
    await preloadEnglish();
    expect(ids('achievements')).toEqual(['section:achievements']);
    expect(ids('branches')).toEqual(['section:worktrees']);
  });

  it('matches a Spanish synonym while the UI is in English, with or without accents', async () => {
    await setLocale('en', { persist: false });
    expect(ids('tablero')).toEqual(['section:tasks']);
    expect(ids('cosmeticos')).toEqual(['section:achievements']);
    expect(ids('cosméticos')).toEqual(['section:achievements']);
  });
});
