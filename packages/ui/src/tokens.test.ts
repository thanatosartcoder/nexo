import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { color } from './tokens';
import { THEME_LIST } from './themes';
import { contrast, over } from './contrast';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function kebab(name: string): string {
  return name.replace(/([a-z])([A-Z0-9])/g, '$1-$2').toLowerCase();
}

describe('tokens.css mirrors tokens.ts', () => {
  const cssKeys = ['bgGlow', 'bgTop', 'bg', 'bgDeep', 'panelSolid', 'surface', 'surfaceRaised', 'text', 'text2',
    'textMuted', 'gemini', 'claude', 'blueprint', 'levelLow', 'levelMid', 'levelHigh', 'warning', 'danger',
    'gold', 'cta', 'ctaText'] as const;

  it.each(cssKeys)('%s', (key) => {
    expect(css.toUpperCase()).toContain(`--COLOR-${kebab(key).toUpperCase()}: ${color[key].toUpperCase()};`);
  });
});

describe('contrast (WCAG AA)', () => {
  // Every surface text sits on, including glass flattened over the base background.
  const backgrounds = {
    bg: color.bg,
    bgDeep: color.bgDeep,
    surface: color.surface,
    surfaceRaised: color.surfaceRaised,
    glass: over('#FFECD6', 0.08, color.bg),
    bgTop: color.bgTop,
  };
  const body = { text: color.text, text2: color.text2, textMuted: color.textMuted };
  const accents = {
    gemini: color.gemini,
    claude: color.claude,
    blueprint: color.blueprint,
    warning: color.warning,
    danger: color.danger,
    gold: color.gold,
  };

  for (const [bgName, bg] of Object.entries(backgrounds)) {
    for (const [fgName, fg] of Object.entries(body)) {
      it(`${fgName} on ${bgName} ≥ 4.5`, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));
    }
    for (const [fgName, fg] of Object.entries(accents)) {
      it(`${fgName} on ${bgName} ≥ 4.5`, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));
    }
  }

  it('CTA text on cream pill ≥ 4.5', () => expect(contrast(color.ctaText, color.cta)).toBeGreaterThanOrEqual(4.5));
  it('dark text on provider badges ≥ 4.5', () => {
    expect(contrast(color.ctaText, color.gemini)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color.ctaText, color.claude)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color.ctaText, color.gold)).toBeGreaterThanOrEqual(4.5);
  });

  describe('all gradient themes keep WCAG AA contrast', () => {
    for (const theme of THEME_LIST) {
      for (const [bgName, bg] of Object.entries({
        bg: theme.bg,
        bgDeep: theme.bgDeep,
        bgTop: theme.bgTop,
        surface: theme.surface,
        surfaceRaised: theme.surfaceRaised,
        glass: over(theme.glassHex, 0.08, theme.bg),
      })) {
        it(`${theme.id}: text & text2 & textMuted on ${bgName} ≥ 4.5`, () => {
          expect(contrast(color.text, bg)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(color.text2, bg)).toBeGreaterThanOrEqual(4.5);
          expect(contrast(color.textMuted, bg)).toBeGreaterThanOrEqual(4.5);
        });
      }
    }
  });
});
