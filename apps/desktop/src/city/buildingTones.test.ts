import { describe, expect, it } from 'vitest';
import { THEME_LIST, contrast } from '@hub/ui';
import { BUILDING_TONES, buildingTones } from './buildingTones';

describe('buildingTones', () => {
  it('every theme has building and lit tones that contrast with its ground (>= 3)', () => {
    for (const t of THEME_LIST) {
      const tone = BUILDING_TONES[t.id];
      expect(tone.building).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(tone.buildingLit).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(contrast(tone.building, t.ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(tone.buildingLit, t.ground)).toBeGreaterThanOrEqual(3);
    }
  });
  it('tones differ between themes', () => {
    const bodies = THEME_LIST.map((t) => BUILDING_TONES[t.id].building);
    expect(new Set(bodies).size).toBe(bodies.length);
  });
  it('unknown ids fall back to espresso', () => {
    expect(buildingTones('x')).toBe(BUILDING_TONES.espresso);
  });
});
