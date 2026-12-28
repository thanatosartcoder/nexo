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

// ---- Visible activity (fallback calendar when GitHub hides a user's contributions) ----

/** Pages of 100 read per search at most (300 PRs authored, 300 reviewed). */
export const VISIBLE_ACTIVITY_MAX_PAGES = 3;

/** PRs authored by the login, with their commits (the login's own are counted). `$q` is `author:X is:pr created:>=D`. */
export const GH_AUTHORED_PRS_QUERY = `query($q: String!, $after: String) {
  search(type: ISSUE, first: 100, query: $q, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { createdAt commits(first: 100) { totalCount nodes { commit { authoredDate author { user { login } } } } } } }
  }
}`;

/** PRs reviewed by the login, with the login's reviews on each. `$q` is `reviewed-by:X is:pr updated:>=D`. */
export const GH_REVIEWED_PRS_QUERY = `query($q: String!, $login: String!, $after: String) {
  search(type: ISSUE, first: 100, query: $q, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on PullRequest { reviews(author: $login, first: 50) { totalCount nodes { submittedAt author { login } } } } }
  }
}`;

const DAY_MS = 86_400_000;
type CalendarWeek = { days: { date: string; count: number; level: GhContributionLevel }[] };

/** First day (UTC midnight, a Sunday) of GitHub's 53-week calendar that ends on `today`. */
export function calendarStart(today: Date): Date {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  return new Date(t - (new Date(t).getUTCDay() + 52 * 7) * DAY_MS);
}

/** Search strings for the visible-activity fallback. `login` must already match GH_LOGIN_RE. */
export function visibleActivitySearchVars(login: string, today: Date): { authored: string; reviewed: string } {
  const since = calendarStart(today).toISOString().slice(0, 10);
  return { authored: `author:${login} is:pr created:>=${since}`, reviewed: `reviewed-by:${login} is:pr updated:>=${since}` };
}

/** Level 1–4 thresholds from the quartiles of the non-zero day counts (as GitHub does); 0 stays 0. */
function levelFor(sortedNonZero: number[]): (count: number) => GhContributionLevel {
  const q = (p: number) => sortedNonZero[Math.min(sortedNonZero.length - 1, Math.floor(p * sortedNonZero.length))]!;
  if (sortedNonZero.length === 0) return () => 0;
  const [q1, q2, q3] = [q(0.25), q(0.5), q(0.75)];
  const max = sortedNonZero[sortedNonZero.length - 1]!;
  // The busiest day is always level 4, even with only 1–3 non-zero days (where the quartiles collapse onto it).
  return (c) => (c <= 0 ? 0 : c >= max ? 4 : c <= q1 ? 1 : c <= q2 ? 2 : c <= q3 ? 3 : 4);
}

/**
 * Pure: buckets ISO timestamps per UTC day into GitHub's calendar shape, 53 Sunday-start weeks ending `today` (the
 * last week is partial). Dates outside the window or unparsable are dropped; `total` counts only the kept ones.
 */
export function buildCalendar(dates: string[], today: Date): { total: number; weeks: CalendarWeek[] } {
  const start = calendarStart(today).getTime();
  const end = start + (52 * 7 + new Date(today).getUTCDay() + 1) * DAY_MS; // exclusive: the day after today
  const perDay = new Map<number, number>();
  let total = 0;
  for (const d of dates) {
    const ms = Date.parse(d);
    if (!Number.isFinite(ms) || ms < start || ms >= end) continue;
    const day = Math.floor((ms - start) / DAY_MS);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
    total++;
  }
  const level = levelFor([...perDay.values()].sort((a, b) => a - b));
  const days = Math.round((end - start) / DAY_MS);
  const weeks: CalendarWeek[] = [];
  for (let i = 0; i < days; i++) {
    if (i % 7 === 0) weeks.push({ days: [] });
    const c = perDay.get(i) ?? 0;
    weeks[weeks.length - 1]!.days.push({ date: new Date(start + i * DAY_MS).toISOString().slice(0, 10), count: c, level: level(c) });
  }
  return { total, weeks };
}

