import { avatarUrl, bareLogin, type GhContributionLevel, type GhProfile } from '@hub/shared';

/** GitHub's login rule (plus the `[bot]` suffix). Anything else never reaches gh or a search string. */
export const GH_LOGIN_RE = /^[A-Za-z0-9-]+(\[bot\])?$/;

/** How many merged PRs the activity sample reads. */
export const PROFILE_SAMPLE_SIZE = 30;

/**
 * One query per login: the user with its contribution calendar, three PR counts in the current repo and a sample of
 * the login's last merged PRs there. Every search string is a variable, so nothing is concatenated into the query.
 */
export const GH_PROFILE_QUERY = `query($login: String!, $qOpened: String!, $qMerged: String!, $qReviewed: String!, $qMergedSample: String!) {
  user(login: $login) {
    login name bio company location avatarUrl url
    followers { totalCount }
    repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
  opened: search(type: ISSUE, first: 1, query: $qOpened) { issueCount }
  merged: search(type: ISSUE, first: 1, query: $qMerged) { issueCount }
  reviewed: search(type: ISSUE, first: 1, query: $qReviewed) { issueCount }
  mergedSample: search(type: ISSUE, first: ${PROFILE_SAMPLE_SIZE}, query: $qMergedSample) {
    nodes { ... on PullRequest { createdAt mergedAt commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } }
  }
}`;

/** The GraphQL variables (search strings) for `login` in `owner/repo`. `login` must already match GH_LOGIN_RE. */
export function profileSearchVars(nameWithOwner: string, login: string): Record<'qOpened' | 'qMerged' | 'qReviewed' | 'qMergedSample', string> {
  const repo = `repo:${nameWithOwner}`;
  return {
    qOpened: `${repo} is:pr author:${login}`,
    qMerged: `${repo} is:pr is:merged author:${login}`,
    qReviewed: `${repo} is:pr reviewed-by:${login}`,
    qMergedSample: `${repo} is:pr is:merged author:${login} sort:updated-desc`,
  };
}

const LEVELS: Record<string, GhContributionLevel> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

/** Median of a list of numbers (mean of the two middle values for even counts); undefined when empty. */
export function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Minimal profile for a bot or app: no gh call, no contributions, no activity. */
export function botProfile(login: string): GhProfile {
  return {
    login,
    isBot: true,
    avatarUrl: avatarUrl(login),
    followers: 0,
    publicRepos: 0,
    url: `https://github.com/apps/${encodeURIComponent(bareLogin(login))}`,
  };
}

export type MappedProfile = { ok: true; profile: GhProfile } | { ok: false; reason: 'not-found' | 'bad-response' };

const obj = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
const count = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

/** Accepts only GitHub's avatar CDN, so the desktop CSP (img-src) always allows the URL. */
function cdnAvatar(raw: unknown, login: string): string {
  const s = str(raw);
  return s && s.startsWith('https://avatars.githubusercontent.com/') ? s : avatarUrl(login);
}

function mapContributions(raw: unknown): GhProfile['contributions'] {
  const cal = obj(obj(raw)?.contributionCalendar);
  if (!cal || !Array.isArray(cal.weeks)) return undefined;
  const weeks = cal.weeks.map((w) => {
    const days = Array.isArray(obj(w)?.contributionDays) ? (obj(w)!.contributionDays as unknown[]) : [];
    return {
      days: days.flatMap((d) => {
        const day = obj(d);
        const date = str(day?.date);
        if (!day || !date) return [];
        return [{ date, count: count(day.contributionCount), level: LEVELS[String(day.contributionLevel)] ?? 0 }];
      }),
    };
  });
  return { total: count(cal.totalContributions), weeks };
}

