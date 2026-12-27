/**
 * Design tokens (PLAN §1.2). Source of truth for values; tokens.css mirrors them
 * for Tailwind and a test keeps both in sync and checks contrast.
 */
export const color = {
  bgGlow: '#C9A47E',
  bgTop: '#3A2B20',
  bg: '#1C1511',
  bgDeep: '#140F0C',
  panelSolid: '#241B15',
  surface: '#2C221B',
  surfaceRaised: '#362A21',

  text: '#F4EDE4',
  text2: '#CDBFAE',
  textMuted: '#A8977F',

  gemini: '#7DB38E',
  claude: '#D9895B',
  blueprint: '#7B9BD1',
  levelLow: '#7B9BD1',
  levelMid: '#E3B25E',
  levelHigh: '#E0795A',
  warning: '#E3B25E',
  danger: '#E0795A',
  gold: '#EBC77A',
  cta: '#F4EDE4',
  ctaText: '#1C1511',

  clayTop: '#EFE4D4',
  clayLeft: '#D2C1AB',
  clayRight: '#A99580',
  ground: '#231A14',
  grid: '#33281F',
  road: '#2B2119',
  selectOutline: '#FFF6EA',
  hardhat: '#F2C94C',
} as const;

/** Translucent cream overlays used for glass panels and borders, over `bg`. */
export const alpha = {
  panel: 0.05,
  border: 0.1,
  borderStrong: 0.18,
} as const;

export type ColorToken = keyof typeof color;

export const providerColor = {
  claude: color.claude,
  gemini: color.gemini,
  opencode: color.blueprint,
  // Its own existing token (amber), so local workers never read as OpenCode ones.
  local: color.levelMid,
} as const;

export function levelColor(level: number): string {
  if (level <= 2) return color.levelLow;
  if (level === 3) return color.levelMid;
  return color.levelHigh;
}
