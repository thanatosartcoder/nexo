import { describe, expect, it } from 'vitest';
import {
  ACHIEVEMENTS, COSMETICS, LEVEL_XP, RANKS, WEEKLY_GOALS, XP_LABEL, XP_LABEL_KINDS, XP_RULES, achievementsFor, consecutiveDays, cosmeticsFor, goalsFor, isoWeek, newlyUnlocked, playerFor, rankFor, streak, xpFor,
  type GameStats,
} from './index';

const zero: GameStats = { flowsDone: 0, underBudget: 0, relays: 0, crossReviews: 0, greenDays: 0, noCapDays: 0, savedFlows: 0, maxFloors: 0 };

describe('XP never rewards consumption (SPEC §11.1)', () => {
  it('token, usage and run events give no XP', () => {
    for (const kind of ['tokens_used', 'usage', 'run_done', 'run.usage', 'quota', 'relay', 'flow_saved', 'tokens', 'cost']) {
      expect(xpFor(kind), kind).toBe(0);
    }
  });

  it('XP amounts are fixed by kind: no rule takes a token count', () => {
    expect(XP_RULES).toEqual({ flow_done: 120, task_under_budget: 40, handoff_ok: 60, cross_review: 30 });
    // xpFor has no way to receive an amount: the same fact always pays the same.
    expect(xpFor('flow_done', 'wf_big_one')).toBe(xpFor('flow_done', 'wf_small_one'));
  });

  it('goals pay their own definition, whatever the ref claims', () => {
    expect(xpFor('goal_claimed', 'three_relays:2026-W51')).toBe(200);
    expect(xpFor('goal_claimed', 'made_up:2026-W51')).toBe(0);
  });
});

describe('levels, ranks and streaks', () => {
  it('500 XP per level and ranks Aldea → Metrópolis', () => {
    expect(playerFor(0, 0)).toMatchObject({ level: 1, rank: 'aldea', levelXp: 0, levelSize: LEVEL_XP });
    expect(playerFor(620, 2)).toMatchObject({ level: 2, levelXp: 120, streakDays: 2 });
    expect(rankFor(5).id).toBe('pueblo');
    expect(rankFor(10).id).toBe('ciudad');
    expect(rankFor(25).id).toBe('metropolis');
  });

  it('streak counts back from today, or from yesterday if today has no activity yet', () => {
    expect(streak(['2026-12-12', '2026-12-13', '2026-12-14'], '2026-12-14')).toBe(3);
    expect(streak(['2026-12-12', '2026-12-13'], '2026-12-14')).toBe(2);
    expect(streak(['2026-12-11', '2026-12-13'], '2026-12-14')).toBe(1);
    expect(streak([], '2026-12-14')).toBe(0);
    // Across a month boundary.
    expect(consecutiveDays((d) => d >= '2026-11-29', '2026-12-02')).toBe(4);
  });

  it('ISO weeks', () => {
    expect(isoWeek(new Date(2026, 11, 14))).toBe('2026-W51');
    expect(isoWeek(new Date(2027, 0, 1))).toBe('2026-W53');
  });
});

describe('achievements and cosmetics', () => {
  it('first flow unlocks Primer piso and its statue', () => {
    const unlocked = new Map<string, string>();
    expect(newlyUnlocked({ ...zero, flowsDone: 1 }, unlocked).map((a) => a.id)).toEqual(['first_floor']);
    unlocked.set('first_floor', '2026-12-14');
    expect(newlyUnlocked({ ...zero, flowsDone: 2 }, unlocked)).toEqual([]);
    const statue = cosmeticsFor(unlocked, new Set(['statue', 'crown'])).filter((c) => c.equipped);
    expect(statue.map((c) => c.id)).toEqual(['statue']); // a locked cosmetic can't be equipped
  });

  it('progress is capped at the target and every achievement has a cosmetic', () => {
    const list = achievementsFor({ ...zero, underBudget: 14, maxFloors: 3 }, new Map());
    expect(list.find((a) => a.id === 'saver')).toMatchObject({ progress: 10, target: 10 });
    expect(list.find((a) => a.id === 'skyscraper')).toMatchObject({ progress: 3, target: 15 });
    expect(new Set(ACHIEVEMENTS.map((a) => a.cosmetic)).size).toBe(ACHIEVEMENTS.length);
  });
});

describe('weekly goals', () => {
  it('count goals complete at their target; the quota goal only at the end of the week', () => {
    const mid = goalsFor('2026-W51', { claudeWeekPct: 40, relays: 3, geminiReviewsOfClaude: 1, weekEnding: false }, new Map());
    expect(mid.find((g) => g.id === 'three_relays')).toMatchObject({ done: true, progress: 3 });
    expect(mid.find((g) => g.id === 'efficient_week')).toMatchObject({ done: false, progress: 40 });
    const sunday = goalsFor('2026-W51', { claudeWeekPct: 40, relays: 0, geminiReviewsOfClaude: 0, weekEnding: true }, new Map([['three_relays:2026-W51', 'x']]));
    expect(sunday.find((g) => g.id === 'efficient_week')!.done).toBe(true);
    expect(sunday.find((g) => g.id === 'three_relays')!.claimedAt).toBe('x');
    const capped = goalsFor('2026-W51', { claudeWeekPct: 100, relays: 0, geminiReviewsOfClaude: 0, weekEnding: true }, new Map());
    expect(capped.find((g) => g.id === 'efficient_week')!.done).toBe(false);
  });
});

describe('stable ids for the desktop dictionaries (Fase 18 §4.2)', () => {
  it('achievements, ranks, cosmetics, goals and XP kinds are identified by id', () => {
    expect(ACHIEVEMENTS.map((a) => a.id)).toEqual(['first_floor', 'saver', 'perfect_relay', 'fresh_eyes', 'zero_red', 'never_zero', 'architect', 'skyscraper']);
    expect(RANKS.map((r) => r.id)).toEqual(['aldea', 'pueblo', 'ciudad', 'metropolis']);
    expect(Object.keys(COSMETICS)).toEqual(['statue', 'park', 'drone', 'watchtower', 'golden_helmet', 'night_mode', 'exclusive_template', 'crown']);
    expect(WEEKLY_GOALS.map((g) => g.id)).toEqual(['efficient_week', 'three_relays', 'cross_review']);
    expect([...XP_LABEL_KINDS].sort()).toEqual(Object.keys(XP_LABEL).sort());
    expect(XP_LABEL_KINDS.filter((k) => k !== 'goal_claimed').sort()).toEqual(Object.keys(XP_RULES).sort());
  });

  it('views carry the ids the desktop looks up', () => {
    expect(playerFor(LEVEL_XP * 5, 0).rank).toBe('pueblo');
    const unlocked = new Map([['first_floor', 'x']]);
    expect(achievementsFor(zero, unlocked).every((a) => ACHIEVEMENTS.some((d) => d.id === a.id))).toBe(true);
    expect(cosmeticsFor(unlocked, new Set()).find((c) => c.id === 'statue')).toMatchObject({ achievementId: 'first_floor', unlocked: true });
  });
});
