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
