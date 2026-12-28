import { describe, expect, it, vi } from 'vitest';
import { HubError } from '@hub/shared';
import {
  GH_PROFILE_QUERY,
  GhProfileCache,
  PROFILE_ACTIVITY_TTL_MS,
  PROFILE_BASE_TTL_MS,
  mapProfile,
  median,
  profileSearchVars,
  type ProfileResult,
} from './gh-profile';
import { PrPanelService, type GhProbe } from './pr-panel';

const HOUR = 3_600_000;

function sampleNode(hours: number, state?: string) {
  const created = Date.parse('2026-12-01T00:00:00Z');
  return {
    createdAt: new Date(created).toISOString(),
    mergedAt: new Date(created + hours * HOUR).toISOString(),
    commits: { nodes: state ? [{ commit: { statusCheckRollup: { state } } }] : [{ commit: { statusCheckRollup: null } }] },
  };
}

function graphqlBody(overrides: { user?: unknown; nodes?: unknown[] } = {}) {
  return {
    data: {
      user:
        overrides.user !== undefined
          ? overrides.user
          : {
              login: 'octocat',
              name: 'The Octocat',
              bio: '',
              company: '@github',
              location: null,
              avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
              url: 'https://github.com/octocat',
              followers: { totalCount: 12 },
              repositories: { totalCount: 8 },
              contributionsCollection: {
                contributionCalendar: {
                  totalContributions: 9,
                  weeks: [
                    {
                      contributionDays: [
                        { date: '2026-01-01', contributionCount: 0, contributionLevel: 'NONE' },
                        { date: '2026-01-02', contributionCount: 1, contributionLevel: 'FIRST_QUARTILE' },
                        { date: '2026-01-03', contributionCount: 2, contributionLevel: 'SECOND_QUARTILE' },
                      ],
                    },
                    {
                      contributionDays: [
                        { date: '2026-01-04', contributionCount: 2, contributionLevel: 'THIRD_QUARTILE' },
                        { date: '2026-01-05', contributionCount: 4, contributionLevel: 'FOURTH_QUARTILE' },
                        { date: '2026-01-06', contributionCount: 0, contributionLevel: 'WHATEVER' },
                      ],
                    },
                  ],
                },
              },
            },
      opened: { issueCount: 7 },
      merged: { issueCount: 5 },
      reviewed: { issueCount: 3 },
      mergedSample: { nodes: overrides.nodes ?? [sampleNode(1, 'SUCCESS'), sampleNode(3, 'FAILURE'), sampleNode(2)] },
    },
  };
}

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
});

describe('mapProfile', () => {
  it('maps the user, contribution levels and activity', () => {
    const res = mapProfile(graphqlBody());
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const p = res.profile;
    expect(p).toMatchObject({
      login: 'octocat',
      name: 'The Octocat',
      company: '@github',
      avatarUrl: 'https://avatars.githubusercontent.com/u/583231?v=4',
      followers: 12,
      publicRepos: 8,
      isBot: false,
      url: 'https://github.com/octocat',
    });
    expect(p.bio).toBeUndefined();
    expect(p.location).toBeUndefined();
    expect(p.contributions?.total).toBe(9);
    expect(p.contributions?.weeks.flatMap((w) => w.days.map((d) => d.level))).toEqual([0, 1, 2, 3, 4, 0]);
    expect(p.contributions?.weeks[1]!.days[1]).toEqual({ date: '2026-01-05', count: 4, level: 4 });
    // Median of 1, 3, 2 h = 2 h; CI green counts only the 2 PRs with a rollup: 1 of 2 = 50 %.
    expect(p.activity).toEqual({ opened: 7, merged: 5, reviewed: 3, medianMergeHours: 2, ciGreenRate: 50, sample: 3 });
  });

  it('uses the mean of the middle values for an even sample', () => {
    const res = mapProfile(graphqlBody({ nodes: [sampleNode(1, 'SUCCESS'), sampleNode(2, 'SUCCESS'), sampleNode(4, 'SUCCESS'), sampleNode(10, 'SUCCESS')] }));
    expect(res.ok && res.profile.activity).toMatchObject({ medianMergeHours: 3, ciGreenRate: 100, sample: 4 });
  });

  it('omits the median and CI rate when the sample has no data for them', () => {
    const res = mapProfile(graphqlBody({ nodes: [] }));
    expect(res.ok && res.profile.activity).toEqual({ opened: 7, merged: 5, reviewed: 3, sample: 0 });
    const noRollup = mapProfile(graphqlBody({ nodes: [sampleNode(5)] }));
    expect(noRollup.ok && noRollup.profile.activity).toEqual({ opened: 7, merged: 5, reviewed: 3, medianMergeHours: 5, sample: 1 });
  });

  it('replaces off-CDN avatars and off-site URLs', () => {
    const body = graphqlBody();
    Object.assign(body.data.user as object, { avatarUrl: 'https://evil.example/a.png', url: 'javascript:alert(1)' });
    const res = mapProfile(body);
    expect(res.ok && res.profile.avatarUrl).toBe('https://avatars.githubusercontent.com/octocat?s=40');
    expect(res.ok && res.profile.url).toBe('https://github.com/octocat');
  });

  it('reports a null user as not found and garbage as a bad response', () => {
    expect(mapProfile(graphqlBody({ user: null }))).toEqual({ ok: false, reason: 'not-found' });
    expect(mapProfile({})).toEqual({ ok: false, reason: 'bad-response' });
    expect(mapProfile(graphqlBody({ user: { name: 'no login' } }))).toEqual({ ok: false, reason: 'bad-response' });
  });
});

