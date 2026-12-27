import type { LocalModelFit, ModelRef } from '@hub/shared';
import type { MessageKey } from '../i18n';

export const LOCAL_PRESETS = { ollama: 'http://localhost:11434/v1', lmstudio: 'http://localhost:1234/v1' } as const;

/** True for localhost, 127.0.0.1 and [::1]; false for anything else, including invalid URLs. */
export function isLoopbackUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

/**
 * Choices for the internal-work model: '' (the cloud default) first, then the local models.
 * The label of the '' option is empty here: the component fills it with the translated text.
 */
export function internalModelOptions(models: ModelRef[]): { value: string; label: string }[] {
  return [{ value: '', label: '' }, ...models.filter((m) => m.provider === 'local').map((m) => ({ value: m.model, label: m.label }))];
}

const FIT_KEYS: Record<LocalModelFit['fit'], MessageKey> = {
  good: 'settings.local.fit.good',
  tight: 'settings.local.fit.tight',
  no: 'settings.local.fit.no',
  unknown: 'settings.local.fit.unknown',
};
const AGENT_KEYS: Record<LocalModelFit['agent'], MessageKey> = {
  yes: 'settings.local.agent.yes',
  internalOnly: 'settings.local.agent.internalOnly',
  unknown: 'settings.local.agent.unknown',
};

export function fitLabelKey(fit: LocalModelFit['fit']): MessageKey {
  return FIT_KEYS[fit];
}
export function agentLabelKey(agent: LocalModelFit['agent']): MessageKey {
  return AGENT_KEYS[agent];
}
