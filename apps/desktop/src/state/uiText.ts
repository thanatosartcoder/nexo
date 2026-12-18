import type { Msg, MsgParams } from '@hub/shared';
import { describeMsg, t, type MessageKey } from '../i18n';

/**
 * Text kept in state and translated when painted, so a language switch updates what is on screen:
 * a literal (data, XP), a dictionary key, a core `Msg` with its fallback, or parts joined in order.
 */
export type UiText = string | { key: MessageKey; params?: MsgParams } | { msg?: Msg; fallback: string } | UiText[];

export function uiText(x: UiText): string {
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map(uiText).join('');
  if ('key' in x) return t(x.key, x.params);
  return describeMsg(x.msg, x.fallback);
}

const SLOT = '\u0001';

/**
 * A whole translated sentence split around one placeholder, so the caller can render that value as markup
 * (`<code>`) without gluing translated halves together: `[before, after]`.
 */
export function slotParts(t: (key: MessageKey, params?: MsgParams) => string, key: MessageKey, slot: string, params?: MsgParams): [string, string] {
  const [before = '', ...rest] = t(key, { ...params, [slot]: SLOT }).split(SLOT);
  return [before, rest.join('')];
}
