import { createContext, type CSSProperties } from 'react';

/** True while the surrounding ProfileAnchor is hovered, focused from the keyboard or showing its card. */
export const AnchorActiveContext = createContext(false);

/** Accent ring the Avatar draws while its anchor is active; box-shadow, so it never moves layout. */
export const AVATAR_ACTIVE_RING = '0 0 0 2px var(--logo-a)';

const LAYOUT: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' };
const BASE: CSSProperties = { ...LAYOUT, cursor: 'pointer' };

/**
 * The anchor's inline style. When active, the text is underlined (decorations propagate to the children's text)
 * and the softer text colors resolve to the strong one: children color themselves with the theme vars
 * (`--color-text-2`, `--color-text-muted`), so overriding those vars here lifts them without touching classes.
 * Nothing here changes size, padding or weight.
 */
export function anchorStyles(active: boolean, interactive = true): CSSProperties {
  if (!interactive) return LAYOUT;
  if (!active) return BASE;
  return {
    ...BASE,
    color: 'var(--color-text)',
    textDecoration: 'underline',
    textUnderlineOffset: 2,
    ['--color-text-2' as string]: 'var(--color-text)',
    ['--color-text-muted' as string]: 'var(--color-text)',
  };
}
