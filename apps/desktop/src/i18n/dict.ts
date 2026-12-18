import type { Messages } from './es';

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends string ? string : DeepPartial<T[K]> };
/** English never carries `core.*`: the core already sends English in `msg.message` (plan amendment 3). */
export type EnMessages = DeepPartial<Omit<Messages, 'core'>>;

/** Nested dictionary → flat `a.b.c` map, built once per locale. */
export function flatten(tree: object, prefix = '', out = new Map<string, string>()): Map<string, string> {
  for (const [k, v] of Object.entries(tree)) {
    if (typeof v === 'string') out.set(prefix + k, v);
    else if (v && typeof v === 'object') flatten(v, `${prefix}${k}.`, out);
  }
  return out;
}

const PSEUDO: Record<string, string> = { a: 'á', e: 'é', i: 'í', o: 'ö', u: 'ü', t: 'ţ', A: 'Á', E: 'É', I: 'Í', O: 'Ö', U: 'Ü', T: 'Ţ' };

/** Dev pseudo-locale: accents outside `{…}` and ⟦brackets⟧, so untranslated text stands out. */
export function pseudoize(template: string): string {
  let depth = 0;
  let out = '';
  for (const ch of template) {
    if (ch === '{') depth++;
    if (ch === '}') depth--;
    out += depth === 0 ? (PSEUDO[ch] ?? ch) : ch;
  }
  return `⟦${out}⟧`;
}
