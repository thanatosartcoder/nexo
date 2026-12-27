import { describe, expect, it, vi } from 'vitest';
import { pickLanguage, pickTheme, toggleNotification } from './welcomeActions';

describe('step 5 actions', () => {
  it('a swatch applies the theme with the store action', () => {
    const setTheme = vi.fn();
    pickTheme({ setTheme }, 'forest');
    expect(setTheme).toHaveBeenCalledWith('forest');
  });

  it('a notice pill sends the same patch as Settings → General', () => {
    const send = vi.fn();
    toggleNotification({ send }, { sounds: false }, 'quotaExhausted');
    expect(send).toHaveBeenCalledWith({ c: 'settings.update', patch: { notifications: { sounds: false, quotaExhausted: false } } });
    toggleNotification({ send }, { quotaExhausted: false }, 'quotaExhausted');
    expect(send).toHaveBeenLastCalledWith({ c: 'settings.update', patch: { notifications: { quotaExhausted: true } } });
    toggleNotification({ send }, undefined, 'prOrCi');
    expect(send).toHaveBeenLastCalledWith({ c: 'settings.update', patch: { notifications: { prOrCi: false } } });
  });

  it('a language pill switches with setLocale, and toasts when it fails', async () => {
    const setLocale = vi.fn(() => Promise.resolve());
    const showToast = vi.fn();
    await pickLanguage({ setLocale, showToast }, 'en');
    expect(setLocale).toHaveBeenCalledWith('en');
    expect(showToast).not.toHaveBeenCalled();
    await pickLanguage({ setLocale: () => Promise.reject(new Error('x')), showToast }, 'es');
    expect(showToast).toHaveBeenCalledWith({ kind: 'error', text: { key: 'settings.language.loadFailed' } });
  });
});
