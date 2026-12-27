import { afterEach, describe, expect, it } from 'vitest';
import { flatten } from './dict';
import { hasKey, loadNamespace, setLocale, t } from './locale';
import { welcome as welcomeEs } from './ns/welcome.es';
import { welcome as welcomeEn } from './ns/welcome.en';

describe('loadNamespace', () => {
  afterEach(async () => setLocale('es', { persist: false }));

  it('merges the namespace into the dictionary only once loaded', async () => {
    expect(hasKey('welcome.hello.title')).toBe(false);
    await loadNamespace('welcome');
    expect(hasKey('welcome.hello.title')).toBe(true);
    expect(t('welcome.hello.title')).toBe(welcomeEs.hello.title);
  });

  it('is idempotent', async () => {
    const a = loadNamespace('welcome');
    expect(loadNamespace('welcome')).toBe(a);
    await a;
  });

  it('re-merges on a language change: English after setLocale(en), Spanish again after setLocale(es)', async () => {
    await loadNamespace('welcome');
    await setLocale('en', { persist: false });
    expect(t('welcome.hello.title')).toBe(welcomeEn.hello.title);
    expect(t('welcome.hello.title')).not.toBe(welcomeEs.hello.title);
    await setLocale('es', { persist: false });
    expect(t('welcome.hello.title')).toBe(welcomeEs.hello.title);
  });

  it('keeps the main dictionary working alongside the namespace', async () => {
    await loadNamespace('welcome');
    await setLocale('en', { persist: false });
    expect(t('common.justNow')).toBe('just now');
  });
});

describe('welcome namespace parity', () => {
  it('has the same flattened keys in es and en', () => {
    const es = [...flatten(welcomeEs).keys()].sort();
    const en = [...flatten(welcomeEn).keys()].sort();
    expect(en).toEqual(es);
  });
  it('has the same placeholders per key', () => {
    const ph = (s: string) => [...s.matchAll(/\{(\w+)/g)].map((m) => m[1]).sort();
    const en = flatten(welcomeEn);
    for (const [k, v] of flatten(welcomeEs)) expect(ph(en.get(k) ?? ''), k).toEqual(ph(v));
  });
});
