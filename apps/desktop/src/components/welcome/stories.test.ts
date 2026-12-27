import { describe, expect, it } from 'vitest';
import { STORY_MS, nextStory, storyAuto } from './stories';

describe('nextStory', () => {
  it('advances by one', () => expect(nextStory(0, 1)).toBe(1));
  it('goes back by one', () => expect(nextStory(3, -1)).toBe(2));
  it('wraps forward from the last story to the first', () => expect(nextStory(5, 1)).toBe(0));
  it('wraps back from the first story to the last', () => expect(nextStory(0, -1)).toBe(5));
  it('honours a custom count', () => {
    expect(nextStory(2, 1, 3)).toBe(0);
    expect(nextStory(0, -1, 3)).toBe(2);
  });
  it('keeps the story time of the mockup', () => expect(STORY_MS).toBe(4200));
});

describe('storyAuto', () => {
  const base = { i: 0, paused: false, reduced: false, manual: false };
  it('advances on its own by default', () => expect(storyAuto(base)).toBe(true));
  it('stops while hovered or focused', () => expect(storyAuto({ ...base, paused: true })).toBe(false));
  it('never advances with reduced motion', () => expect(storyAuto({ ...base, reduced: true })).toBe(false));
  it('stops after any manual navigation', () => expect(storyAuto({ ...base, manual: true })).toBe(false));
  it('stops on the last story: one full cycle only', () => {
    expect(storyAuto({ ...base, i: 4 })).toBe(true);
    expect(storyAuto({ ...base, i: 5 })).toBe(false);
  });
});
