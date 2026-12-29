import { now, type HubDb } from '@hub/db';
import {
  ACHIEVEMENTS,
  XP_LABEL,
  achievementsFor,
  consecutiveDays,
  cosmeticsFor,
  dayOf,
  goalsFor,
  isoWeek,
  newlyUnlocked,
  playerFor,
  streak,
  weekStart,
  xpFor,
  type GameStats,
  type WeekStats,
} from '@hub/gamification';
import { HubError, msg, type GameView, type HubEvent, type WeeklyGoalView } from '@hub/shared';

export interface GameHost {
  emit(e: HubEvent): void;
  savedFlows(): number;
  maxFloors(): number;
  /** Clock, for tests. */
  now?: () => Date;
}

type Row = Record<string, any>;

/**
 * The game (SPEC §11) on top of the database: records facts once, turns them
 * into XP through @hub/gamification, unlocks achievements and equips their cosmetic.
 */
export class Game {
  constructor(
    private readonly db: HubDb,
    private readonly h: GameHost,
  ) {}

  private clock(): Date {
    return this.h.now?.() ?? new Date();
  }

  /**
   * Records a fact. Returns false when it was already recorded (each fact pays once).
   * The XP comes from the rules, never from the caller.
   */
  record(kind: string, ref: string, opts: { meta?: Record<string, unknown>; module?: string } = {}): boolean {
    const amount = xpFor(kind, ref);
    const res = this.db
      .prepare('INSERT OR IGNORE INTO xp_events (kind, amount, ref, at, meta) VALUES (?, ?, ?, ?, ?)')
      .run(kind, amount, ref, this.clock().toISOString(), opts.meta ? JSON.stringify(opts.meta) : null);
    if (!res.changes) return false;
    if (amount > 0) {
      const label = (XP_LABEL as Record<string, string>)[kind] ?? kind;
      this.h.emit({ t: 'game.reward', amount, kind, label, module: opts.module });
    }
    this.check();
    return true;
  }

  private count(kind: string, since?: Date, where = ''): number {
    const args: unknown[] = [kind];
    let sql = `SELECT COUNT(*) AS n FROM xp_events WHERE kind = ?${where}`;
    if (since) (sql += ' AND at >= ?'), args.push(since.toISOString());
    return ((this.db.prepare(sql).get(...(args as any[])) as Row).n as number) ?? 0;
  }

  stats(): GameStats {
    const today = dayOf(this.clock());
    // Tester steps: a day is green when at least one ran and none failed. A blocked browser check says nothing (Fase 27).
    const testerDays = new Map<string, boolean>();
    for (const r of this.db
      .prepare(
        `SELECT r.started_at, r.status FROM runs r LEFT JOIN browser_reports b ON b.run_id = r.id
         WHERE r.role = 'tester' AND (r.status = 'failed' OR (r.status = 'done'
           AND (b.run_id IS NULL OR (COALESCE(b.checks, '[]') != '[]' AND b.checks NOT LIKE '%"result":"blocked"%'))))`,
      )
      .all() as Row[]) {
      const d = dayOf(new Date(r.started_at));
      testerDays.set(d, (testerDays.get(d) ?? true) && r.status === 'done');
    }
    // Quota samples: a day counts when it has samples and none reached 100 %.
    const capDays = new Map<string, number>();
    for (const r of this.db.prepare('SELECT used_pct, at FROM quota_samples').all() as Row[]) {
      const d = dayOf(new Date(r.at));
      capDays.set(d, Math.max(capDays.get(d) ?? 0, r.used_pct));
    }
    return {
      flowsDone: this.count('flow_done'),
      underBudget: this.count('task_under_budget'),
      relays: this.count('relay'),
      crossReviews: this.count('cross_review'),
      greenDays: consecutiveDays((d) => testerDays.get(d) === true, today),
      noCapDays: consecutiveDays((d) => capDays.has(d) && capDays.get(d)! < 100, today),
      savedFlows: this.h.savedFlows(),
      maxFloors: this.h.maxFloors(),
    };
  }

  private unlocked(): Map<string, string> {
    return new Map((this.db.prepare('SELECT id, unlocked_at FROM achievements WHERE unlocked_at IS NOT NULL').all() as Row[]).map((r) => [r.id, r.unlocked_at]));
  }

  private equipped(): Set<string> {
    return new Set((this.db.prepare('SELECT id FROM cosmetics WHERE equipped = 1').all() as Row[]).map((r) => r.id as string));
  }

  /** Unlocks what was reached and equips its cosmetic (SPEC: "se desbloquea y equipa su estatua"). */
  check(): void {
    const stats = this.stats();
    const fresh = newlyUnlocked(stats, this.unlocked());
    for (const a of fresh) {
      const at = now();
      this.db
        .prepare('INSERT INTO achievements (id, progress, target, unlocked_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET progress = excluded.progress, unlocked_at = excluded.unlocked_at')
        .run(a.id, stats[a.stat], a.target, at);
      this.db.prepare('INSERT INTO cosmetics (id, achievement_id, equipped) VALUES (?, ?, 1) ON CONFLICT(id) DO UPDATE SET equipped = 1').run(a.cosmetic, a.id);
      this.h.emit({ t: 'game.reward', amount: 0, kind: 'achievement', label: `Logro: ${a.name}`, achievement: { id: a.id, name: a.name, cosmetic: a.cosmetic } });
    }
    this.h.emit({ t: 'game.updated', game: this.view() });
  }

