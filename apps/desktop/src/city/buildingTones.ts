import type { ThemeId } from '@hub/ui';

/** City-only per-theme building tones (kept out of the eager THEMES). Body is light, lit is the window glow. */
export const BUILDING_TONES: Record<ThemeId, { building: string; buildingLit: string }> = {
  espresso: { building: '#EFE4D4', buildingLit: '#F7D9A8' },
  ocean: { building: '#D6E6F5', buildingLit: '#CFE6FF' },
  forest: { building: '#DCEBDD', buildingLit: '#D9F5DF' },
  amethyst: { building: '#E6DBF3', buildingLit: '#EBD9FF' },
  sunset: { building: '#F5DAD3', buildingLit: '#FFD9CC' },
  obsidian: { building: '#E3E5E8', buildingLit: '#EEF1F5' },
};

export function buildingTones(id: string) {
  return BUILDING_TONES[id as ThemeId] ?? BUILDING_TONES.espresso;
}