/** One page of a visible-activity search: the dates found, whether more pages exist and whether anything was cut. */
export interface ActivityPage {
  prDates: string[];
  commitDates: string[];
  reviewDates: string[];
  hasNextPage: boolean;
  endCursor?: string;
  /** A connection inside a node (commits, reviews) had more items than were read. */
  cut: boolean;
}

const nodesOf = (v: unknown): unknown[] => (Array.isArray(obj(v)?.nodes) ? (obj(v)!.nodes as unknown[]) : []);

/**
 * Pure: reads one page of GH_AUTHORED_PRS_QUERY or GH_REVIEWED_PRS_QUERY. Only commits whose author user is `login`
 * (case-insensitive) and only reviews by `login` count. Returns undefined for an answer without `data.search`.
 */
export function mapActivityPage(json: unknown, login: string): ActivityPage | undefined {
  const search = obj(obj(obj(json)?.data)?.search);
  if (!search) return undefined;
  const me = login.toLowerCase();
  const page: ActivityPage = { prDates: [], commitDates: [], reviewDates: [], hasNextPage: false, cut: false };
  for (const n of nodesOf(search)) {
    const pr = obj(n);
    if (!pr) continue;
    const created = str(pr.createdAt);
    if (created && 'commits' in pr) page.prDates.push(created);
    if (pr.commits !== undefined) {
      const commits = obj(pr.commits);
      const items = nodesOf(commits);
      if (count(commits?.totalCount) > items.length) page.cut = true;
      for (const c of items) {
        const commit = obj(obj(c)?.commit);
        const who = str(obj(obj(commit?.author)?.user)?.login);
        const when = str(commit?.authoredDate);
        if (who && when && who.toLowerCase() === me) page.commitDates.push(when);
      }
    }
    if (pr.reviews !== undefined) {
      const reviews = obj(pr.reviews);
      const items = nodesOf(reviews);
      if (count(reviews?.totalCount) > items.length) page.cut = true;
      for (const r of items) {
        const review = obj(r);
        const who = str(obj(review?.author)?.login);
        const when = str(review?.submittedAt);
        if (when && (!who || who.toLowerCase() === me)) page.reviewDates.push(when);
      }
    }
  }
  const info = obj(search.pageInfo);
  page.hasNextPage = info?.hasNextPage === true;
  const cursor = str(info?.endCursor);
  if (cursor) page.endCursor = cursor;
  return page;
}

/** Pure: the GhProfile.visibleActivity from the collected pages (window filtering happens in buildCalendar). */
export function buildVisibleActivity(pages: ActivityPage[], truncated: boolean, today: Date): NonNullable<GhProfile['visibleActivity']> {
  const all = (pick: (p: ActivityPage) => string[]) => pages.flatMap(pick);
  const prs = buildCalendar(all((p) => p.prDates), today).total;
  const commits = buildCalendar(all((p) => p.commitDates), today).total;
  const reviews = buildCalendar(all((p) => p.reviewDates), today).total;
  const { total, weeks } = buildCalendar([...all((p) => p.prDates), ...all((p) => p.commitDates), ...all((p) => p.reviewDates)], today);
  return { total, weeks, sources: { prs, commits, reviews }, ...(truncated || pages.some((p) => p.cut) ? { truncated: true as const } : {}) };
}

/** A visible-activity result is reused this long (it is costly), across the 10-minute activity refreshes. */
export const VISIBLE_ACTIVITY_TTL_MS = 60 * 60_000;
/** Per-call timeout for pages 2–3 of a visible-activity search (the first page uses the profile timeout). */
export const VISIBLE_ACTIVITY_PAGE_TIMEOUT_MS = 12_000;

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
