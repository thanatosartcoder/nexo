import { describe, expect, it } from 'vitest';
import { MSG_EN, type MsgCode } from '@hub/shared';
import { flatten } from './dict';
import { es } from './es';

/** Top-level placeholders: `{name}` and `{name, plural|select, …}` selectors, ignoring text inside branches. */
function placeholders(tpl: string): string[] {
  const out = new Set<string>();
  let depth = 0;
  for (let i = 0; i < tpl.length; i++) {
    if (tpl[i] === '{') {
      if (depth === 0) {
        const m = /^\{\s*(\w+)\s*(?:\}|,)/.exec(tpl.slice(i));
        if (m) out.add(m[1]!);
      }
      depth++;
    } else if (tpl[i] === '}') depth--;
  }
  return [...out].sort();
}

describe('core message parity (es.ts vs MSG_EN)', () => {
  it('uses the same top-level placeholders in every core.<code>', () => {
    const ES = flatten(es);
    for (const code of Object.keys(MSG_EN) as MsgCode[]) {
      const esTpl = ES.get(`core.${code}`);
      expect(esTpl, code).toBeDefined();
      expect(placeholders(esTpl!), code).toEqual(placeholders(MSG_EN[code]));
    }
  });
});
