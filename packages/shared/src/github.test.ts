import { describe, expect, it } from 'vitest';
import { avatarUrl, bareLogin, isBotLogin } from './github';

describe('avatarUrl', () => {
  it('builds the CDN URL with a default size of 40', () => {
    expect(avatarUrl('octocat')).toBe('https://avatars.githubusercontent.com/octocat?s=40');
    expect(avatarUrl('octocat', 96)).toBe('https://avatars.githubusercontent.com/octocat?s=96');
  });

  it('clamps the size to 16–460', () => {
    expect(avatarUrl('a', 2)).toBe('https://avatars.githubusercontent.com/a?s=16');
    expect(avatarUrl('a', 9000)).toBe('https://avatars.githubusercontent.com/a?s=460');
    expect(avatarUrl('a', Number.NaN)).toBe('https://avatars.githubusercontent.com/a?s=40');
  });

  it('drops the bot suffix and the app/ prefix', () => {
    expect(avatarUrl('dependabot[bot]')).toBe('https://avatars.githubusercontent.com/dependabot?s=40');
    expect(avatarUrl('app/renovate')).toBe('https://avatars.githubusercontent.com/renovate?s=40');
  });

  it('encodes the login', () => {
    expect(avatarUrl('a/../b?x=1')).toBe('https://avatars.githubusercontent.com/a%2F..%2Fb%3Fx%3D1?s=40');
  });
});

describe('bot logins', () => {
  it('recognizes both bot forms', () => {
    expect(isBotLogin('github-actions[bot]')).toBe(true);
    expect(isBotLogin('app/dependabot')).toBe(true);
    expect(isBotLogin('octocat')).toBe(false);
    expect(bareLogin('github-actions[bot]')).toBe('github-actions');
  });
});
