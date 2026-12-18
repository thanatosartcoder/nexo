import { beforeEach, describe, expect, it } from 'vitest';
import { msg } from '@hub/shared';
import { setLocale, t } from '../i18n/locale';
import { slotParts, uiText } from './uiText';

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

  it('splits one translated sentence around a placeholder rendered as markup', async () => {
    const es = slotParts(t, 'prs.unavailableBody', 'cmd');
    expect(es[0]).toMatch(/GitHub CLI \($/);
    expect(es[1]).toMatch(/^\) para inspeccionar/);
    await setLocale('en', { persist: false });
    const en = slotParts(t, 'prs.unavailableBody', 'cmd');
    expect(en.join('gh')).toBe(t('prs.unavailableBody', { cmd: 'gh' }));
    expect(en[1]).toMatch(/^\) to inspect/);
  });
});