function mapActivity(data: Record<string, unknown>): GhProfile['activity'] {
  const issueCount = (key: string) => count(obj(data[key])?.issueCount);
  const nodes = Array.isArray(obj(data.mergedSample)?.nodes) ? (obj(data.mergedSample)!.nodes as unknown[]) : [];
  const hours: number[] = [];
  let withRollup = 0;
  let green = 0;
  let sample = 0;
  for (const n of nodes) {
    const pr = obj(n);
    if (!pr) continue;
    sample++;
    const created = Date.parse(String(pr.createdAt ?? ''));
    const merged = Date.parse(String(pr.mergedAt ?? ''));
    if (Number.isFinite(created) && Number.isFinite(merged) && merged >= created) hours.push((merged - created) / 3_600_000);
    const lastCommit = obj(obj((obj(pr.commits)?.nodes as unknown[] | undefined)?.[0])?.commit);
    const state = str(obj(lastCommit?.statusCheckRollup)?.state);
    if (state) {
      withRollup++;
      if (state === 'SUCCESS') green++;
    }
  }
  const med = median(hours);
  return {
    opened: issueCount('opened'),
    merged: issueCount('merged'),
    reviewed: issueCount('reviewed'),
    ...(med !== undefined ? { medianMergeHours: Math.round(med * 10) / 10 } : {}),
    ...(withRollup > 0 ? { ciGreenRate: Math.round((green / withRollup) * 100) } : {}),
    sample,
  };
}

/** Pure mapping of the `gh api graphql` answer (the whole `{data, errors?}` body) to a GhProfile. */
export function mapProfile(json: unknown): MappedProfile {
  const data = obj(obj(json)?.data);
  if (!data) return { ok: false, reason: 'bad-response' };
  if (data.user === null) return { ok: false, reason: 'not-found' };
  const user = obj(data.user);
  const login = str(user?.login);
  if (!user || !login) return { ok: false, reason: 'bad-response' };
  const name = str(user.name);
  const bio = str(user.bio);
  const company = str(user.company);
  const location = str(user.location);
  const url = str(user.url);
  const contributions = mapContributions(user.contributionsCollection);
  return {
    ok: true,
    profile: {
      login,
      ...(name ? { name } : {}),
      ...(bio ? { bio } : {}),
      ...(company ? { company } : {}),
      ...(location ? { location } : {}),
      avatarUrl: cdnAvatar(user.avatarUrl, login),
      followers: count(obj(user.followers)?.totalCount),
      publicRepos: count(obj(user.repositories)?.totalCount),
      isBot: false,
      url: url && /^https:\/\/github\.com\//.test(url) ? url : `https://github.com/${encodeURIComponent(login)}`,
      ...(contributions ? { contributions } : {}),
      activity: mapActivity(data),
    },
  };
}

/** Base data and contributions stay valid this long; a not-found answer too. */
export const PROFILE_BASE_TTL_MS = 60 * 60_000;
/** Repo activity is refreshed after this long (the cached profile is still served meanwhile). */
export const PROFILE_ACTIVITY_TTL_MS = 10 * 60_000;
const PROFILE_CACHE_MAX = 200;

export type ProfileResult = { profile: GhProfile } | { notFound: true };

/**
 * Per-service, in-memory profile cache. Since one query brings everything, an entry is fresh for 10 min (activity);
 * from 10 min to 1 h it is served at once and refreshed in the background (stale-while-revalidate, `onRefresh`
 * gets the new value); after 1 h it is fetched again before answering. Not-found answers live 1 h; other failures
 * (a rejected fetch) are never cached. Requests for the same login share one in-flight promise.
 */
export class GhProfileCache {
  private readonly entries = new Map<string, { value: ProfileResult; fetchedAt: number }>();
  private readonly inflight = new Map<string, Promise<ProfileResult>>();

  constructor(private readonly now: () => number = Date.now) {}

  async get(login: string, fetch: () => Promise<ProfileResult>, onRefresh?: (value: ProfileResult) => void): Promise<ProfileResult> {
    const key = login.toLowerCase();
    const entry = this.entries.get(key);
    if (entry) {
      const age = this.now() - entry.fetchedAt;
      if ('notFound' in entry.value) {
        if (age < PROFILE_BASE_TTL_MS) return entry.value;
      } else if (age < PROFILE_ACTIVITY_TTL_MS) {
        return entry.value;
      } else if (age < PROFILE_BASE_TTL_MS) {
        this.fetchShared(key, fetch).then(
          (v) => onRefresh?.(v),
          () => undefined, // A failed background refresh keeps the stale entry.
        );
        return entry.value;
      }
    }
    return this.fetchShared(key, fetch);
  }

  private fetchShared(key: string, fetch: () => Promise<ProfileResult>): Promise<ProfileResult> {
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = fetch()
      .then((value) => {
        this.entries.delete(key);
        this.entries.set(key, { value, fetchedAt: this.now() });
        if (this.entries.size > PROFILE_CACHE_MAX) this.entries.delete(this.entries.keys().next().value!);
        return value;
      })
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }
}
