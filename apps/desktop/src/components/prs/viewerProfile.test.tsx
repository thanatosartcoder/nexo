import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { GhProfile } from '@hub/shared';
import { setLocale } from '../../i18n/locale';
import { useHub } from '../../state/store';
import { ViewerProfile, ViewerProfileView, shouldLoadViewer } from './ViewerProfile';

const profile: GhProfile = {
  login: 'octocat',
  name: 'Mona Octocat',
  avatarUrl: 'https://avatars.githubusercontent.com/octocat',
  followers: 10,
  publicRepos: 2,
  isBot: false,
  url: 'https://github.com/octocat',
  contributions: { total: 1, weeks: [] },
};

describe('<ViewerProfile>', () => {
  beforeEach(async () => {
    setLocale('es', { persist: false });
    useHub.setState({ prViewerLogin: undefined, ghProfiles: {} });
  });

  it('renders the avatar, the name and the yearly contributions inside a profile anchor', () => {
    const out = renderToString(<ViewerProfileView login="octocat" entry={{ loading: false, profile: { ...profile, contributions: { total: 412, weeks: [] } } }} />);
    expect(out).toContain('data-login="octocat"');
    expect(out).toContain('alt="octocat"');
    expect(out).toContain('width="24"');
    expect(out).toContain('Mona Octocat');
    expect(out).toContain('412 contribuciones en el último año');
  });

  it('uses the singular and the login when there is no name', () => {
    const out = renderToString(<ViewerProfileView login="octocat" entry={{ loading: false, profile: { ...profile, name: undefined } }} />);
    expect(out).toContain('>octocat<');
    expect(out).toContain('1 contribución en el último año');
  });

  it('shows only the avatar and login while loading, after an error or without an entry', () => {
    for (const entry of [{ loading: true }, { loading: false, error: 'boom' }, undefined]) {
      const out = renderToString(<ViewerProfileView login="octocat" entry={entry} />);
      expect(out).toContain('>octocat<');
      expect(out).not.toContain('contribu');
      expect(out).not.toContain('boom');
    }
  });

  // Zustand's server snapshot is the initial state, so renderToString only covers the store's empty viewer.
  it('renders nothing when the viewer login is unknown', () => {
    expect(renderToString(<ViewerProfile />)).toBe('');
  });

});

describe('viewer profile loading', () => {
  it('loads only when the login is known and there is no entry', () => {
    expect(shouldLoadViewer(undefined, false)).toBe(false);
    expect(shouldLoadViewer('octocat', false)).toBe(true);
    expect(shouldLoadViewer('octocat', true)).toBe(false);
  });

  it('sends gh.profile once for the viewer login', () => {
    const send = vi.fn();
    useHub.setState({ send, prViewerLogin: 'octocat', ghProfiles: {} });
    for (let i = 0; i < 3; i++) {
      const s = useHub.getState();
      if (shouldLoadViewer(s.prViewerLogin, s.ghProfiles[s.prViewerLogin!] !== undefined)) s.loadGhProfile(s.prViewerLogin!);
    }
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ c: 'gh.profile', login: 'octocat' }));
  });
});
