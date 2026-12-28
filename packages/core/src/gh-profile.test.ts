import { describe, expect, it, vi } from 'vitest';
import { HubError } from '@hub/shared';
import {
  GH_AUTHORED_PRS_QUERY,
  GH_PROFILE_QUERY,
  GH_REVIEWED_PRS_QUERY,
  buildCalendar,
  calendarStart,
  mapActivityPage,
  visibleActivitySearchVars,
  GhProfileCache,
  PROFILE_ACTIVITY_TTL_MS,
  PROFILE_BASE_TTL_MS,
  VISIBLE_ACTIVITY_PAGE_TIMEOUT_MS,
  mapProfile,
  median,
  profileSearchVars,
  type ProfileResult,
} from './gh-profile';
import { PrPanelService, type GhProbe } from './pr-panel';
import type { GhProfile } from '@hub/shared';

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

  it('uses partial data when gh exits non-zero but stdout still has data.user (SAML/FORBIDDEN)', async () => {
    const body = { ...(graphqlBody() as object), errors: [{ type: 'FORBIDDEN', message: 'SAML enforcement' }] };
    const { probe } = probeWith(() => ({ ok: false, stdout: JSON.stringify(body), stderr: 'gh: Resource protected by organization SAML enforcement.' }));
    const svc = new PrPanelService('/repo', 'gh', probe, () => 0);
    const p = await svc.profile('octocat');
    expect(p.login).toBe('octocat');
  });

  it('still fails when gh exits non-zero with no usable data', async () => {
    const { probe } = probeWith(() => ({ ok: false, stdout: JSON.stringify({ data: null, errors: [{ type: 'FORBIDDEN' }] }), stderr: 'HTTP 403' }));
    const svc = new PrPanelService('/repo', 'gh', probe, () => 0);
    const err = (await svc.profile('ana').catch((e: unknown) => e)) as HubError;
    expect(err).toBeInstanceOf(HubError);
  });

  it('reports an unparsable answer as a bad profile response', async () => {
    const { probe } = probeWith(() => ({ ok: true, stdout: 'not json', stderr: '' }));
    const svc = new PrPanelService('/repo', 'gh', probe);
    const err = (await svc.profile('ana').catch((e: unknown) => e)) as HubError;
    expect(err.msg).toMatchObject({ code: 'pr.badProfileResponse', params: { login: 'ana' } });
  });
});

// 2026-12-27 is a Sunday; the calendar starts 52 weeks earlier on 2025-12-28.
const TODAY = new Date('2026-12-27T15:00:00Z');

describe('buildCalendar', () => {
  it('builds 53 Sunday-start weeks ending today', () => {
    const { weeks, total } = buildCalendar([], TODAY);
    expect(total).toBe(0);
    expect(weeks).toHaveLength(53);
    expect(weeks[0]!.days[0]!.date).toBe('2025-12-28');
    expect(new Date(`${weeks[0]!.days[0]!.date}T00:00:00Z`).getUTCDay()).toBe(0);
    expect(weeks.slice(0, 52).every((w) => w.days.length === 7)).toBe(true);
    expect(weeks[52]!.days.map((d) => d.date)).toEqual(['2026-12-27']);
    // A Wednesday: the last week holds Sunday to Wednesday.
    const wed = buildCalendar([], new Date('2026-12-30T23:59:00Z'));
    expect(wed.weeks).toHaveLength(53);
    expect(wed.weeks[52]!.days.map((d) => d.date)).toEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30']);
    expect(wed.weeks[0]!.days[0]!.date).toBe('2025-12-28');
  });

  it('buckets per UTC day and drops dates outside the window or unparsable', () => {
    const { weeks, total } = buildCalendar(
      ['2026-12-27T23:59:59Z', '2026-12-27T00:00:00Z', '2025-12-28T00:00:00Z', '2025-12-27T23:59:59Z', '2026-12-28T00:00:00Z', 'nope', '2026-06-01T10:00:00-05:00'],
      TODAY,
    );
    expect(total).toBe(4);
    const byDate = new Map(weeks.flatMap((w) => w.days).map((d) => [d.date, d.count]));
    expect(byDate.get('2026-12-27')).toBe(2);
    expect(byDate.get('2025-12-28')).toBe(1);
    expect(byDate.get('2026-06-01')).toBe(1);
    expect(byDate.has('2025-12-27')).toBe(false);
  });

  it('computes levels from the quartiles of the non-zero days', () => {
    const dates: string[] = [];
    // Days with 1, 2, 3, ... 8 contributions.
    for (let n = 1; n <= 8; n++) for (let i = 0; i < n; i++) dates.push(`2026-03-0${n}T12:00:00Z`);
    const days = new Map(buildCalendar(dates, TODAY).weeks.flatMap((w) => w.days).map((d) => [d.date, d.level]));
    expect([1, 2, 3, 4, 5, 6, 7, 8].map((n) => days.get(`2026-03-0${n}`))).toEqual([1, 1, 1, 2, 2, 3, 3, 4]);
    expect(days.get('2026-03-09')).toBe(0);
  });

  it('always gives the busiest day level 4, even with 1–3 non-zero days', () => {
    const levels = (dates: string[]) => new Map(buildCalendar(dates, TODAY).weeks.flatMap((w) => w.days).filter((d) => d.count > 0).map((d) => [d.date, d.level]));
    expect([...levels(['2026-03-01T00:00:00Z']).values()]).toEqual([4]);
    const two = levels(['2026-03-01T00:00:00Z', '2026-03-02T00:00:00Z', '2026-03-02T01:00:00Z', '2026-03-02T02:00:00Z']);
    expect([two.get('2026-03-01'), two.get('2026-03-02')]).toEqual([1, 4]);
    const three = levels(['2026-03-01T00:00:00Z', '2026-03-01T01:00:00Z', '2026-03-02T00:00:00Z', '2026-03-02T01:00:00Z', ...Array.from({ length: 5 }, () => '2026-03-03T00:00:00Z')]);
    expect([three.get('2026-03-01'), three.get('2026-03-02'), three.get('2026-03-03')]).toEqual([1, 1, 4]);
  });

  it('calendarStart and the search strings use the window start', () => {
    expect(calendarStart(TODAY).toISOString()).toBe('2025-12-28T00:00:00.000Z');
    expect(visibleActivitySearchVars('ana', TODAY)).toEqual({ authored: 'author:ana is:pr created:>=2025-12-28', reviewed: 'reviewed-by:ana is:pr updated:>=2025-12-28' });
  });
});

