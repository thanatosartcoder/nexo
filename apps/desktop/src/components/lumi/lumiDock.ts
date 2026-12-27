export type LumiCorner = 'br' | 'bl' | 'tr' | 'tl';
export interface LumiDock {
  corner: LumiCorner;
  min: boolean;
}

export const LUMI_DOCK_KEY = 'nexo.lumi.dock';
const CORNERS = new Set<string>(['br', 'bl', 'tr', 'tl']);
const DEFAULT: LumiDock = { corner: 'br', min: false };
const browser = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

/** Stored as "br" or "br:min". */
export function readLumiDock(storage?: Pick<Storage, 'getItem'>): LumiDock {
  try {
    // Inside the try: reading `localStorage` itself can throw when storage is blocked.
    const [corner = '', min] = ((storage ?? browser())?.getItem(LUMI_DOCK_KEY) ?? '').split(':');
    return CORNERS.has(corner) ? { corner: corner as LumiCorner, min: min === 'min' } : { ...DEFAULT };
  } catch {
    return { ...DEFAULT };
  }
}

export function writeLumiDock(d: LumiDock, storage?: Pick<Storage, 'setItem'>): void {
  try {
    (storage ?? browser())?.setItem(LUMI_DOCK_KEY, d.min ? `${d.corner}:min` : d.corner);
  } catch {
    /* private mode: not remembered */
  }
}

/** Corner of the window quadrant the point falls in; the exact centre goes to bottom-right. */
export function nearestCorner(x: number, y: number, w: number, h: number): LumiCorner {
  const right = x >= w / 2;
  const bottom = y >= h / 2;
  return `${bottom ? 'b' : 't'}${right ? 'r' : 'l'}` as LumiCorner;
}

/** Under 4 px of travel is a click, not a drag. */
export const isDrag = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= 4;

export const DOCK_MARGIN = 20;
const DOCK_DRAWER = 480;
const DOCK_GAP = 12;
/** Room one bubble takes above Lumi, and the gap between them. */
export const BUBBLE_H = 56;
export const BUBBLE_GAP = 8;

/** Where Lumi's box sits: one edge, one side, and her size. The side clears the task drawer when it is open on the right. */
export function dockBox(dock: LumiDock, drawerOpen: boolean): { px: number; edge: 'top' | 'bottom'; side: 'left' | 'right'; edgeOffset: number; sideOffset: number } {
  const side = dock.corner[1] === 'r' ? 'right' : 'left';
  return {
    px: dock.min ? 28 : 64,
    edge: dock.corner[0] === 'b' ? 'bottom' : 'top',
    side,
    edgeOffset: DOCK_MARGIN,
    sideOffset: side === 'right' && drawerOpen ? DOCK_MARGIN + DOCK_DRAWER + DOCK_GAP : DOCK_MARGIN,
  };
}

/** Bottom offset for the toast stack, or undefined to leave it at its default spot. */
export function toastLift(o: { mascot: boolean; dock: LumiDock; drawerOpen: boolean; cityVisible: boolean; bubble: boolean }): number | undefined {
  // Lumi (or her bubble) only shares the toasts' corner when she is bottom-right and the drawer has not moved her.
  if (!o.mascot || o.dock.corner !== 'br' || o.drawerOpen) return undefined;
  const px = o.dock.min ? 28 : 64;
  if (o.bubble) return DOCK_MARGIN + px + BUBBLE_GAP + BUBBLE_H + BUBBLE_GAP;
  return o.cityVisible ? undefined : DOCK_MARGIN + px + 16;
}
