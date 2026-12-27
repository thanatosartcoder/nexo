import { THEMES, THEME_TEXT, color, isThemeId, type ThemeId } from '@hub/ui';

/** xterm theme derived from the active app theme. ANSI hues are fixed (data colours) but readable on every theme. */
export function xtermTheme(themeId: ThemeId | string) {
  const p = THEMES[isThemeId(themeId) ? themeId : 'espresso'];
  const x = THEME_TEXT[p.id];
  return {
    background: p.bgDeep,
    foreground: x.text,
    cursor: x.text,
    cursorAccent: p.bgDeep,
    selectionBackground: `rgba(${p.glassRgb.split(' ').join(', ')}, 0.24)`,
    black: p.bgDeep,
    red: color.danger,
    green: color.gemini,
    yellow: color.warning,
    blue: color.blueprint,
    magenta: color.claude,
    cyan: '#8FC3B6',
    white: x.text2,
    brightBlack: x.textMuted,
    brightWhite: '#FFFFFF',
  };
}