function authoredPage(prs: { createdAt: string; commits: [string, string | null][]; totalCount?: number }[], next?: string) {
  return {
    data: {
      search: {
        issueCount: prs.length,
        pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null },
        nodes: prs.map((p) => ({
          createdAt: p.createdAt,
          commits: { totalCount: p.totalCount ?? p.commits.length, nodes: p.commits.map(([date, who]) => ({ commit: { authoredDate: date, author: { user: who ? { login: who } : null } } })) },
        })),
      },
    },
  };
}

function reviewedPage(prs: [string, string][][], next?: string) {
  return {
    data: {
      search: {
        issueCount: prs.length,
        pageInfo: { hasNextPage: Boolean(next), endCursor: next ?? null },
        nodes: prs.map((reviews) => ({ reviews: { totalCount: reviews.length, nodes: reviews.map(([date, who]) => ({ submittedAt: date, author: { login: who } })) } })),
      },
    },
  };
}

describe('mapActivityPage', () => {
  it('keeps only the login\'s commits and reviews (case-insensitive)', () => {
    const a = mapActivityPage(
      authoredPage([{ createdAt: '2026-05-01T00:00:00Z', commits: [['2026-05-01T01:00:00Z', 'Ana'], ['2026-05-01T02:00:00Z', 'bob'], ['2026-05-01T03:00:00Z', null]] }], 'c1'),
      'ana',
    )!;
    expect(a).toMatchObject({ prDates: ['2026-05-01T00:00:00Z'], commitDates: ['2026-05-01T01:00:00Z'], reviewDates: [], hasNextPage: true, endCursor: 'c1', cut: false });
    const r = mapActivityPage(reviewedPage([[['2026-05-02T00:00:00Z', 'ANA'], ['2026-05-02T01:00:00Z', 'bob']]]), 'ana')!;
    expect(r).toMatchObject({ prDates: [], commitDates: [], reviewDates: ['2026-05-02T00:00:00Z'], hasNextPage: false, cut: false });
    expect(mapActivityPage({ data: {} }, 'ana')).toBeUndefined();
  });

  it('flags a commits connection with more items than read', () => {
    const page = mapActivityPage(authoredPage([{ createdAt: '2026-05-01T00:00:00Z', commits: [['2026-05-01T01:00:00Z', 'ana']], totalCount: 250 }]), 'ana')!;
    expect(page.cut).toBe(true);
  });
});

