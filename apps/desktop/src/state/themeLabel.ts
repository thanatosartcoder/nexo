import type { ThemePalette } from '@hub/ui';
import { hasKey, type MessageKey, type t as T } from '../i18n';

/** A theme's name or subtitle in the UI language; the theme's own text when the dictionary has no key for it. */
export function themeText(th: Pick<ThemePalette, 'id' | 'name' | 'subtitle'>, field: 'name' | 'subtitle', t: typeof T): string {
  const key = `settings.theme.${th.id}.${field}`;
  return hasKey(key) ? t(key as MessageKey) : th[field];
}
