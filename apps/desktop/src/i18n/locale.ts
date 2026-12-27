import { create } from 'zustand';
import { MSG_EN, formatMessage, type Msg, type MsgCode, type MsgParams } from '@hub/shared';
import { flatten, pseudoize } from './dict';
import { es, type MessageKey } from './es';
import type { WelcomeKey } from './ns/welcome.es';
import type { ChecklistKey } from './ns/checklist.es';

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

let EN: Map<string, string> | undefined;
let enLoading: Promise<Map<string, string>> | undefined;

/** Lazy namespaces (spec §13.4): dictionaries kept out of the index, merged into ES/EN when a lazy chunk needs them. */
export type Namespace = 'welcome' | 'checklist';
/** Any key `t()` knows: the main dictionary plus every lazy namespace (only valid once its namespace is loaded). */
export type AnyKey = MessageKey | WelcomeKey | ChecklistKey;
type Tree = Record<string, unknown>;
type Loaders = { es: () => Promise<Tree>; en: () => Promise<Tree> };
const NAMESPACES: Record<Namespace, Loaders> = {
  welcome: {
    es: () => import('./ns/welcome.es').then((m) => m.welcome),
    en: () => import('./ns/welcome.en').then((m) => m.welcome),
  },
  checklist: {
    es: () => import('./ns/checklist.es').then((m) => m.checklist),
    en: () => import('./ns/checklist.en').then((m) => m.checklist),
  },
};
/** Namespaces whose Spanish is merged into ES (English follows them into EN). */
const loadedNs = new Set<Namespace>();
const enMerged = new Set<Namespace>();
const nsLoads = new Map<Namespace, Promise<void>>();
const nsEnglish = new Map<Namespace, Promise<void>>();

/** Test seam: reads a namespace's loaders, or replaces them (to simulate a failed chunk). */
export function namespaceLoaders(name: Namespace, next?: Loaders): Loaders {
  if (next) NAMESPACES[name] = next;
  return NAMESPACES[name];
}

/** Merges a namespace's English into EN, once (EN must be loaded); a failure is retried by the next caller. */
function mergeEnglish(name: Namespace): Promise<void> {
  let p = nsEnglish.get(name);
  if (!p) {
    p = NAMESPACES[name].en().then((tree) => {
      flatten(tree, `${name}.`, EN!);
      enMerged.add(name);
    });
    p.catch(() => nsEnglish.delete(name));
    nsEnglish.set(name, p);
  }
  return p;
}

/** Fully loaded: its Spanish is merged, and its English too whenever English is loaded. */
export function isNamespaceLoaded(name: Namespace): boolean {
  return loadedNs.has(name) && (!EN || enMerged.has(name));
}

/** The English dictionary, loaded on demand once and shared by setLocale and search; carries every loaded namespace. */
async function english(): Promise<Map<string, string>> {
  enLoading ??= import('./en').then(
    ({ en }) => (EN = flatten(en)),
    (e: unknown) => {
      enLoading = undefined;
      throw e;
    },
  );
  const map = await enLoading;
  await Promise.all([...loadedNs].map(mergeEnglish));
  return map;
}

/**
 * Loads a lazy namespace and merges it into the Spanish dictionary, and into English when English is loaded.
 * Remembered, so a later setLocale('en') merges its English too. Idempotent: the same promise per namespace.
 */
export function loadNamespace(name: Namespace): Promise<void> {
  let p = nsLoads.get(name);
  if (!p) {
    p = (async () => {
      // Spanish merges once; a retry after a failed English merge only fetches English.
      if (!loadedNs.has(name)) {
        flatten(await NAMESPACES[name].es(), `${name}.`, ES);
        loadedNs.add(name);
      }
      if (EN) await mergeEnglish(name);
      // The pseudo-locale is a copy of ES: rebuild it so the namespace shows up there too.
      if (current === 'xx') active = await dictionaryFor('xx');
    })();
    p.catch(() => nsLoads.delete(name));
    nsLoads.set(name, p);
  }
  return p;
}

async function dictionaryFor(l: Locale): Promise<Map<string, string>> {
  if (l === 'es') return ES;
  if (l === 'xx') return new Map([...ES].map(([k, v]) => [k, pseudoize(v)]));
  return english();
}

/** Loads English without switching to it, so search can match both languages (see bothLanguages). */
export function preloadEnglish(): Promise<unknown> {
  return english();
}

/** Whether the dictionaries know `key` (for keys built from data, such as theme ids). */
export function hasKey(key: string): boolean {
  return ES.has(key);
}

/** Search text only, never shown: a key's Spanish text plus its English once loaded (preloadEnglish). */
export function bothLanguages(key: MessageKey): string {
  const es = ES.get(key) ?? '';
  const en = EN?.get(key);
  return en && en !== es ? `${es} ${en}` : es;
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

export function t(key: AnyKey, params?: MsgParams): string {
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
  const tpl = coreTemplate(m.code);
  return tpl ? render(tpl, m.params) : m.message;
}

/** `core.<code>` in the active dictionary (es, pseudo); English (no core zone) uses MSG_EN. */
function coreTemplate(code: string): string | undefined {
  return active.get(`core.${code}`) ?? (Object.hasOwn(MSG_EN, code) ? MSG_EN[code as MsgCode] : undefined);
}

function render(tpl: string, params: MsgParams | undefined): string {
  return formatMessage(tpl, localNumbers(tpl, withNested(tpl, withRoleNames(params))), intlLocale());
}

/** Numbers that are identifiers, not quantities: never grouped (PR #1234, HTTP 404, line 1200). */
const ID_PARAMS = new Set(['number', 'status', 'line', 'runId']);

/** Number params in the UI's number format, except plural/select selectors (their `#` is formatted already) and ids. */
function localNumbers(tpl: string, params: MsgParams | undefined): MsgParams | undefined {
  if (!params) return params;
  const selectors = new Set([...tpl.matchAll(/\{\s*(\w+)\s*,\s*(?:plural|select)/g)].map((x) => x[1]!));
  const out: MsgParams = { ...params };
  for (const [k, v] of Object.entries(params)) {
    if (typeof v === 'number' && !selectors.has(k) && !ID_PARAMS.has(k)) out[k] = v.toLocaleString(intlLocale());
  }
  return out;
}

/**
 * A nested coded message (`<name>Code`, inner params as `<name>.<key>`; see nestMsg in @hub/shared)
 * is rendered into `<name>` in the UI language, only when the outer template uses `{<name>}`.
 */
function withNested(outerTpl: string, params: MsgParams | undefined): MsgParams | undefined {
  if (!params) return params;
  let out: MsgParams | undefined;
  for (const [k, v] of Object.entries(params)) {
    if (!k.endsWith('Code') || typeof v !== 'string') continue;
    const name = k.slice(0, -4);
    if (!outerTpl.includes(`{${name}}`)) continue;
    const tpl = coreTemplate(v);
    if (!tpl) continue;
    const inner: MsgParams = {};
    for (const [ik, iv] of Object.entries(params)) if (ik.startsWith(`${name}.`)) inner[ik.slice(name.length + 1)] = iv;
    out ??= { ...params };
    out[name] = formatMessage(tpl, localNumbers(tpl, inner), intlLocale());
  }
  return out ?? params;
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
