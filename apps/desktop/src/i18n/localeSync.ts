/**
 * Decides whether this client should push its UI language to the core. Pure so it can be tested.
 * Returns the key to remember as "last sent", or null when nothing must be sent. The key is `connected:lang`,
 * so we send once per (re)connect and once per language change, and never in reaction to the core's own
 * locale echoing back (that made two clients with different languages overwrite each other forever).
 */
export function shouldSendLocale(prevKey: string, connected: string, coreLang: 'es' | 'en'): string | null {
  if (connected !== 'ws' && connected !== 'in-process') return null;
  const key = `${connected}:${coreLang}`;
  return key === prevKey ? null : key;
}
