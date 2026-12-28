import type { ReactNode } from 'react';

export interface ProfileAnchorProps {
  login: string;
  isBot?: boolean;
  /** Set false inside another interactive element (e.g. the list row button) to avoid nested tab stops. */
  focusable?: boolean;
  children: ReactNode;
}

/**
 * Wraps an avatar plus `@login`. Phase 23 Task 3 attaches the profile hover card here
 * (hover / focus / Esc); for now it only lays the children out inline.
 */
export function ProfileAnchor({ login, isBot, focusable = true, children }: ProfileAnchorProps) {
  return (
    <span
      data-login={login}
      data-bot={isBot ? '' : undefined}
      tabIndex={focusable ? 0 : undefined}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}
    >
      {children}
    </span>
  );
}
