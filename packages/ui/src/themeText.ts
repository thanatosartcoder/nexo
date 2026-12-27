import type { ThemeId } from './themes';

/**
 * Per-theme body text colours. Test-only data (deliberately not exported from index.ts, so it never
 * enters an app bundle). tokens.css carries the runtime values; tokens.test.ts keeps both in sync.
 */
export const THEME_TEXT: Record<ThemeId, { text: string; text2: string; textMuted: string }> = {
  espresso: { text: '#F4EDE4', text2: '#CDBFAE', textMuted: '#A8977F' },
  ocean: { text: '#E8EFF6', text2: '#B9C7D6', textMuted: '#8A9DB2' },
  forest: { text: '#E8F1EB', text2: '#BCCDC2', textMuted: '#8DA597' },
  amethyst: { text: '#F0EAF6', text2: '#CABDD8', textMuted: '#A08FB4' },
  sunset: { text: '#F6EBE8', text2: '#D6C0BA', textMuted: '#B0928A' },
  obsidian: { text: '#EDEEF0', text2: '#C2C6CC', textMuted: '#969BA3' },
};
