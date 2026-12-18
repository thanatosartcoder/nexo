/** Named values for a message template: `{name}` placeholders and plural counts. */
export type MsgParams = Record<string, string | number>;

const pluralRules = new Map<string, Intl.PluralRules>();
const numberFormats = new Map<string, Intl.NumberFormat>();

function rules(locale: string): Intl.PluralRules {
  let r = pluralRules.get(locale);
  if (!r) pluralRules.set(locale, (r = new Intl.PluralRules(locale)));
  return r;
}

function numbers(locale: string): Intl.NumberFormat {
  let f = numberFormats.get(locale);
  if (!f) numberFormats.set(locale, (f = new Intl.NumberFormat(locale)));
  return f;
}

/** Reads the `{…}` group that opens at `open` (nested braces allowed). */
function readGroup(s: string, open: number): { inner: string; end: number } | undefined {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}' && --depth === 0) return { inner: s.slice(open + 1, i), end: i + 1 };
  }
  return undefined;
}

const SELECTOR = /^\s*(=\d+|zero|one|two|few|many|other)\s*/;
const SELECT_KEY = /^\s*([\w-]+)\s*/;

/** `key {text} key {text} …` → map of branches. */
function branches(body: string, selector: RegExp): Map<string, string> {
  const options = new Map<string, string>();
  let i = 0;
  while (i < body.length) {
    const m = selector.exec(body.slice(i));
    if (!m) break;
    const start = i + m[0].length;
    const g = body[start] === '{' ? readGroup(body, start) : undefined;
    if (!g) break;
    options.set(m[1]!, g.inner);
    i = g.end;
  }
  return options;
}

function plural(body: string, n: number, params: MsgParams, locale: string): string {
  const options = branches(body, SELECTOR);
  const pick =
    options.get(`=${n}`) ??
    (n === 0 ? options.get('zero') : undefined) ??
    options.get(rules(locale).select(n)) ??
    options.get('other') ??
    '';
  return formatMessage(pick.replaceAll('#', numbers(locale).format(n)), params, locale);
}

/**
 * Minimal message formatter shared by core and desktop: `{name}` interpolation,
 * `{n, plural, one {…} other {…}}` resolved with Intl.PluralRules and
 * `{key, select, a {…} other {…}}` picked by value. Not a full ICU parser.
 */
export function formatMessage(template: string, params: MsgParams = {}, locale = 'en'): string {
  let out = '';
  let i = 0;
  while (i < template.length) {
    const open = template.indexOf('{', i);
    if (open < 0) return out + template.slice(i);
    out += template.slice(i, open);
    const g = readGroup(template, open);
    if (!g) return out + template.slice(open);
    let pm = /^\s*(\w+)\s*,\s*plural\s*,([\s\S]*)$/.exec(g.inner);
    if (pm) {
      const raw = params[pm[1]!];
      const n = typeof raw === 'number' ? raw : raw !== undefined ? Number(raw) : Number.NaN;
      out += Number.isFinite(n) ? plural(pm[2]!, n, params, locale) : template.slice(open, g.end);
    } else if ((pm = /^\s*(\w+)\s*,\s*select\s*,([\s\S]*)$/.exec(g.inner))) {
      const raw = params[pm[1]!];
      const options = branches(pm[2]!, SELECT_KEY);
      const pick = raw === undefined ? undefined : (options.get(String(raw)) ?? options.get('other'));
      out += pick === undefined ? template.slice(open, g.end) : formatMessage(pick, params, locale);
    } else {
      const key = g.inner.trim();
      out += Object.hasOwn(params, key) ? String(params[key]) : template.slice(open, g.end);
    }
    i = g.end;
  }
  return out;
}
