/** Pure rules for the knot's part in the welcome: when the opening plays, and where the travel spark sits. */

/** Width of the step bar (6 segments of 22 px and 5 gaps of 6 px, see `.nx-wl-seg` and `.nx-wl-prog`). */
export const PROG_GAP = 6;
export const SPARK_PX = 14;

/** The opening plays only the first time step 1 is shown in each welcome, and never with reduced motion. */
export function introPlan(x: { reduced: boolean; seenIntro: boolean }): 'play' | 'skip' {
  return x.reduced || x.seenIntro ? 'skip' : 'play';
}

/** Centre (px from the bar's left edge) of the segment of `step` (0-based) in a bar `width` px wide with `total` segments. */
export function sparkX(step: number, total: number, width: number): number {
  if (total <= 0) return 0;
  const pitch = (width + PROG_GAP) / total;
  const i = Math.min(total - 1, Math.max(0, step));
  return i * pitch + (pitch - PROG_GAP) / 2;
}
