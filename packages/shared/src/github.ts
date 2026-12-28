/** Smallest and largest avatar size, in px, that the avatar CDN serves. */
const AVATAR_MIN_PX = 16;
const AVATAR_MAX_PX = 460;

/** A GitHub login with any `app/` prefix (gh's bot form) and `[bot]` suffix removed. */
export function bareLogin(login: string): string {
  return login.replace(/^app\//, '').replace(/\[bot\]$/, '');
}

/** True for bot logins: `name[bot]` (REST/GraphQL) or `app/name` (`gh pr list`). */
export function isBotLogin(login: string): boolean {
  return login.endsWith('[bot]') || login.startsWith('app/');
}

/** Avatar URL for a GitHub login (no API call). Bots use the form without the `[bot]` suffix. */
export function avatarUrl(login: string, px = 40): string {
  const size = Math.min(AVATAR_MAX_PX, Math.max(AVATAR_MIN_PX, Math.round(Number.isFinite(px) ? px : 40)));
  return `https://avatars.githubusercontent.com/${encodeURIComponent(bareLogin(login))}?s=${size}`;
}