  weekStats(at: Date): WeekStats {
    const start = weekStart(at);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const claude = this.db
      .prepare("SELECT MAX(used_pct) AS m FROM quota_samples WHERE provider = 'claude' AND window = '7d' AND at >= ? AND at < ?")
      .get(start.getTime(), end.getTime()) as Row;
    const inWeek = (kind: string, where = '') =>
      ((this.db.prepare(`SELECT COUNT(*) AS n FROM xp_events WHERE kind = ? AND at >= ? AND at < ?${where}`).get(kind, start.toISOString(), end.toISOString()) as Row).n as number) ?? 0;
    const today = this.clock();
    return {
      claudeWeekPct: claude?.m ?? undefined,
      relays: inWeek('relay'),
      geminiReviewsOfClaude: inWeek('cross_review', ` AND json_extract(meta, '$.reviewer') = 'gemini' AND json_extract(meta, '$.author') = 'claude'`),
      // Sunday, or a past week.
      weekEnding: today >= end || today.getDay() === 0,
    };
  }

  private claimed(): Map<string, string> {
    return new Map((this.db.prepare('SELECT id, week, claimed_at FROM weekly_goals WHERE claimed_at IS NOT NULL').all() as Row[]).map((r) => [`${r.id}:${r.week}`, r.claimed_at]));
  }

  goals(): WeeklyGoalView[] {
    const today = this.clock();
    const lastWeek = new Date(today);
    lastWeek.setDate(lastWeek.getDate() - 7);
    const claimed = this.claimed();
    const current = goalsFor(isoWeek(today), this.weekStats(today), claimed);
    // Last week's goals stay claimable for a week if they were met.
    const previous = goalsFor(isoWeek(lastWeek), this.weekStats(lastWeek), claimed).filter((g) => g.done && !g.claimedAt);
    return [...previous, ...current];
  }

  claim(goalId: string, week: string): void {
    const goal = this.goals().find((g) => g.id === goalId && g.week === week);
    if (!goal) throw new HubError(msg('game.goalUnavailable'));
    if (goal.claimedAt) throw new HubError(msg('game.goalAlreadyClaimed'));
    if (!goal.done) throw new HubError(msg('game.goalNotDone'));
    this.db
      .prepare('INSERT INTO weekly_goals (id, week, progress, target, xp, claimed_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id, week) DO UPDATE SET claimed_at = excluded.claimed_at')
      .run(goal.id, week, goal.progress, goal.target, goal.xp, now());
    this.record('goal_claimed', `${goal.id}:${week}`);
  }

  equip(id: string, equipped: boolean): void {
    const a = ACHIEVEMENTS.find((x) => x.cosmetic === id);
    if (!a) throw new HubError(msg('game.cosmeticUnknown', { id }));
    if (!this.unlocked().has(a.id)) throw new HubError(msg('game.cosmeticLocked', { achievementId: a.id }));
    this.db.prepare('INSERT INTO cosmetics (id, achievement_id, equipped) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET equipped = excluded.equipped').run(id, a.id, equipped ? 1 : 0);
    this.h.emit({ t: 'game.updated', game: this.view() });
  }

  isEquipped(id: string): boolean {
    return this.equipped().has(id) && this.unlocked().has(ACHIEVEMENTS.find((a) => a.cosmetic === id)?.id ?? '');
  }

  view(): GameView {
    const xp = ((this.db.prepare('SELECT COALESCE(SUM(amount), 0) AS xp FROM xp_events').get() as Row).xp as number) ?? 0;
    const days = (this.db.prepare("SELECT ended_at FROM runs WHERE status = 'done' AND ended_at IS NOT NULL").all() as Row[]).map((r) => dayOf(new Date(r.ended_at)));
    const unlocked = this.unlocked();
    const recent = (this.db.prepare('SELECT kind, amount, at, meta FROM xp_events WHERE amount > 0 ORDER BY id DESC LIMIT 12').all() as Row[]).map((r) => ({
      kind: r.kind,
      amount: r.amount,
      at: r.at,
      label: (XP_LABEL as Record<string, string>)[r.kind] ?? r.kind,
      module: r.meta ? (JSON.parse(r.meta).module as string | undefined) : undefined,
    }));
    return {
      player: playerFor(xp, streak(days, dayOf(this.clock()))),
      achievements: achievementsFor(this.stats(), unlocked),
      cosmetics: cosmeticsFor(unlocked, this.equipped()),
      goals: this.goals(),
      recent,
    };
  }
}

