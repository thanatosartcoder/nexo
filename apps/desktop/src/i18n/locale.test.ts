import { beforeEach, describe, expect, it } from 'vitest';
import { msg } from '@hub/shared';
import { describeMsg, detectLocale, getLocale, setLocale, t, translatorFor } from './locale';

describe('detectLocale', () => {
  it('prefers the stored value', () => expect(detectLocale('en', 'es-ES', false)).toBe('en'));
  it('maps es* to es and anything else to en', () => {
    expect(detectLocale(null, 'es-MX', false)).toBe('es');
    expect(detectLocale(null, 'fr-FR', false)).toBe('en');
    expect(detectLocale(null, undefined, false)).toBe('en');
  });
  it('accepts the pseudo-locale only when allowed', () => {
    expect(detectLocale('xx', 'es', false)).toBe('es');
    expect(detectLocale('xx', 'es', true)).toBe('xx');
  });
  it('ignores garbage in storage', () => expect(detectLocale('de', 'es', false)).toBe('es'));
});

describe('t and describeMsg', () => {
  beforeEach(async () => setLocale('es', { persist: false }));

  it('translates and interpolates in Spanish', () => {
    expect(t('core.task.merged', { title: 'A', target: 'main', files: 1 })).toBe('«A» fusionada en main (1 archivo).');
  });
  it('loads English and falls back to Spanish when English lacks a key', async () => {
    await setLocale('en', { persist: false });
    expect(getLocale()).toBe('en');
    expect(t('common.justNow')).toBe('just now');
    // en.ts never carries core.* (amendment 3), so t() falls back to the Spanish entry.
    expect(t('core.memory.noteSaved')).toBe('Nota guardada en el Context Hub.');
  });
  it('uses msg.message in English and the dictionary in Spanish', async () => {
    const m = msg('pr.merged', { number: 7, method: 'squash' });
    expect(describeMsg(m, 'x')).toBe('PR #7 fusionado en GitHub (squash).');
    await setLocale('en', { persist: false });
    expect(describeMsg(m, 'x')).toBe('PR #7 merged on GitHub (squash).');
  });
  it('names the step by its role id in the UI language', () => {
    const named = msg('flow.approved', { flow: 'F', step: 'Reviewer', stepRole: 'investigator' });
    expect(describeMsg(named, 'x')).toBe('Flujo «F»: aprobado; sigue con Investigador.');
    const group = msg('flow.approved', { flow: 'F', step: 'Tester + Docs', stepRoles: 'tester,docs' });
    expect(describeMsg(group, 'x')).toBe('Flujo «F»: aprobado; sigue con Tester + Docs.');
    const own = msg('flow.approved', { flow: 'F', step: 'Mi paso' });
    expect(describeMsg(own, 'x')).toBe('Flujo «F»: aprobado; sigue con Mi paso.');
  });
  it('shows error.raw untranslated and uses the fallback without msg', () => {
    expect(describeMsg(msg('error.raw', { detail: 'fatal: bad ref' }), 'x')).toBe('fatal: bad ref');
    expect(describeMsg(undefined, 'texto antiguo')).toBe('texto antiguo');
  });
  it('has English store toasts without Spanish characters', async () => {
    await setLocale('en', { persist: false });
    expect(t('toasts.handoffReady')).not.toMatch(/[áéíóúñ]/);
  });
  it('wraps text in the pseudo-locale', async () => {
    await setLocale('xx', { persist: false });
    expect(t('common.close')).toBe('⟦Cérrár⟧');
  });
});

describe('translatorFor', () => {
  it('is stable per locale and changes identity across locales', () => {
    expect(translatorFor('es')).toBe(translatorFor('es'));
    expect(translatorFor('es')).not.toBe(translatorFor('en'));
  });
  it('translates with the active locale', async () => {
    await setLocale('en', { persist: false });
    expect(translatorFor('en')('common.justNow')).toBe('just now');
    await setLocale('es', { persist: false });
  });
});
