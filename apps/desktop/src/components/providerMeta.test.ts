import { afterEach, describe, expect, it } from 'vitest';
import { color, providerColor } from '@hub/ui';
import { setLocale, t } from '../i18n';
import { providerLabel, quotaCards } from './providerMeta';

describe('providerLabel', () => {
  afterEach(async () => setLocale('es', { persist: false }));

  it('names the local provider "Local"', () => {
    expect(providerLabel('local', t)).toBe('Local');
    expect(providerLabel('claude', t)).toBe('Claude');
  });
});

describe('providerColor.local', () => {
  it('reuses an existing palette token that no other provider uses', () => {
    const tokens = Object.values(color) as string[];
    expect(tokens).toContain(providerColor.local);
    expect(providerColor.local).not.toBe(providerColor.claude);
    expect(providerColor.local).not.toBe(providerColor.gemini);
    expect(providerColor.local).not.toBe(providerColor.opencode);
  });
});

describe('quotaCards', () => {
  it('has no local card without a configured server', () => {
    expect(quotaCards(undefined)).toEqual(['gemini', 'claude']);
    expect(quotaCards({})).toEqual(['gemini', 'claude']);
    expect(quotaCards({ baseUrl: '  ' })).toEqual(['gemini', 'claude']);
  });

  it('adds the local card when baseUrl is set', () => {
    expect(quotaCards({ baseUrl: 'http://127.0.0.1:11434/v1' })).toEqual(['gemini', 'claude', 'local']);
  });
});
