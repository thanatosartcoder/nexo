import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { avatarUrl, type PrSummary } from '@hub/shared';
import { Avatar, initialsOf } from './Avatar';
import { ProfileAnchor } from './ProfileAnchor';
import { CommitAuthor, PrListCard, RequestedReviewer } from '../../screens/PrsScreen';

describe('initialsOf', () => {
  it('takes up to two uppercase letters from the login', () => {
    expect(initialsOf('octocat')).toBe('OC');
    expect(initialsOf('a')).toBe('A');
    expect(initialsOf('jane-doe')).toBe('JD');
  });
  it('prefers the name when known', () => {
    expect(initialsOf('octocat', 'Mona Lisa Octocat')).toBe('ML');
    expect(initialsOf('octocat', '  ')).toBe('OC');
  });
  it('strips bot decorations', () => {
    expect(initialsOf('dependabot[bot]')).toBe('DE');
    expect(initialsOf('app/renovate')).toBe('RE');
  });
  it('never returns an empty string', () => {
    expect(initialsOf('')).toBe('?');
  });
});

describe('<CommitAuthor>', () => {
  it('shows a plain git name with no avatar or anchor when there is no GitHub login', () => {
    for (const author of ['Alice', 'root', 'Jane Doe']) {
      const out = renderToString(<CommitAuthor commit={{ author }} />);
      expect(out).not.toContain('<img');
      expect(out).not.toContain('data-login');
      expect(out).toContain(author);
    }
  });
  it('shows the avatar and anchor for a real GitHub login', () => {
    const out = renderToString(<CommitAuthor commit={{ author: 'ana', authorLogin: 'ana' }} />);
    expect(out).toContain('data-login="ana"');
    expect(out).toContain(`src="${avatarUrl('ana', 32).replace(/&/g, '&amp;')}"`);
  });
});

describe('<Avatar>', () => {
  it('renders a lazy, no-referrer round img from avatarUrl at 2x', () => {
    const out = renderToString(<Avatar login="octocat" size={18} />);
    const src = avatarUrl('octocat', 36).replace(/&/g, '&amp;');
    expect(out).toContain(`src="${src}"`);
    expect(out).toContain('width="18"');
    expect(out).toContain('height="18"');
    expect(out).toContain('loading="lazy"');
    expect(out).toContain('decoding="async"');
    expect(out).toContain('referrerPolicy="no-referrer"');
    expect(out).toContain('alt="octocat"');
    expect(out).toContain('draggable="false"');
    expect(out).toContain('border-radius:50%');
    expect(out).toContain('flex-shrink:0');
  });

  it('renders the bot icon and never requests an image', () => {
    for (const out of [
      renderToString(<Avatar login="dependabot[bot]" size={16} />),
      renderToString(<Avatar login="app/renovate" size={16} />),
      renderToString(<Avatar login="someone" size={16} isBot />),
    ]) {
      expect(out).not.toContain('<img');
      expect(out).toContain('<svg');
      expect(out).toContain('lucide-bot');
    }
  });

  it('falls back to initials on the accent color after a failure', () => {
    const out = renderToString(<Avatar login="octocat" size={28} failed />);
    expect(out).not.toContain('<img');
    expect(out).toContain('>OC<');
    expect(out).toContain('var(--logo-a)');
    expect(out).toContain('aria-label="octocat"');
  });

  it('uses initials for a non-login author without requesting an image', () => {
    const out = renderToString(<Avatar login="Jane Doe" size={16} />);
    expect(out).not.toContain('<img');
    expect(out).toContain('>JD<');
  });
});

describe('<ProfileAnchor>', () => {
  it('marks the login and is focusable unless told otherwise', () => {
    expect(renderToString(<ProfileAnchor login="octocat">x</ProfileAnchor>)).toMatch(/data-login="octocat"[^>]*tabindex="0"/i);
    expect(renderToString(<ProfileAnchor login="octocat" focusable={false}>x</ProfileAnchor>)).not.toMatch(/tabindex/i);
  });
});

describe('<PrListCard>', () => {
  const pr: PrSummary = {
    number: 7,
    title: 'Add avatars',
    url: 'https://github.com/o/r/pull/7',
    state: 'OPEN',
    isDraft: false,
    author: 'octocat',
    headRefName: 'feat/a',
    baseRefName: 'main',
    headRefOid: 'abc',
    additions: 1,
    deletions: 0,
    changedFiles: 1,
    labels: [],
    reviewRequests: [],
    updatedAt: '2026-12-27T00:00:00Z',
    checks: [],
  };

  it('renders the author avatar next to the login', () => {
    const out = renderToString(<PrListCard pr={pr} selected={false} onSelect={() => {}} />);
    expect(out).toContain('data-login="octocat"');
    expect(out).toContain(`src="${avatarUrl('octocat', 32).replace(/&/g, '&amp;')}"`); // 16 px row avatar
    expect(out).toContain('@<!-- -->octocat');
  });

  it('renders the bot icon for a bot author', () => {
    const out = renderToString(<PrListCard pr={{ ...pr, author: 'app/dependabot', authorIsBot: true }} selected={false} onSelect={() => {}} />);
    expect(out).toContain('lucide-bot');
    expect(out).not.toContain('<img');
  });
});

describe('<RequestedReviewer>', () => {
  it('renders a team as plain text with the team icon: no avatar, no anchor', () => {
    for (const name of ['core', 'acme/platform']) {
      const out = renderToString(<RequestedReviewer name={name} isTeam />);
      expect(out).toContain('lucide-users');
      expect(out).not.toContain('<img');
      expect(out).not.toContain('data-login');
    }
  });
  it('renders a user with avatar and anchor', () => {
    const out = renderToString(<RequestedReviewer name="alice" />);
    expect(out).toContain('data-login="alice"');
    expect(out).toContain('<img');
  });
  it('ProfileAnchor and Avatar refuse non-login names (org/team) even without the team flag', () => {
    const out = renderToString(
      <ProfileAnchor login="acme/platform">
        <Avatar login="acme/platform" size={16} />
      </ProfileAnchor>,
    );
    expect(out).not.toContain('data-login');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('cursor:pointer');
  });
});
