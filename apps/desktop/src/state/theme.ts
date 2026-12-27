import { THEMES, isThemeId, type ThemeId } from '@hub/ui';
import { readKey, writeKey } from './safeStorage';

const STORAGE_KEY = 'hub-ia:theme';

export function loadSavedTheme(): ThemeId {
  const raw = readKey(STORAGE_KEY);
  return isThemeId(raw) ? raw : 'espresso';
}

/** Applies one of the dark atmospheric gradient themes to the document root and persists it locally. */
export function applyTheme(id: ThemeId): void {
  const t = THEMES[id] ?? THEMES.espresso;
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    root.dataset.theme = t.id;
    root.style.setProperty('--color-bg-glow', t.bgGlow);
    root.style.setProperty('--bg-glow-rgb', t.bgGlowRgb);
    root.style.setProperty('--color-bg-top', t.bgTop);
    root.style.setProperty('--color-bg', t.bg);
    root.style.setProperty('--color-bg-deep', t.bgDeep);
    root.style.setProperty('--color-panel-solid', t.panelSolid);
    root.style.setProperty('--color-surface', t.surface);
    root.style.setProperty('--color-surface-raised', t.surfaceRaised);
    root.style.setProperty('--glass-rgb', t.glassRgb);
  }
  writeKey(STORAGE_KEY, t.id);
}

// Apply immediately on module load to avoid any initial flash before React mounts.
applyTheme(loadSavedTheme());
