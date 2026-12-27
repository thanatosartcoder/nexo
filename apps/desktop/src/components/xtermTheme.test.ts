import { describe, expect, it } from 'vitest';
import { THEME_LIST, contrast } from '@hub/ui';
import { xtermTheme } from './xtermTheme';

describe('xtermTheme', () => {
  for (const t of THEME_LIST) {
    it(`${t.id}: readable foreground and ANSI colours`, () => {
      const x = xtermTheme(t.id);
      expect(x.background).toBe(t.bgDeep);
      expect(contrast(x.foreground, x.background)).toBeGreaterThanOrEqual(4.5);
      expect(contrast(x.brightBlack, x.background)).toBeGreaterThanOrEqual(4.5);
      for (const k of ['red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const) {
        expect(contrast(x[k], x.background), k).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
  it('selection uses the comma rgba form xterm parses', () => {
    expect(xtermTheme('ocean').selectionBackground).toBe('rgba(210, 232, 255, 0.24)');
  });
  it('falls back to espresso for unknown ids', () => {
    expect(xtermTheme('nope').background).toBe('#140F0C');
  });
});
