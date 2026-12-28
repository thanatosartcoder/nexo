import { readKey, writeKey } from './safeStorage';

/** How the task drawer is shown: the side panel, full screen over the content, or a pill. */
export type DrawerMode = 'normal' | 'full' | 'min';

export interface DrawerLayout {
  mode: DrawerMode;
  /** Horizontal offset of the side panel from its spot at the right edge, in px (≤ 0: dragged left). */
  x: number;
}

const KEY = 'nexo:drawer-layout';
export const DRAWER_WIDTH = 480;
/** The icon rail (72 px) plus the same 20 px margin the panel keeps on the right. */
export const DRAWER_MIN_LEFT = 92;
const RIGHT_MARGIN = 20;

export const DEFAULT_LAYOUT: DrawerLayout = { mode: 'normal', x: 0 };

/** Keeps the side panel inside the window: never past the right margin, never over the icon rail. */
export function clampDrawerX(x: number, viewportWidth: number): number {
  const min = Math.min(0, DRAWER_MIN_LEFT - (viewportWidth - RIGHT_MARGIN - DRAWER_WIDTH));
  if (!Number.isFinite(x)) return 0;
  return Math.round(Math.max(min, Math.min(0, x)));
}

/** Reads the remembered layout; anything unreadable falls back to the default. */
export function readDrawerLayout(storage?: Pick<Storage, 'getItem'>): DrawerLayout {
  try {
    const raw = JSON.parse(readKey(KEY, storage) ?? 'null') as Partial<DrawerLayout> | null;
    if (!raw) return DEFAULT_LAYOUT;
    const mode: DrawerMode = raw.mode === 'full' || raw.mode === 'min' ? raw.mode : 'normal';
    return { mode, x: typeof raw.x === 'number' && Number.isFinite(raw.x) ? Math.min(0, raw.x) : 0 };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

export function writeDrawerLayout(layout: DrawerLayout, storage?: Pick<Storage, 'setItem'>): void {
  writeKey(KEY, JSON.stringify(layout), storage);
}

/** How far left (px) the side panel must be dragged before Lumi's right corner is clear of it. */
const CLEARS_RIGHT_EDGE = 100;

/** Whether an open drawer occupies the right edge, where Lumi and the toasts make room for it. */
export function drawerAtRight(layout: DrawerLayout): boolean {
  return layout.mode === 'normal' && layout.x > -CLEARS_RIGHT_EDGE;
}

/** Opening a task always shows it: a minimized drawer comes back as the side panel. */
export function modeOnOpen(mode: DrawerMode): DrawerMode {
  return mode === 'min' ? 'normal' : mode;
}

/** Escape leaves full screen first; from the side panel it closes the drawer. */
export function escapeAction(mode: DrawerMode, editing: boolean): 'stopEditing' | 'exitFull' | 'close' {
  if (editing) return 'stopEditing';
  return mode === 'full' ? 'exitFull' : 'close';
}
