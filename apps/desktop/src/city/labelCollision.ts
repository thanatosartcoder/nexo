export interface LabelItem {
  id: string;
  /** Screen-space centre and size in px. */
  x: number;
  y: number;
  w: number;
  h: number;
  priority: number;
  /** Selected or hovered: always shown, even over others. */
  always?: boolean;
}

/** Greedy placement: `always` labels first, then by priority; a label overlapping one already placed is hidden. */
export function visibleLabels(items: LabelItem[]): Set<string> {
  const order = [...items].sort((a, b) => Number(!!b.always) - Number(!!a.always) || b.priority - a.priority || (a.id < b.id ? -1 : 1));
  const placed: LabelItem[] = [];
  const shown = new Set<string>();
  for (const it of order) {
    const hit = !it.always && placed.some((p) => Math.abs(p.x - it.x) < (p.w + it.w) / 2 && Math.abs(p.y - it.y) < (p.h + it.h) / 2);
    if (hit) continue;
    placed.push(it);
    shown.add(it.id);
  }
  return shown;
}

/** Approximate pill size from the label text length (mono 10.5px caps with letter spacing + padding). */
export function labelSize(chars: number, extras = 0): { w: number; h: number } {
  return { w: chars * 7.5 + 28 + extras, h: 24 };
}
