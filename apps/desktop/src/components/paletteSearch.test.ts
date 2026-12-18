import { beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { matchItems, sectionItems } from './paletteSearch';

describe('palette search', () => {
  beforeEach(async () => setLocale('es', { persist: false }));

  it('finds Settings by its English name when the language is English', async () => {
    await setLocale('en', { persist: false });
    const hits = matchItems(sectionItems(() => {}), 'settings');
    expect(hits.map((h) => h.id)).toEqual(['section:settings']);
    expect(hits[0]!.title).toBe('Go to Settings');
  });

  it('finds Ajustes in Spanish and keeps Spanish keywords working in English', async () => {
    expect(matchItems(sectionItems(() => {}), 'ajustes').map((h) => h.id)).toEqual(['section:settings']);
    await setLocale('en', { persist: false });
    expect(matchItems(sectionItems(() => {}), 'ajustes').map((h) => h.id)).toEqual(['section:settings']);
  });
});
