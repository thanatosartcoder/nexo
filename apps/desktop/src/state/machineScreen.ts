import type { MachineInfo } from '@hub/shared';
import { pct } from './machineVisual';

/**
 * Pure data and layout for the fake desktop painted on the 3D machine's screen. The menu bar is generic:
 * the app name and translated menu labels, never an OS or brand mark.
 */

export const SCREEN_W = 1024;
export const SCREEN_H = 640;
/** App name shown first in the fake menu bar (a product name, not translated). */
export const SCREEN_APP = 'Nexo';

export interface ScreenMenu {
  file: string;
  edit: string;
  view: string;
  window: string;
}

export interface ScreenContent {
  menu: string[];
  clock: string;
  title: string;
  chip: string;
  ramPct: number;
  ramLabel: string;
  /** Up to two installed model ids for the window rows. */
  rows: string[];
  /** Grey bars drawn when there are no model ids yet. */
  placeholderRows: number;
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const two = (n: number) => String(n).padStart(2, '0');

export function screenContent(x: { machine: MachineInfo; menu?: ScreenMenu; now: Date; modelIds?: string[] }): ScreenContent {
  const m = x.machine;
  const chip = m.chip === 'unknown' ? '' : m.chip;
  const name = [m.vendor, m.model].filter(Boolean).join(' · ');
  const used = round1(Math.max(0, m.totalRamGb - m.freeRamGb));
  const rows = (x.modelIds ?? []).slice(0, 2);
  return {
    menu: [SCREEN_APP, ...(x.menu ? [x.menu.file, x.menu.edit, x.menu.view, x.menu.window] : [])],
    clock: `${two(x.now.getHours())}:${two(x.now.getMinutes())}`,
    title: name || chip,
    chip,
    ramPct: pct(used, m.totalRamGb),
    ramLabel: `${used} / ${m.totalRamGb} GB`,
    rows,
    placeholderRows: rows.length ? 0 : 2,
  };
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function screenLayout(w: number, h: number): { menuBar: Rect; window: Rect; dock: Rect & { icons: { x: number; y: number; size: number }[] } } {
  const menuH = Math.round(h * 0.06);
  const size = Math.round(h * 0.075);
  const gap = Math.round(size * 0.35);
  const count = 5;
  const dockW = count * size + (count + 1) * gap;
  const dockH = size + gap * 2;
  const dock = { x: Math.round((w - dockW) / 2), y: h - dockH - Math.round(h * 0.03), w: dockW, h: dockH };
  const icons = Array.from({ length: count }, (_, i) => ({ x: dock.x + gap + i * (size + gap), y: dock.y + gap, size }));
  const top = menuH + Math.round(h * 0.07);
  const bottom = dock.y - Math.round(h * 0.06);
  const winW = Math.round(w * 0.6);
  return { menuBar: { x: 0, y: 0, w, h: menuH }, window: { x: Math.round((w - winW) / 2), y: top, w: winW, h: bottom - top }, dock: { ...dock, icons } };
}
