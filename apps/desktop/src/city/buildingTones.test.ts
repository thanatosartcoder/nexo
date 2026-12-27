import { describe, expect, it } from 'vitest';
import { THEME_LIST, contrast } from '@hub/ui';
import { BUILDING_TONES, buildingTones } from './buildingTones';

describe('buildingTones', () => {
  it('every theme has all tones as hex', () => {
    for (const t of THEME_LIST) {
      const tone = BUILDING_TONES[t.id];
      for (const k of ['building', 'buildingLit', 'left', 'right', 'trim', 'neutral', 'road', 'roadDim', 'glow', 'ink'] as const) {
        expect(tone[k], `${t.id}.${k}`).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });
  it('buildings and lit tones contrast with the ground (>= 3); roads stay visible (>= 1.5)', () => {
    for (const t of THEME_LIST) {
      const tone = BUILDING_TONES[t.id];
      expect(contrast(tone.building, t.ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(tone.buildingLit, t.ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(tone.road, t.ground), `${t.id} road`).toBeGreaterThanOrEqual(1.5);
    }
  });
  it('tones differ between themes', () => {
    for (const k of ['building', 'road', 'trim'] as const) {
      const v = THEME_LIST.map((t) => BUILDING_TONES[t.id][k]);
      expect(new Set(v).size, k).toBe(v.length);
    }
  });
  it('unknown ids fall back to espresso', () => {
    expect(buildingTones('x')).toBe(BUILDING_TONES.espresso);
  });
});
