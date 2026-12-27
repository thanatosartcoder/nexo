import { describe, expect, it } from 'vitest';
import { STORY_MS, nextStory } from './stories';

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
