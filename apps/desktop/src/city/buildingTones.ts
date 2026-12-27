import { THEMES, hexToRgb, type ThemeId } from '@hub/ui';
import { useHub } from '../state/store';

/** City-only per-theme building tones (kept out of the eager THEMES). Body is light, lit is the window glow. */
const BASE: Record<ThemeId, { building: string; buildingLit: string }> = {
  espresso: { building: '#EFE4D4', buildingLit: '#F7D9A8' },
  ocean: { building: '#D6E6F5', buildingLit: '#CFE6FF' },
  forest: { building: '#DCEBDD', buildingLit: '#D9F5DF' },
  amethyst: { building: '#E6DBF3', buildingLit: '#EBD9FF' },
  sunset: { building: '#F5DAD3', buildingLit: '#FFD9CC' },
  obsidian: { building: '#E3E5E8', buildingLit: '#EEF1F5' },
};

function hex(c: number[]): string {
  return '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
}
function mix(a: string, b: string, t: number): string {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  return hex(x.map((v, i) => v * (1 - t) + y[i]! * t));
}

function derive(id: ThemeId) {
  const { building, buildingLit } = BASE[id];
  const p = THEMES[id];
  return {
    building,
    buildingLit,
    /** Shaded faces / roof units, darker steps of the body tone. */
    left: mix(building, '#000000', 0.12),
    right: mix(building, '#000000', 0.3),
    /** Props, poles and rims: a mid tone of the same hue. */
    trim: mix(building, '#000000', 0.45),
    /** Neutral "no data" tone for heat layers. */
    neutral: mix(building, '#000000', 0.2),
    /** Streets: ground lifted toward the building tone so they stay visible (contrast >= 1.5). */
    road: mix(p.ground, building, 0.22),
    /** Non-impacted streets while Impact X-Ray is on (40% toward the ground). */
    roadDim: mix(mix(p.ground, building, 0.22), p.ground, 0.4),
    /** Warm-light accent for lamps, visor glow and beacons (lit tone, a touch lighter). */
    glow: mix(buildingLit, '#FFFFFF', 0.35),
    /** Dark tone for visors and screens. */
    ink: mix(p.bgDeep, '#000000', 0.3),
  };
}

export type BuildingTones = ReturnType<typeof derive>;

export const BUILDING_TONES = Object.fromEntries((Object.keys(BASE) as ThemeId[]).map((id) => [id, derive(id)])) as Record<ThemeId, BuildingTones>;

export function buildingTones(id: string): BuildingTones {
  return BUILDING_TONES[id as ThemeId] ?? BUILDING_TONES.espresso;
}

/** Tones of the active theme (stable selector on the theme id). */
export function useBuildingTones(): BuildingTones {
  return buildingTones(useHub((s) => s.theme));
}