describe('PrPanelService.profile visible activity', () => {
  const hiddenUser = (total: number) => {
    const body = graphqlBody() as unknown as { data: { user: { contributionsCollection: { contributionCalendar: { totalContributions: number } } } } };
    body.data.user.contributionsCollection.contributionCalendar.totalContributions = total;
    return JSON.stringify(body);
  };

  function probeFor(opts: { total: number; authored?: (after?: string) => unknown; reviewed?: (after?: string) => unknown; failSearch?: boolean; viewer?: string }) {
    const calls: string[][] = [];
    const timeouts = new Map<string, number>();
    const probe: GhProbe = vi.fn(async (_bin, args, timeoutMs) => {
      calls.push(args);
      timeouts.set(args.find((a: string) => a.startsWith('after=')) ?? args[1]!, timeoutMs);
      if (args[0] === 'repo') return { ok: true, stdout: 'acme/nexo\n', stderr: '' };
      if (args[0] === 'api' && args[1] === 'user') return opts.viewer ? { ok: true, stdout: `${opts.viewer}\n`, stderr: '' } : { ok: false, stdout: '', stderr: 'no' };
      const query = args.find((a: string) => a.startsWith('query='))!.slice(6);
      const after = args.find((a: string) => a.startsWith('after='))?.slice(6);
      if (query === GH_PROFILE_QUERY) return { ok: true, stdout: hiddenUser(opts.total), stderr: '' };
      if (opts.failSearch) return { ok: false, stdout: '', stderr: 'HTTP 502' };
      if (query === GH_AUTHORED_PRS_QUERY) {
        const body = opts.authored?.(after) ?? authoredPage([]);
        if (body && typeof body === 'object' && 'PARTIAL' in body) return { ok: false, stdout: JSON.stringify((body as { PARTIAL: unknown }).PARTIAL), stderr: 'SAML enforcement' };
        return body === 'FAIL' ? { ok: false, stdout: '', stderr: 'timed out' } : { ok: true, stdout: JSON.stringify(body), stderr: '' };
      }
      if (query === GH_REVIEWED_PRS_QUERY) return { ok: true, stdout: JSON.stringify(opts.reviewed?.(after) ?? reviewedPage([])), stderr: '' };
      return { ok: false, stdout: '', stderr: 'unexpected' };
    });
    const searches = () => calls.filter((a) => a.some((x) => x === `query=${GH_AUTHORED_PRS_QUERY}` || x === `query=${GH_REVIEWED_PRS_QUERY}`));
    return { probe, calls, searches, timeouts };
  }

  it('builds visible activity from authored PRs, own commits and own reviews when the official total is 0', async () => {
    const { probe, searches } = probeFor({
      total: 0,
      authored: () =>
        authoredPage([
          { createdAt: '2026-12-20T10:00:00Z', commits: [['2026-12-20T09:00:00Z', 'octocat'], ['2026-12-20T09:30:00Z', 'someone-else'], ['2024-01-01T00:00:00Z', 'octocat']] },
        ]),
      reviewed: () => reviewedPage([[['2026-12-21T10:00:00Z', 'OctoCat'], ['2026-12-21T11:00:00Z', 'someone-else']]]),
    });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    const p = await svc.profile('octocat');
    expect(p.visibleActivity).toMatchObject({ total: 3, sources: { prs: 1, commits: 1, reviews: 1 } });
    expect(p.visibleActivity!.truncated).toBeUndefined();
    expect(p.visibleActivity!.weeks).toHaveLength(53);
    const s = searches();
    expect(s).toHaveLength(2);
    expect(s.find((a) => a.includes(`query=${GH_AUTHORED_PRS_QUERY}`))).toContain('q=author:octocat is:pr created:>=2025-12-28');
    const rev = s.find((a) => a.includes(`query=${GH_REVIEWED_PRS_QUERY}`))!;
    expect(rev).toContain('q=reviewed-by:octocat is:pr updated:>=2025-12-28');
    expect(rev).toContain('login=octocat');
    // Cached with the profile: no new searches.
    await svc.profile('octocat');
    expect(searches()).toHaveLength(2);
  });

  it('paginates with the cursor and marks truncation after 3 pages', async () => {
    const pr = { createdAt: '2026-12-20T10:00:00Z', commits: [] as [string, string | null][] };
    const { probe, searches } = probeFor({
      total: 0,
      authored: (after) => authoredPage([pr], `c${after ? Number(after.slice(1)) + 1 : 1}`),
      reviewed: (after) => reviewedPage([], after ? undefined : 'r1'),
    });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    const p = await svc.profile('octocat');
    const authored = searches().filter((a) => a.includes(`query=${GH_AUTHORED_PRS_QUERY}`));
    expect(authored).toHaveLength(3);
    expect(authored[0]!.some((a) => a.startsWith('after='))).toBe(false);
    expect(authored[1]).toContain('after=c1');
    expect(authored[2]).toContain('after=c2');
    expect(searches().filter((a) => a.includes(`query=${GH_REVIEWED_PRS_QUERY}`))).toHaveLength(2);
    expect(p.visibleActivity).toMatchObject({ total: 3, sources: { prs: 3 }, truncated: true });
  });

  it('still returns the profile when the visible-activity searches fail', async () => {
    const { probe, searches } = probeFor({ total: 0, failSearch: true });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    const p = await svc.profile('octocat');
    expect(p.login).toBe('octocat');
    expect(p.contributions?.total).toBe(0);
    expect(p.visibleActivity).toBeUndefined();
    expect(searches().length).toBeGreaterThan(0);
  });

  it('does not search when the official total is above 0, nor for bots', async () => {
    const { probe, searches } = probeFor({ total: 9 });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    expect((await svc.profile('octocat')).visibleActivity).toBeUndefined();
    await svc.profile('dependabot[bot]');
    await svc.profile('copilot', { isBot: true });
    expect(searches()).toHaveLength(0);
  });

  const MIN = 60_000;
  const recentPr = () => authoredPage([{ createdAt: '2026-12-20T10:00:00Z', commits: [] }]);

  it('keeps the previous visible activity when a background refresh fails (event and cache)', async () => {
    const opts: Parameters<typeof probeFor>[0] = { total: 0, authored: recentPr };
    const { probe, searches } = probeFor(opts);
    let t = TODAY.getTime();
    const svc = new PrPanelService('/repo', 'gh', probe, () => t);
    expect((await svc.profile('octocat')).visibleActivity?.total).toBe(1);
    expect(searches()).toHaveLength(2);
    // 11 min: stale profile, background refresh; the visible activity (< 1 h) is reused without searching.
    t += 11 * MIN;
    const refreshed: GhProfile[] = [];
    await svc.profile('octocat', { onRefresh: (p) => refreshed.push(p) });
    await vi.waitFor(() => expect(refreshed).toHaveLength(1));
    expect(refreshed[0]!.visibleActivity?.total).toBe(1);
    expect(searches()).toHaveLength(2);
    // 65 min: the profile entry is 54 min old (background refresh), the visible activity 65 min (refetched, fails).
    t += 54 * MIN;
    opts.failSearch = true;
    await svc.profile('octocat', { onRefresh: (p) => refreshed.push(p) });
    await vi.waitFor(() => expect(refreshed).toHaveLength(2));
    expect(searches().length).toBeGreaterThan(2);
    expect(refreshed[1]!.visibleActivity?.total).toBe(1);
    // The cache now holds the refreshed profile, still with the activity.
    t += MIN;
    expect((await svc.profile('octocat')).visibleActivity?.total).toBe(1);
  });

  it('skips the searches for the viewer (case-insensitive)', async () => {
    const { probe, searches } = probeFor({ total: 0, viewer: 'OctoCat', authored: recentPr });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    expect((await svc.profile('octocat')).visibleActivity).toBeUndefined();
    expect(searches()).toHaveLength(0);
  });

  it('marks truncation when a page has more but no cursor', async () => {
    const { probe, searches } = probeFor({
      total: 0,
      authored: () => {
        const page = recentPr();
        page.data.search.pageInfo = { hasNextPage: true, endCursor: null };
        return page;
      },
    });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    expect((await svc.profile('octocat')).visibleActivity).toMatchObject({ total: 1, truncated: true });
    expect(searches().filter((a) => a.includes(`query=${GH_AUTHORED_PRS_QUERY}`))).toHaveLength(1);
  });

  it('uses a partial search page (non-zero exit with data.search) and marks the result truncated', async () => {
    const { probe } = probeFor({ total: 0, authored: () => ({ PARTIAL: { ...recentPr(), errors: [{ type: 'FORBIDDEN' }] } }) });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    expect((await svc.profile('octocat')).visibleActivity).toMatchObject({ total: 1, sources: { prs: 1 }, truncated: true });
  });

  it('keeps the pages read when a later page fails, and uses the shorter timeout there', async () => {
    const { probe, timeouts } = probeFor({ total: 0, authored: (after) => (after === 'c1' ? 'FAIL' : authoredPage([{ createdAt: '2026-12-20T10:00:00Z', commits: [] }], 'c1')) });
    const svc = new PrPanelService('/repo', 'gh', probe, () => TODAY.getTime());
    expect((await svc.profile('octocat')).visibleActivity).toMatchObject({ total: 1, sources: { prs: 1 }, truncated: true });
    expect(timeouts.get('after=c1')).toBe(VISIBLE_ACTIVITY_PAGE_TIMEOUT_MS);
    expect(timeouts.get('graphql')).toBe(20_000);
  });
});
