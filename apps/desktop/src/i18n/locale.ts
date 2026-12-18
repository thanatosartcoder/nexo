import { create } from 'zustand';
import { formatMessage, type Msg, type MsgParams } from '@hub/shared';
import { flatten, pseudoize } from './dict';
import { es, type MessageKey } from './es';

export type Locale = 'es' | 'en' | 'xx';
export const LOCALE_KEY = 'nexo.locale';

export function detectLocale(stored: string | null, navLang: string | undefined, allowPseudo: boolean): Locale {
  if (stored === 'es' || stored === 'en' || (allowPseudo && stored === 'xx')) return stored;
  return navLang?.toLowerCase().startsWith('es') ? 'es' : 'en';
}

const ES = flatten(es);
let active: Map<string, string> = ES;
let current: Locale = 'es';

/** Minimal store so components re-render only when the language changes. */
export const useLocale = create<{ locale: Locale }>(() => ({ locale: 'es' }));

export const getLocale = (): Locale => current;
/** Locale for Intl APIs (the pseudo-locale formats like English). */
export const intlLocale = (): 'es' | 'en' => (current === 'es' ? 'es' : 'en');

async function dictionaryFor(l: Locale): Promise<Map<string, string>> {
  if (l === 'es') return ES;
  if (l === 'xx') return new Map([...ES].map(([k, v]) => [k, pseudoize(v)]));
  const { en } = await import('./en');
  return flatten(en);
}

export async function setLocale(l: Locale, opts: { persist?: boolean } = {}): Promise<void> {
  active = await dictionaryFor(l);
  current = l;
  if (opts.persist !== false) {
    try {
      localStorage.setItem(LOCALE_KEY, l);
    } catch {
      // Storage may be unavailable; the choice still applies to this session.
    }
  }
  if (typeof document !== 'undefined') document.documentElement.lang = intlLocale();
  useLocale.setState({ locale: l });
}

/** Picks the start-up language and loads its dictionary before the first paint. Never rejects. */
export async function initLocale(): Promise<void> {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LOCALE_KEY);
  } catch {
    // Ignore storage access errors.
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : undefined;
  try {
    await setLocale(detectLocale(stored, nav, import.meta.env.DEV), { persist: false });
  } catch {
    await setLocale('es', { persist: false });
  }
  // Other windows (tray popover, quick capture) follow a change made in Settings.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (e.key === LOCALE_KEY && e.newValue) void setLocale(detectLocale(e.newValue, nav, import.meta.env.DEV), { persist: false });
    });
  }
}

export function t(key: MessageKey, params?: MsgParams): string {
  const tpl = active.get(key) ?? ES.get(key) ?? key;
  return formatMessage(tpl, params, intlLocale());
}

const bound = new Map<Locale, typeof t>();

/** A `t` whose identity is fixed per locale, so memos and callbacks that list it in their deps recompute on a language change. */
export function translatorFor(locale: Locale): typeof t {
  let fn = bound.get(locale);
  if (!fn) {
    fn = (key, params) => t(key, params);
    bound.set(locale, fn);
  }
  return fn;
}

/** Same `t`, plus a subscription so the component re-renders on a language change; its identity changes with the locale. */
export function useT(): typeof t {
  return translatorFor(useLocale((s) => s.locale));
}

/** Text for a core message: dictionary in Spanish, the core's English otherwise; error.raw verbatim. */
export function describeMsg(m: Msg | undefined, fallback: string): string {
  if (!m) return fallback;
  if (m.code === 'error.raw') return String(m.params?.detail ?? m.message);
  const tpl = active.get(`core.${m.code}`);
  return tpl ? formatMessage(tpl, withRoleNames(m.params), intlLocale()) : m.message;
}

/** Notices carry role ids (`stepRole`, `stepRoles`, `targetRole`) when the step has no name of its own: show them in the UI language. */
function withRoleNames(params: MsgParams | undefined): MsgParams | undefined {
  if (!params) return params;
  const name = (id: string) => active.get(`roles.${id}`) ?? ES.get(`roles.${id}`) ?? id;
  const out: MsgParams = { ...params };
  if (typeof params.stepRoles === 'string') out.step = params.stepRoles.split(',').map(name).join(' + ');
  else if (typeof params.stepRole === 'string') out.step = name(params.stepRole);
  if (typeof params.targetRole === 'string') out.target = name(params.targetRole);
  return out;
}
