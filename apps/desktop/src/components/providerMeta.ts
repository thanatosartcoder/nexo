import type { LocalSettings, Provider } from '@hub/shared';
import type { useT } from '../i18n';

const NAMES: Record<Provider, string> = { claude: 'Claude', gemini: 'Gemini', opencode: 'OpenCode', local: 'Local' };

/** Display name of a provider. `t` is accepted so a localized name can be added without touching callers. */
export function providerLabel(provider: Provider, _t?: ReturnType<typeof useT>): string {
  return NAMES[provider];
}

/** Providers that get a card in the quotas panel: the local one only when a server is configured. */
export function quotaCards(local: LocalSettings | undefined): Provider[] {
  return local?.baseUrl?.trim() ? ['gemini', 'claude', 'local'] : ['gemini', 'claude'];
}
