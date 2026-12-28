import { useEffect } from 'react';
import { useT } from '../../i18n';
import { useHub } from '../../state/store';
import { Avatar } from './Avatar';
import { ProfileAnchor } from './ProfileAnchor';
import type { ProfileEntry } from './ProfileCard';

/** Request the viewer's profile only when the login is known and there is no entry yet (first mount, or after a repo switch cleared the cache). */
export function shouldLoadViewer(login: string | undefined, hasEntry: boolean): login is string {
  return !!login && !hasEntry;
}

/**
 * Pure render of the viewer's own profile next to the PRs title (Phase 23 §4.3): 24 px avatar, name (or login) and
 * «N contributions in the last year». While loading or after an error it shows only the avatar and login, with no error UI.
 * Hovering or focusing opens the full card through ProfileAnchor, which recognises the viewer by `prViewerLogin`.
 */
export function ViewerProfileView({ login, entry }: { login: string; entry?: ProfileEntry }) {
  const t = useT();
  const profile = entry?.profile;
  const name = profile?.name?.trim() || login;
  const total = profile?.contributions?.total;
  return (
    <ProfileAnchor login={login}>
      <Avatar login={login} size={24} name={profile?.name} />
      <span className="min-w-0" style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2, maxWidth: 160 }}>
        <span className="truncate text-[12px] font-medium text-text-2">{name}</span>
        {total !== undefined && (
          <span className="truncate text-[10.5px] text-text-muted">{t('prs.profile.viewerContributions', { n: total })}</span>
        )}
      </span>
    </ProfileAnchor>
  );
}

/** Store-connected wrapper: renders nothing until `prViewerLogin` is known (gh not logged in → nothing). */
export function ViewerProfile() {
  const login = useHub((s) => s.prViewerLogin);
  const entry = useHub((s) => (s.prViewerLogin ? s.ghProfiles[s.prViewerLogin] : undefined));
  const loadGhProfile = useHub((s) => s.loadGhProfile);
  const hasEntry = entry !== undefined;

  useEffect(() => {
    if (shouldLoadViewer(login, hasEntry)) loadGhProfile(login);
  }, [login, hasEntry, loadGhProfile]);

  if (!login) return null;
  return <ViewerProfileView login={login} entry={entry} />;
}
