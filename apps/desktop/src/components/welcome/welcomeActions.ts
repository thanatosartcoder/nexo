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

/**
 * Writes `prompt` into the TopBar's #new-task field and focuses it, without submitting. The field is a React
 * controlled input, so the value goes through the prototype's native setter and a bubbling `input` event, which
 * React turns into its onChange (a plain `el.value = …` would be overwritten on the next render).
 */
export function fillNewTask(el: HTMLInputElement | null, prompt: string): boolean {
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')?.set;
  if (setter) setter.call(el, prompt);
  else el.value = prompt;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
  el.setSelectionRange?.(prompt.length, prompt.length);
  return true;
}

/**
 * Step 6 idea card: closes the welcome with no flight, then fills #new-task once the overlay is gone. Never sends:
 * the user submits the task. `later` runs after the welcome unmounts (it cannot be cleaned up with it, by design).
 */
export function pickIdea(
  d: { finish: (o?: { fly?: boolean }) => void; later: (fn: () => void) => void; fill: (prompt: string) => boolean; dismissStarter: () => void },
  prompt: string,
): void {
  // The person already chose what to do: no second card offering the same thing after the bubbles.
  d.dismissStarter();
  d.finish({ fly: false });
  d.later(() => d.fill(prompt));
}

/**
 * Step 6 "custom flow" pill: the same steps as starterActions.flow (components/lumi/starterActions.ts): close, one
 * generation at a time, `flow.generateFromRepo`, then Flows. Mirrored rather than imported: sharing that module
 * with the lazy StarterCard makes Vite split it into its own chunk and grows the index's preload map.
 */
export function generateFlow(d: {
  dismiss: () => void;
  isGenerating: () => boolean;
  setGenerating: (on: boolean) => void;
  send: (cmd: HubCommand) => void;
  setSection: (s: 'workflows') => void;
  dismissStarter: () => void;
}): void {
  d.dismissStarter();
  d.dismiss();
  if (d.isGenerating()) return;
  d.setGenerating(true);
  d.send({ c: 'flow.generateFromRepo' });
  d.setSection('workflows');
}
