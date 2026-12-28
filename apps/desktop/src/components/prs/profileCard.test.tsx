import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import type { GhProfile } from '@hub/shared';
import { setLocale } from '../../i18n/locale';
import { useHub } from '../../state/store';
import { cardPlacement } from './cardPlacement';
import { GRAPH_CELL, GRAPH_GAP, graphCells, graphSize } from './graphCells';
import { createHoverIntent, CLOSE_DELAY_MS, OPEN_DELAY_MS } from './hoverIntent';
import { formatDuration, formatPercent } from './profileFormat';
import { ProfileCard, isNotFound } from './ProfileCard';
import { AVATAR_ACTIVE_RING, AnchorActiveContext, anchorStyles } from './anchorStyles';
import { Avatar } from './Avatar';

const STEP = GRAPH_CELL + GRAPH_GAP;
const vp = { width: 1000, height: 800 };
const card = { width: 320, height: 300 };

describe('cardPlacement', () => {
  it('opens below the anchor when it fits', () => {
    expect(cardPlacement({ top: 100, bottom: 120, left: 200, right: 260 }, vp, card)).toEqual({ left: 200, top: 128, dir: 'down', width: 320, maxHeight: 664 });
  });
  it('flips above when there is no room below and more room above', () => {
    const p = cardPlacement({ top: 700, bottom: 720, left: 200, right: 260 }, vp, card);
    expect(p.dir).toBe('up');
    expect(p.top).toBe(700 - 8 - 300);
    expect(p.maxHeight).toBe(684);
  });
  it('stays below when below still has more room, clamping the height', () => {
    const p = cardPlacement({ top: 250, bottom: 270, left: 0, right: 10 }, { width: 1000, height: 600 }, { width: 320, height: 500 });
    expect(p).toMatchObject({ dir: 'down', top: 278, maxHeight: 314 });
  });
  it('clamps horizontally inside the viewport', () => {
    expect(cardPlacement({ top: 100, bottom: 120, left: 900, right: 960 }, vp, card).left).toBe(1000 - 8 - 320);
    expect(cardPlacement({ top: 100, bottom: 120, left: -40, right: 10 }, vp, card).left).toBe(8);
  });
  it('shrinks the width on a narrow window', () => {
    expect(cardPlacement({ top: 10, bottom: 30, left: 50, right: 60 }, { width: 300, height: 800 }, card)).toMatchObject({ left: 8, width: 284 });
  });
});

