/** Step 2 tells the features as stories: each one stays this long, then the next one starts (mockup timing). */
export const STORY_MS = 4200;

/** The story after (`dir` 1) or before (`dir` -1) story `i`, wrapping around `n` stories. */
export function nextStory(i: number, dir: 1 | -1, n = 6): number {
  return (((i + dir) % n) + n) % n;
}
