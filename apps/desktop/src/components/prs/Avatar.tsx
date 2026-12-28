import { memo, useContext, useState, type CSSProperties } from 'react';
import { Bot } from 'lucide-react';
import { avatarUrl, bareLogin, isBotLogin } from '@hub/shared';
import { AVATAR_ACTIVE_RING, AnchorActiveContext } from './anchorStyles';

/** Logins whose avatar failed to load this session, so other avatars skip the request. */
const failedLogins = new Set<string>();

/** Up to two uppercase initials from the name (if any) or the login, without the `app/` / `[bot]` decorations. */
export function initialsOf(login: string, name?: string): string {
  const source = name?.trim() || bareLogin(login.trim());
  const words = source.split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return '?';
  const letters = words.length > 1 ? words[0]!.charAt(0) + words[1]!.charAt(0) : words[0]!.slice(0, 2);
  return letters.toUpperCase();
}

/**
 * Defensive guard: never request an avatar or open a profile for something not shaped like a GitHub login (a team
 * `org/slug`, a git name). `app/<name>` is gh's form for GitHub Apps and is allowed.
 */
export function isLoginLike(value: string): boolean {
  return /^(app\/)?[A-Za-z0-9-]+(\[bot\])?$/.test(value);
}

export interface AvatarProps {
  login: string;
  size: number;
  isBot?: boolean;
  name?: string;
  /** Force the initials fallback (used for non-login authors and in tests). */
  failed?: boolean;
}

export const Avatar = memo(function Avatar({ login, size, isBot, name, failed }: AvatarProps) {
  const active = useContext(AnchorActiveContext);
  const key = login.toLowerCase();
  const [brokenFor, setBrokenFor] = useState<string | null>(null);
  const broken = brokenFor === key || failedLogins.has(key);
  const circle: CSSProperties = {
    width: size,
    height: size,
    borderRadius: '50%',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    boxShadow: active ? AVATAR_ACTIVE_RING : undefined,
  };

  if (isBot || isBotLogin(login)) {
    return (
      <span
        role="img"
        aria-label={login}
        style={{ ...circle, background: 'var(--color-surface-raised)', color: 'var(--color-text-2)', border: '1px solid var(--color-line)' }}
      >
        <Bot size={Math.max(10, Math.round(size * 0.62))} aria-hidden />
      </span>
    );
  }

  if (failed || broken || !isLoginLike(login)) {
    return (
      <span
        role="img"
        aria-label={login}
        style={{
          ...circle,
          background: 'var(--logo-a)',
          color: 'var(--color-cta-text)',
          fontSize: Math.max(8, Math.round(size * 0.42)),
          fontWeight: 600,
          lineHeight: 1,
          userSelect: 'none',
        }}
      >
        {/* SVG text: the anchor's hover underline does not propagate into replaced content */}
        <svg width={size} height={size} aria-hidden style={{ display: 'block' }}>
          <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fill="currentColor">
            {initialsOf(login, name)}
          </text>
        </svg>
      </span>
    );
  }

  return (
    <img
      src={avatarUrl(login, size * 2)}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      alt={login}
      draggable={false}
      style={{ ...circle, display: 'block', objectFit: 'cover', background: 'var(--color-surface-raised)' }}
      onError={() => {
        failedLogins.add(key);
        setBrokenFor(key);
      }}
    />
  );
});
