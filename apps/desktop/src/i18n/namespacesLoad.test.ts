import { beforeEach, describe, expect, it, vi } from 'vitest';
import { welcome as welcomeEs } from './ns/welcome.es';
import { welcome as welcomeEn } from './ns/welcome.en';

/** A fresh locale module per test: namespace state is module-level. */
const fresh = async () => {
  vi.resetModules();
  return import('./locale');
};

describe('loadNamespace races and retries', () => {
  beforeEach(() => vi.restoreAllMocks());

  it('setLocale(en) started before loadNamespace resolves still ends in English', async () => {
    const m = await fresh();
    const ns = m.loadNamespace('welcome');
    const loc = m.setLocale('en', { persist: false });
    await Promise.all([ns, loc]);
    expect(m.isNamespaceLoaded('welcome')).toBe(true);
    expect(m.t('welcome.hello.title')).toBe(welcomeEn.hello.title);
  });

  it('loadNamespace started before setLocale(en) also ends in English', async () => {
    const m = await fresh();
    const loc = m.setLocale('en', { persist: false });
    const ns = m.loadNamespace('welcome');
    await Promise.all([ns, loc]);
    expect(m.t('welcome.hello.title')).toBe(welcomeEn.hello.title);
  });

  it('a failed English merge is not "loaded", and the next call retries only English', async () => {
    const m = await fresh();
    await m.setLocale('en', { persist: false });
    const real = m.namespaceLoaders('welcome');
    const es = vi.fn(real.es);
    const en = vi.fn().mockRejectedValueOnce(new Error('offline')).mockImplementation(real.en);
    m.namespaceLoaders('welcome', { es, en });

    await expect(m.loadNamespace('welcome')).rejects.toThrow('offline');
    expect(m.hasKey('welcome.hello.title')).toBe(true);
    expect(m.isNamespaceLoaded('welcome')).toBe(false);
    // Spanish fallback until English arrives.
    expect(m.t('welcome.hello.title')).toBe(welcomeEs.hello.title);

    await m.loadNamespace('welcome');
    expect(m.isNamespaceLoaded('welcome')).toBe(true);
    expect(m.t('welcome.hello.title')).toBe(welcomeEn.hello.title);
    expect(es).toHaveBeenCalledTimes(1);
    expect(en).toHaveBeenCalledTimes(2);
  });

  it('in Spanish, loaded means the Spanish part merged', async () => {
    const m = await fresh();
    await m.setLocale('es', { persist: false });
    expect(m.isNamespaceLoaded('welcome')).toBe(false);
    await m.loadNamespace('welcome');
    expect(m.isNamespaceLoaded('welcome')).toBe(true);
  });
});
