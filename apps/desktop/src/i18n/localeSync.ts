/**
 * Decides whether this client should push its UI language to the core. Pure so it can be tested.
 * Returns whether to send and the key to remember as "last sent". When disconnected the key resets to '' so a
 * reconnect with the same language sends again (the core keeps settings per repo database). The key is `connected:lang`,
 * so we send once per (re)connect and once per language change, and never in reaction to the core's own
 * locale echoing back (that made two clients with different languages overwrite each other forever).
 */
export function shouldSendLocale(
  prevKey: string,
  connected: string,
  coreLang: 'es' | 'en',
): { send: boolean; nextKey: string } {
  if (connected !== 'ws' && connected !== 'in-process') return { send: false, nextKey: '' };
  const key = `${connected}:${coreLang}`;
  return { send: key !== prevKey, nextKey: key };
}