const day = (date: string, count = 0, level = 0) => ({ date, count, level: level as 0 });
const fullWeek = (sunday: string) => Array.from({ length: 7 }, (_, i) => day(new Date(Date.parse(`${sunday}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10)));

describe('graphCells', () => {
  it('places a partial first week by weekday (Sunday on row 0)', () => {
    // 2026-01-01 is a Thursday.
    const cells = graphCells([{ days: [day('2026-01-01'), day('2026-01-02'), day('2026-01-03')] }]);
    expect(cells.map((c) => c.y / STEP)).toEqual([4, 5, 6]);
    expect(cells.every((c) => c.x === 0)).toBe(true);
  });
  it('lays out 53 columns and keeps level and count', () => {
    const weeks = Array.from({ length: 53 }, (_, w) => ({ days: fullWeek(new Date(Date.UTC(2026, 0, 4) + w * 7 * 86_400_000).toISOString().slice(0, 10)) }));
    weeks[10]!.days[3] = day(weeks[10]!.days[3]!.date, 12, 4);
    const cells = graphCells(weeks);
    expect(new Set(cells.map((c) => c.x)).size).toBe(53);
    expect(Math.max(...cells.map((c) => c.x))).toBe(52 * STEP);
    expect(cells.find((c) => c.level === 4)).toMatchObject({ x: 10 * STEP, y: 3 * STEP, count: 12 });
    expect(graphSize(53)).toEqual({ width: 370, height: 48 }) // 53 × 7 px minus the trailing gap;
    expect([GRAPH_CELL, GRAPH_GAP]).toEqual([6, 1]);
  });
  it('maps an out-of-range level to 0', () => {
    expect(graphCells([{ days: [day('2026-01-04', 1, 9)] }])[0]!.level).toBe(0);
  });
});

describe('profile formatting', () => {
  beforeEach(async () => setLocale('es', { persist: false }));
  it('formatDuration: hours under 48, days after', () => {
    expect([formatDuration(0.4), formatDuration(4.2), formatDuration(47.4), formatDuration(72), formatDuration(NaN)]).toEqual(['< 1 h', '4 h', '47 h', '3 d', '']);
  });
  it('formatPercent follows the locale', async () => {
    expect(formatPercent(85).replace(/\s/g, ' ')).toBe('85 %');
    await setLocale('en', { persist: false });
    expect(formatPercent(85)).toBe('85%');
  });
});

describe('hover intent', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  it('opens after 250 ms and closes 150 ms after leaving', () => {
    expect([OPEN_DELAY_MS, CLOSE_DELAY_MS]).toEqual([250, 150]);
    const changes: boolean[] = [];
    const h = createHoverIntent((o) => changes.push(o));
    h.enter();
    vi.advanceTimersByTime(OPEN_DELAY_MS - 1);
    expect(changes).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(changes).toEqual([true]);
    h.leave();
    vi.advanceTimersByTime(CLOSE_DELAY_MS);
    expect(changes).toEqual([true, false]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('a quick pass does not open; moving into the card keeps it open', () => {
    const changes: boolean[] = [];
    const h = createHoverIntent((o) => changes.push(o));
    h.enter();
    h.leave();
    vi.advanceTimersByTime(1000);
    expect(changes).toEqual([]);
    h.enter();
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    h.leave(); // anchor
    h.enter(); // card
    vi.advanceTimersByTime(1000);
    expect(changes).toEqual([true]);
  });
  it('focus opens at once, Esc closes, blur while hovered keeps it', () => {
    const changes: boolean[] = [];
    const h = createHoverIntent((o) => changes.push(o));
    h.focus();
    expect(changes).toEqual([true]);
    h.close();
    expect(changes).toEqual([true, false]);
    h.enter();
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    h.blur();
    vi.advanceTimersByTime(1000);
    expect(h.isOpen()).toBe(true);
  });
  it('opening one card closes another open from keyboard focus', () => {
    const a = createHoverIntent(() => {});
    const b = createHoverIntent(() => {});
    a.focus();
    b.enter();
    vi.advanceTimersByTime(OPEN_DELAY_MS);
    expect([a.isOpen(), b.isOpen()]).toEqual([false, true]);
    b.close();
  });
  it('dispose clears pending timers', () => {
    const onChange = vi.fn();
    const h = createHoverIntent(onChange);
    h.enter();
    h.dispose();
    vi.advanceTimersByTime(1000);
    expect(onChange).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});

const profile: GhProfile = {
  login: 'octocat',
  name: 'Mona <b>Octocat</b>',
  bio: 'Loves **cats**',
  company: 'GitHub',
  location: 'SF',
  avatarUrl: 'https://avatars.githubusercontent.com/octocat',
  followers: 1200,
  publicRepos: 8,
  isBot: false,
  url: 'https://github.com/octocat',
  contributions: { total: 321, weeks: [{ days: [day('2026-03-12', 3, 2)] }] },
  activity: { opened: 14, merged: 11, reviewed: 30, medianMergeHours: 5, ciGreenRate: 90, sample: 11 },
};
const html = (p: Parameters<typeof ProfileCard>[0]) => renderToString(<ProfileCard {...p} />);

describe('<ProfileCard>', () => {
  beforeEach(async () => setLocale('es', { persist: false }));
  it('shows a skeleton while loading', () => {
    expect(html({ login: 'octocat', entry: { loading: true } })).toContain('role="status"');
    expect(html({ login: 'octocat' })).toContain('Cargando perfil');
  });
  it('renders header, graph, repo counts and the sample note as plain text', () => {
    const out = html({ login: 'octocat', entry: { loading: false, profile } });
    expect(out).not.toContain('viewBox');
    expect(out).toContain('Mona &lt;b&gt;Octocat&lt;/b&gt;');
    expect(out).toContain('Loves **cats**');
    expect(out).toContain('href="https://github.com/octocat"');
    expect(out).toContain('GitHub · SF');
    expect(out).toContain('1200 seguidores');
    expect(out).toContain('8 repos');
    expect(out).toContain('321 contribuciones en el último año');
    expect(out).toContain('3 contribuciones el 12 mar');
    expect(out).toContain('En este repo');
    for (const n of ['14', '11', '30', '5 h']) expect(out).toContain(`>${n}<`);
    expect(out).toMatch(/90\s%/);
    expect(out).toContain('en sus últimos 11 PRs mergeados');
  });
  it('hides undefined activity parts', () => {
    const out = html({ login: 'octocat', entry: { loading: false, profile: { ...profile, contributions: undefined, activity: { opened: 1, merged: 0, reviewed: 0, sample: 0 } } } });
    expect(out).not.toContain('contribuciones en el');
    expect(out).not.toContain('Tiempo medio');
    expect(out).not.toContain('mergeados');
  });
  it('a 0 total from another user shows the hidden note instead of the grid', () => {
    const zero = { ...profile, contributions: { total: 0, weeks: [{ days: [day('2026-03-12')] }] } };
    const out = html({ login: 'octocat', entry: { loading: false, profile: zero } });
    expect(out).toContain('GitHub no muestra sus contribuciones');
    expect(out).not.toContain('<svg');
    expect(out).toContain('En este repo');
    const mine = html({ login: 'octocat', isViewer: true, entry: { loading: false, profile: zero } });
    expect(mine).toContain('<svg');
    expect(mine).toContain('0 contribuciones en el último año');
    expect(mine).not.toContain('GitHub no muestra');
    const some = html({ login: 'octocat', entry: { loading: false, profile } });
    expect(some).toContain('<svg');
    expect(some).not.toContain('GitHub no muestra');
  });
  it('a hidden calendar with visible activity shows that graph and the visible totals', () => {
    const zero = { ...profile, contributions: { total: 0, weeks: [{ days: [day('2026-03-12')] }] } };
    const visibleActivity = { total: 42, weeks: [{ days: [day('2026-03-12')] }], sources: { prs: 10, commits: 25, reviews: 7 } };
    const out = html({ login: 'octocat', entry: { loading: false, profile: { ...zero, visibleActivity } } });
    expect(out).toContain('<svg');
    expect(out).toContain('42 contribuciones visibles para ti en el último año');
    expect(out).toContain('10 PRs · 25 commits en PRs · 7 revisiones');
    expect(out).not.toContain('GitHub no muestra');
    const cut = html({ login: 'octocat', entry: { loading: false, profile: { ...zero, visibleActivity: { ...visibleActivity, truncated: true as const } } } });
    expect(cut).toContain('Al menos 42 contribuciones visibles para ti');
    const none = html({ login: 'octocat', entry: { loading: false, profile: { ...zero, visibleActivity: { ...visibleActivity, total: 0, sources: { prs: 0, commits: 0, reviews: 0 } } } } });
    expect(none).toContain('GitHub no muestra sus contribuciones');
    expect(none).not.toContain('<svg');
    const mine = html({ login: 'octocat', isViewer: true, entry: { loading: false, profile: { ...zero, visibleActivity } } });
    expect(mine).toContain('0 contribuciones en el último año');
    expect(mine).not.toContain('visibles para ti');
  });
  it('shows the error text', () => {
    const out = html({ login: 'octocat', entry: { loading: false, error: { msg: { code: 'pr.noAuth', message: 'gh is not logged in' } as never, fallback: 'gh is not logged in' } } });
    expect(out).toContain('text-danger');
  });
  it('shows not found for the coded error or an empty answer', () => {
    const nf = { loading: false, error: { msg: { code: 'pr.profileNotFound', params: { login: 'ghost' }, message: 'x' } as never, fallback: 'x' } };
    expect(isNotFound(nf)).toBe(true);
    expect(isNotFound({ loading: false })).toBe(true);
    expect(isNotFound({ loading: false, error: 'boom' })).toBe(false);
    expect(html({ login: 'ghost', entry: nf })).toContain('No hay ningún usuario de GitHub');
  });
  it('bots get a short card', () => {
    const out = html({ login: 'dependabot[bot]', isBot: true });
    expect(out).toContain('lucide-bot');
    expect(out).toContain('Bot de GitHub');
    expect(out).not.toContain('seguidores');
  });
});

describe('ghProfiles store', () => {
  beforeEach(() => useHub.setState({ ghProfiles: {} }));
  it('loadGhProfile sends once per login', () => {
    const send = vi.fn();
    useHub.setState({ send });
    useHub.getState().loadGhProfile('octocat');
    useHub.getState().loadGhProfile('octocat');
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ c: 'gh.profile', login: 'octocat', isBot: undefined });
    expect(useHub.getState().ghProfiles.octocat).toEqual({ loading: true });
  });
  it('gh.profile replaces the entry, including a second (refreshed) event', () => {
    useHub.setState({ send: vi.fn() });
    useHub.getState().loadGhProfile('octocat');
    useHub.getState().apply({ t: 'gh.profile', login: 'octocat', profile });
    expect(useHub.getState().ghProfiles.octocat).toEqual({ profile, error: undefined, loading: false });
    const fresh = { ...profile, followers: 1300 };
    useHub.getState().apply({ t: 'gh.profile', login: 'octocat', profile: fresh });
    expect(useHub.getState().ghProfiles.octocat?.profile?.followers).toBe(1300);
    const msg = { code: 'pr.noAuth', params: {}, message: 'no auth' } as never;
    useHub.getState().apply({ t: 'gh.profile', login: 'octocat', error: 'no auth', msg });
    expect(useHub.getState().ghProfiles.octocat).toEqual({ profile: undefined, error: { msg, fallback: 'no auth' }, loading: false });
  });
  it('loadGhProfile retries after an error but not when loaded', () => {
    const send = vi.fn();
    useHub.setState({ send, ghProfiles: { ghost: { loading: false, error: 'boom' }, octocat: { loading: false, profile } } });
    useHub.getState().loadGhProfile('octocat');
    expect(send).not.toHaveBeenCalled();
    useHub.getState().loadGhProfile('ghost');
    expect(send).toHaveBeenCalledWith({ c: 'gh.profile', login: 'ghost', isBot: undefined });
    expect(useHub.getState().ghProfiles.ghost).toEqual({ profile: undefined, loading: true });
    useHub.getState().loadGhProfile('ghost');
    expect(send).toHaveBeenCalledTimes(1);
  });
  it('a repo switch clears profiles', () => {
    useHub.setState({ repoPath: '/a', ghProfiles: { octocat: { loading: false, profile } } });
    const snap = { mode: 'live', repoPath: '/b', models: [], runs: [], tasks: [], buildings: [], quotas: [], player: { xp: 0, level: 1, streakDays: 0 } } as never;
    useHub.getState().apply({ t: 'snapshot', snapshot: snap } as never);
    expect(useHub.getState().ghProfiles).toEqual({});
  });
});

describe('anchor hover feedback', () => {
  it('anchorStyles: pointer always; underline and strong text only when active, with no layout change', () => {
    const idle = anchorStyles(false);
    const on = anchorStyles(true) as Record<string, unknown>;
    expect(idle.cursor).toBe('pointer');
    expect(idle.textDecoration).toBeUndefined();
    expect(on).toMatchObject({ cursor: 'pointer', textDecoration: 'underline', color: 'var(--color-text)', '--color-text-2': 'var(--color-text)' });
    for (const k of ['gap', 'minWidth', 'maxWidth', 'display']) expect(on[k]).toEqual((idle as Record<string, unknown>)[k]);
    expect(Object.keys(on).some((k) => /padding|width$|fontWeight|margin/i.test(k) && !['minWidth', 'maxWidth'].includes(k))).toBe(false);
  });
  it('the avatar draws the accent ring only inside an active anchor', () => {
    const ring = 'box-shadow:0 0 0 2px var(--logo-a)';
    expect(AVATAR_ACTIVE_RING).toBe('0 0 0 2px var(--logo-a)');
    expect(renderToString(<Avatar login="octocat" size={16} />)).not.toContain(ring);
    for (const el of [<Avatar key="a" login="octocat" size={16} />, <Avatar key="b" login="octocat" size={16} failed />, <Avatar key="c" login="x[bot]" size={16} />]) {
      expect(renderToString(<AnchorActiveContext.Provider value>{el}</AnchorActiveContext.Provider>)).toContain(ring);
    }
  });
});
