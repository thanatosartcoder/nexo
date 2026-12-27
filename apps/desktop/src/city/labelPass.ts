import { visibleLabels, labelSize, type LabelItem } from './labelCollision';
import type { LabelEntry } from './labelRegistry';

/** Projects an anchor to screen px; null/undefined means behind the camera. Injected so the pass is testable. */
export type Project = (e: LabelEntry) => { x: number; y: number; z: number };

const items: LabelItem[] = [];
const pool: LabelItem[] = [];

/**
 * One collision pass: reads each entry's ref at call time and sets its opacity.
 * Off-screen or behind-camera labels are hidden and excluded from placement.
 */
export function runLabelPass(registry: Map<string, LabelEntry>, project: Project, width: number, height: number): void {
  items.length = 0;
  let n = 0;
  for (const [id, e] of registry) {
    const p = project(e);
    const { w, h } = labelSize(e.chars);
    const onScreen = p.z <= 1 && p.x + w / 2 >= 0 && p.x - w / 2 <= width && p.y + h / 2 >= 0 && p.y - h / 2 <= height;
    if (!onScreen) continue;
    const it = pool[n] ?? (pool[n] = { id, x: 0, y: 0, w: 0, h: 0, priority: 0 });
    n++;
    it.id = id;
    it.x = p.x;
    it.y = p.y;
    it.w = w;
    it.h = h;
    it.priority = e.priority;
    it.always = e.always;
    items.push(it);
  }
  const shown = visibleLabels(items);
  for (const [id, e] of registry) {
    const el = e.el.current;
    if (!el) continue;
    const op = shown.has(id) ? '1' : '0';
    if (el.style.opacity !== op) el.style.opacity = op;
  }
}
