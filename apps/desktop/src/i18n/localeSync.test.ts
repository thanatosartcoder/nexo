import { describe, expect, it } from 'vitest';
import { shouldSendLocale } from './localeSync';

describe('shouldSendLocale', () => {
  it('does not send while disconnected and resets the key', () => {
    expect(shouldSendLocale('', 'connecting', 'es')).toEqual({ send: false, nextKey: '' });
    expect(shouldSendLocale('ws:en', 'connecting', 'en')).toEqual({ send: false, nextKey: '' });
  });
  it('sends once on connect, then stays quiet for the same language', () => {
    const first = shouldSendLocale('', 'ws', 'es');
    expect(first).toEqual({ send: true, nextKey: 'ws:es' });
    expect(shouldSendLocale(first.nextKey, 'ws', 'es').send).toBe(false);
  });
  it('sends again on language change or mode change', () => {
    expect(shouldSendLocale('ws:es', 'ws', 'en')).toEqual({ send: true, nextKey: 'ws:en' });
    expect(shouldSendLocale('ws:es', 'in-process', 'es').send).toBe(true);
  });
  it('sends again after a disconnect and reconnect with the same language', () => {
    const a = shouldSendLocale('', 'ws', 'es');
    const down = shouldSendLocale(a.nextKey, 'connecting', 'es');
    expect(shouldSendLocale(down.nextKey, 'ws', 'es').send).toBe(true);
  });
});
