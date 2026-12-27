/** Step 2 tells the features as stories: each one stays this long, then the next one starts (mockup timing). */
export const STORY_MS = 4200;

/** The story after (`dir` 1) or before (`dir` -1) story `i`, wrapping around `n` stories. */
export function nextStory(i: number, dir: 1 | -1, n = 6): number {
  return (((i + dir) % n) + n) % n;
}

/**
 * Whether the stories advance on their own (WCAG 2.2.2): not while hovered or focused, not with reduced motion, not
 * after the person navigated by hand, and only through one full cycle (it stops on the last story).
 */
export function storyAuto(s: { i: number; n?: number; paused: boolean; reduced: boolean; manual: boolean }): boolean {
  return !s.paused && !s.reduced && !s.manual && s.i < (s.n ?? 6) - 1;
}
