import { describe, expect, it } from 'vitest';
import { shouldSendLocale } from './localeSync';

describe('shouldSendLocale', () => {
  it('does not send while disconnected', () => {
    expect(shouldSendLocale('', 'connecting', 'es')).toBeNull();
    expect(shouldSendLocale('ws:en', 'connecting', 'en')).toBeNull();
  });
  it('sends once on connect, then stays quiet for the same language', () => {
    const key = shouldSendLocale('', 'ws', 'es');
    expect(key).toBe('ws:es');
    expect(shouldSendLocale(key!, 'ws', 'es')).toBeNull();
  });
  it('sends again on language change or reconnect', () => {
    expect(shouldSendLocale('ws:es', 'ws', 'en')).toBe('ws:en');
    expect(shouldSendLocale('ws:es', 'in-process', 'es')).toBe('in-process:es');
  });
});
