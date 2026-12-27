export type ThemeId = 'espresso' | 'ocean' | 'forest' | 'amethyst' | 'sunset' | 'obsidian';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  subtitle: string;
  bgGlow: string;
  /** Space-separated RGB for radial glow alpha blending. */
  bgGlowRgb: string;
  bgTop: string;
  bg: string;
  bgDeep: string;
  panelSolid: string;
  surface: string;
  surfaceRaised: string;
  /** Space-separated RGB for translucent glass panels and borders. */
  glassRgb: string;
  /** Hex of glassRgb for contrast verification. */
  glassHex: string;
  /** 3D city floor / grid / road colors matching the atmosphere. */
  ground: string;
  grid: string;
  gridSection: string;
  road: string;
  /** Idle building body tone (light, harmonises with the glow); also tints the 3D city sun and sky. */
  building: string;
  /** Lit-window / highlight tone for buildings. */
  buildingLit: string;
}

export const THEMES: Record<ThemeId, ThemePalette> = {
  espresso: {
    id: 'espresso',
    name: 'Espresso',
    subtitle: 'Arena cálida y café',
    bgGlow: '#C9A47E',
    bgGlowRgb: '201 164 126',
    bgTop: '#3A2B20',
    bg: '#1C1511',
    bgDeep: '#140F0C',
    panelSolid: '#241B15',
    surface: '#2C221B',
    surfaceRaised: '#362A21',
    glassRgb: '255 236 214',
    glassHex: '#FFECD6',
    ground: '#231A14',
    grid: '#33281F',
    gridSection: '#3D3027',
    road: '#2B2119',
    building: '#EFE4D4',
    buildingLit: '#F7D9A8',
  },
  ocean: {
    id: 'ocean',
    name: 'Abismo',
    subtitle: 'Azul medianoche y bruma',
    bgGlow: '#6E9EC9',
    bgGlowRgb: '110 158 201',
    bgTop: '#1D2F42',
    bg: '#101822',
    bgDeep: '#0A1017',
    panelSolid: '#15202D',
    surface: '#1A2838',
    surfaceRaised: '#223246',
    glassRgb: '210 232 255',
    glassHex: '#D2E8FF',
    ground: '#131D29',
    grid: '#1F2E40',
    gridSection: '#2A3E56',
    road: '#192534',
    building: '#D6E6F5',
    buildingLit: '#CFE6FF',
  },
  forest: {
    id: 'forest',
    name: 'Bosque',
    subtitle: 'Esmeralda nocturna',
    bgGlow: '#6FA88A',
    bgGlowRgb: '111 168 138',
    bgTop: '#1E352A',
    bg: '#101B16',
    bgDeep: '#0A120E',
    panelSolid: '#15231C',
    surface: '#1B2C24',
    surfaceRaised: '#203329',
    glassRgb: '214 247 229',
    glassHex: '#D6F7E5',
    ground: '#14211B',
    grid: '#20342A',
    gridSection: '#2B4538',
    road: '#1A2A22',
    building: '#DCEBDD',
    buildingLit: '#D9F5DF',
  },
  amethyst: {
    id: 'amethyst',
    name: 'Amatista',
    subtitle: 'Ciruela profunda y lavanda',
    bgGlow: '#A984C9',
    bgGlowRgb: '169 132 201',
    bgTop: '#30223E',
    bg: '#17111F',
    bgDeep: '#100B16',
    panelSolid: '#1F1729',
    surface: '#261D33',
    surfaceRaised: '#30253F',
    glassRgb: '236 220 255',
    glassHex: '#ECDCFF',
    ground: '#1D1527',
    grid: '#2C213A',
    gridSection: '#3A2B4C',
    road: '#241B30',
    building: '#E6DBF3',
    buildingLit: '#EBD9FF',
  },
  sunset: {
    id: 'sunset',
    name: 'Ocaso',
    subtitle: 'Terracota y rubí oscuro',
    bgGlow: '#CC7E6E',
    bgGlowRgb: '204 126 110',
    bgTop: '#3E2320',
    bg: '#1E1211',
    bgDeep: '#150C0B',
    panelSolid: '#271716',
    surface: '#301D1B',
    surfaceRaised: '#3B2422',
    glassRgb: '255 224 218',
    glassHex: '#FFE0DA',
    ground: '#241514',
    grid: '#36211F',
    gridSection: '#472C29',
    road: '#2C1B19',
    building: '#F5DAD3',
    buildingLit: '#FFD9CC',
  },
  obsidian: {
    id: 'obsidian',
    name: 'Obsidiana',
    subtitle: 'Grafito neutro y plata',
    bgGlow: '#9AA1AB',
    bgGlowRgb: '154 161 171',
    bgTop: '#2C2F35',
    bg: '#141619',
    bgDeep: '#0D0F12',
    panelSolid: '#1B1D21',
    surface: '#22252A',
    surfaceRaised: '#2B2F36',
    glassRgb: '235 240 247',
    glassHex: '#EBF0F7',
    ground: '#191B1F',
    grid: '#272B31',
    gridSection: '#353A42',
    road: '#202328',
    building: '#E3E5E8',
    buildingLit: '#EEF1F5',
  },
};

export const THEME_LIST: ThemePalette[] = Object.values(THEMES);

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && value in THEMES;
}

export function themeGradientCss(t: ThemePalette): string {
  return `radial-gradient(120% 70% at 50% -10%, rgb(${t.bgGlowRgb} / 0.45), transparent 60%), linear-gradient(180deg, ${t.bgTop} 0%, ${t.bg} 45%, ${t.bgDeep} 100%)`;
}
