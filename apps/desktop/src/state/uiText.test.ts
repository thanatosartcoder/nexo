import { beforeEach, describe, expect, it } from 'vitest';
import { msg } from '@hub/shared';
import { setLocale } from '../i18n/locale';
import { uiText } from './uiText';

describe('uiText', () => {
  beforeEach(async () => setLocale('es', { persist: false }));

  it('keeps plain strings as they are', () => expect(uiText('+20 XP')).toBe('+20 XP'));

  it('translates a key when painted, so a language switch updates it', async () => {
    const text = { key: 'toasts.switchUndone' } as const;
    const es = uiText(text);
    await setLocale('en', { persist: false });
    expect(uiText(text)).not.toBe(es);
    expect(uiText(text)).not.toMatch(/[áéíóúñ¿¡]/);
  });

  it('renders a core Msg in the active language and falls back without one', async () => {
    const m = msg('task.notFound');
    const es = uiText({ msg: m, fallback: 'x' });
    await setLocale('en', { persist: false });
    expect(uiText({ msg: m, fallback: 'x' })).toBe(m.message);
    expect(es).not.toBe(m.message);
    expect(uiText({ fallback: 'raw text' })).toBe('raw text');
  });

  it('joins parts', () => expect(uiText(['[repo] ', { fallback: 'body' }])).toBe('[repo] body'));
});
