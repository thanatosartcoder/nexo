import type { HubCommand, NotificationPrefs } from '@hub/shared';
import type { ThemeId } from '@hub/ui';
import type { Locale } from '../../i18n';
import type { Toast } from '../../state/store';

/** Step 5 click handlers, with their dependencies injected so they can be tested without a store. */

/** A swatch: the same store action as Settings → General (applies the variables, saves, syncs to the core). */
export function pickTheme(d: { setTheme: (id: ThemeId) => void }, id: ThemeId): void {
  d.setTheme(id);
}

/** A notice pill: flips one pref with the same `settings.update` patch Settings → General sends. */
export function toggleNotification(d: { send: (cmd: HubCommand) => void }, prefs: NotificationPrefs | undefined, key: keyof NotificationPrefs): void {
  const on = prefs?.[key] !== false;
  d.send({ c: 'settings.update', patch: { notifications: { ...(prefs ?? {}), [key]: !on } } });
}

/** A language pill: switches live; a dictionary that fails to load shows the same toast as Settings. */
export function pickLanguage(d: { setLocale: (l: Locale) => Promise<void>; showToast: (t: Omit<Toast, 'id'>) => void }, l: Locale): Promise<void> {
  return d.setLocale(l).catch(() => d.showToast({ kind: 'error', text: { key: 'settings.language.loadFailed' } }));
}