describe('profileSearchVars', () => {
  it('scopes every search to the repo and keeps the query text free of them', () => {
    expect(profileSearchVars('acme/nexo', 'ana')).toEqual({
      qOpened: 'repo:acme/nexo is:pr author:ana',
      qMerged: 'repo:acme/nexo is:pr is:merged author:ana',
      qReviewed: 'repo:acme/nexo is:pr reviewed-by:ana',
      qMergedSample: 'repo:acme/nexo is:pr is:merged author:ana sort:updated-desc',
    });
    expect(GH_PROFILE_QUERY).not.toContain('repo:');
  });
});

describe('GhProfileCache', () => {
  const profile = (login: string, n: number): ProfileResult => ({
    profile: { login, avatarUrl: '', followers: n, publicRepos: 0, isBot: false, url: '' },
  });

  it('serves fresh entries, revalidates in the background after 10 min and refetches after 1 h', async () => {
    let t = 0;
    const cache = new GhProfileCache(() => t);
    let n = 0;
    const fetch = vi.fn(async () => profile('ana', ++n));
    const onRefresh = vi.fn();

    expect(await cache.get('ana', fetch, onRefresh)).toEqual(profile('ana', 1));
    t = PROFILE_ACTIVITY_TTL_MS - 1;
    expect(await cache.get('ANA', fetch, onRefresh)).toEqual(profile('ana', 1));
    expect(fetch).toHaveBeenCalledTimes(1);

    // Stale activity: the cached value comes back at once and the refresh lands through onRefresh.
    t = PROFILE_ACTIVITY_TTL_MS;
    expect(await cache.get('ana', fetch, onRefresh)).toEqual(profile('ana', 1));
    await vi.waitFor(() => expect(onRefresh).toHaveBeenCalledWith(profile('ana', 2)));
    expect(fetch).toHaveBeenCalledTimes(2);

    // Past 1 h since the last fetch: the caller waits for a new one.
    t += PROFILE_BASE_TTL_MS;
    expect(await cache.get('ana', fetch, onRefresh)).toEqual(profile('ana', 3));
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('shares one in-flight promise between simultaneous requests', async () => {
    const cache = new GhProfileCache(() => 0);
    let resolve!: (v: ProfileResult) => void;
    const fetch = vi.fn(() => new Promise<ProfileResult>((r) => (resolve = r)));
    const a = cache.get('ana', fetch);
    const b = cache.get('ana', fetch);
    resolve(profile('ana', 1));
    expect(await a).toBe(await b);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps not-found for 1 h and never caches failures', async () => {
    let t = 0;
    const cache = new GhProfileCache(() => t);
    const notFound = vi.fn(async (): Promise<ProfileResult> => ({ notFound: true }));
    await cache.get('ghost', notFound);
    t = PROFILE_BASE_TTL_MS - 1;
    expect(await cache.get('ghost', notFound)).toEqual({ notFound: true });
    expect(notFound).toHaveBeenCalledTimes(1);
    t = PROFILE_BASE_TTL_MS;
    await cache.get('ghost', notFound);
    expect(notFound).toHaveBeenCalledTimes(2);

    const failing = vi.fn(async (): Promise<ProfileResult> => {
      throw new Error('boom');
    });
    await expect(cache.get('ana', failing)).rejects.toThrow('boom');
    await expect(cache.get('ana', failing)).rejects.toThrow('boom');
    expect(failing).toHaveBeenCalledTimes(2);
  });
});

describe('PrPanelService.profile', () => {
  function probeWith(graphql: () => { ok: boolean; stdout: string; stderr: string }) {
    const calls: string[][] = [];
    const probe: GhProbe = vi.fn(async (_bin, args) => {
      calls.push(args);
      if (args[0] === 'repo' && args[1] === 'view') return { ok: true, stdout: 'acme/nexo\n', stderr: '' };
      if (args[0] === 'api' && args[1] === 'graphql') return graphql();
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    return { probe, calls, graphqlCalls: () => calls.filter((a) => a[0] === 'api' && a[1] === 'graphql') };
  }

  it('runs one GraphQL query with the search strings as variables and caches the profile', async () => {
    const { probe, calls, graphqlCalls } = probeWith(() => ({ ok: true, stdout: JSON.stringify(graphqlBody()), stderr: '' }));
    const svc = new PrPanelService('/repo', 'gh', probe, () => 0);
    const p = await svc.profile('octocat');
    expect(p.login).toBe('octocat');
    expect(p.activity?.opened).toBe(7);
    await svc.profile('octocat');
    expect(graphqlCalls()).toHaveLength(1);
    expect(calls.filter((a) => a[0] === 'repo')).toHaveLength(1);
    const args = graphqlCalls()[0]!;
    expect(args).toContain('login=octocat');
    expect(args).toContain('qOpened=repo:acme/nexo is:pr author:octocat');
    expect(args).toContain('qMergedSample=repo:acme/nexo is:pr is:merged author:octocat sort:updated-desc');
    expect(args.find((a) => a.startsWith('query='))).toBe(`query=${GH_PROFILE_QUERY}`);
  });

  it('answers bots without calling gh', async () => {
    const { probe } = probeWith(() => ({ ok: true, stdout: '{}', stderr: '' }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    expect(await svc.profile('dependabot[bot]')).toEqual({
      login: 'dependabot[bot]',
      isBot: true,
      avatarUrl: 'https://avatars.githubusercontent.com/dependabot?s=40',
      followers: 0,
      publicRepos: 0,
      url: 'https://github.com/apps/dependabot',
    });
    expect((await svc.profile('app/renovate')).url).toBe('https://github.com/apps/renovate');
    expect((await svc.profile('copilot', { isBot: true })).isBot).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it('rejects invalid logins without calling gh', async () => {
    const { probe } = probeWith(() => ({ ok: true, stdout: '{}', stderr: '' }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    for (const bad of ['ana is:open', 'a"b', '', 'x\ny', 'ana repo:evil/x']) {
      const err = await svc.profile(bad).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(HubError);
      expect((err as HubError).msg.code).toBe('pr.invalidLogin');
    }
    expect(probe).not.toHaveBeenCalled();
  });

  it('caches a missing user (gh exits non-zero with user: null) for 1 h', async () => {
    const { probe, graphqlCalls } = probeWith(() => ({
      ok: false,
      stdout: JSON.stringify({ data: { user: null }, errors: [{ type: 'NOT_FOUND' }] }),
      stderr: "gh: Could not resolve to a User with the login of 'ghost'.",
    }));
    let t = 0;
    const svc = new PrPanelService('/repo', 'gh', probe, () => t);
    for (let i = 0; i < 2; i++) {
      const err = (await svc.profile('ghost').catch((e: unknown) => e)) as HubError;
      expect(err.msg).toMatchObject({ code: 'pr.profileNotFound', params: { login: 'ghost' } });
    }
    expect(graphqlCalls()).toHaveLength(1);
    t = PROFILE_BASE_TTL_MS;
    await svc.profile('ghost').catch(() => undefined);
    expect(graphqlCalls()).toHaveLength(2);
  });

  it('does not cache a gh failure', async () => {
    const { probe, graphqlCalls } = probeWith(() => ({ ok: false, stdout: '', stderr: 'HTTP 502: Bad Gateway' }));
    const svc = new PrPanelService('/repo', 'gh', probe, () => 0);
    const err = (await svc.profile('ana').catch((e: unknown) => e)) as HubError;
    expect(err.msg.code).toBe('error.raw');
    await svc.profile('ana').catch(() => undefined);
    expect(graphqlCalls()).toHaveLength(2);
  });

  it('reports an unparsable answer as a bad profile response', async () => {
    const { probe } = probeWith(() => ({ ok: true, stdout: 'not json', stderr: '' }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    const err = (await svc.profile('ana').catch((e: unknown) => e)) as HubError;
    expect(err.msg).toMatchObject({ code: 'pr.badProfileResponse', params: { login: 'ana' } });
  });
});
