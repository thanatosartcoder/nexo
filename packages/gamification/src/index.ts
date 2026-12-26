import type { AchievementView, CosmeticId, CosmeticView, PlayerState, RankId, WeeklyGoalView } from '@hub/shared';

/**
 * Gamification rules (SPEC §11). Pure functions: the core stores facts, this
 * package turns them into XP, levels, achievements and goals.
 *
 * The one rule that matters most: XP rewards efficiency, never consumption.
 * Only the kinds in XP_RULES give XP, with fixed amounts; nothing here takes a
 * token count as input, so spending more can never earn more.
 */

export const XP_RULES = {
  flow_done: 120,
  task_under_budget: 40,
  handoff_ok: 60,
  cross_review: 30,
} as const;

export type XpKind = keyof typeof XP_RULES;

/** Every kind that shows up in XP history (`XpEventView.kind`); the desktop labels them with `xp.<kind>`. */
export const XP_LABEL_KINDS = ['flow_done', 'task_under_budget', 'handoff_ok', 'cross_review', 'goal_claimed'] as const;

/** Facts recorded for achievements and goals that give no XP by themselves. */
export type FactKind = 'relay' | 'flow_saved' | 'goal_claimed';

/** Spanish fallback labels (Fase 18): the desktop uses `xp.<kind>`. */
export const XP_LABEL: Record<XpKind | 'goal_claimed', string> = {
  flow_done: 'Flujo terminado',
  task_under_budget: 'Tarea bajo presupuesto',
  handoff_ok: 'Traspaso exitoso',
  cross_review: 'Revisión cruzada',
  goal_claimed: 'Objetivo semanal',
};

/** XP for a recorded fact. Goals pay what their definition says, never a caller-supplied amount. */
export function xpFor(kind: string, ref?: string): number {
  if (kind === 'goal_claimed') {
    const id = ref?.split(':')[0];
    return WEEKLY_GOALS.find((g) => g.id === id)?.xp ?? 0;
  }
  return (XP_RULES as Record<string, number>)[kind] ?? 0;
}

// ── Levels and ranks (§11.2) ─────────────────────────────────────────────────

export const LEVEL_XP = 500;

/** `name`/`unlocks` are Spanish fallbacks (Fase 18): the desktop uses `ranks.<id>.name` / `ranks.<id>.unlocks`. */
export const RANKS: { id: RankId; name: string; fromLevel: number; unlocks: string }[] = [
  { id: 'aldea', name: 'Aldea', fromLevel: 1, unlocks: 'Calles y árboles' },
  { id: 'pueblo', name: 'Pueblo', fromLevel: 5, unlocks: 'Faroles en las calles' },
  { id: 'ciudad', name: 'Ciudad', fromLevel: 10, unlocks: 'Plaza con fuente' },
  { id: 'metropolis', name: 'Metrópolis', fromLevel: 20, unlocks: 'Horizonte de rascacielos' },
];

export function rankFor(level: number) {
  return [...RANKS].reverse().find((r) => level >= r.fromLevel)!;
}

export function playerFor(xp: number, streakDays: number): PlayerState {
  const level = Math.floor(xp / LEVEL_XP) + 1;
  const rank = rankFor(level);
  return { xp, level, streakDays, rank: rank.id, rankName: rank.name, levelXp: xp % LEVEL_XP, levelSize: LEVEL_XP };
}

// ── Days, streaks and weeks ──────────────────────────────────────────────────

/** Local calendar day, YYYY-MM-DD. */
export function dayOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return dayOf(new Date(y, m - 1, d + n));
}

/**
 * Consecutive days that pass `ok`, counting back from today. Today not passing
 * (yet) does not break the streak: it starts counting from yesterday.
 */
export function consecutiveDays(ok: (day: string) => boolean, today: string): number {
  let day = ok(today) ? today : addDays(today, -1);
  let n = 0;
  while (ok(day) && n < 3650) {
    n++;
    day = addDays(day, -1);
  }
  return n;
}

/** Streak of active days (§11.2): days with at least one finished run. */
export function streak(activeDays: Iterable<string>, today: string): number {
  const set = new Set(activeDays);
  return consecutiveDays((d) => set.has(d), today);
}

/** ISO-8601 week, e.g. 2026-W51. */
export function isoWeek(d: Date): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** Monday 00:00 (local) of the week of d. */
export function weekStart(d: Date): Date {
  const s = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  s.setDate(s.getDate() - ((s.getDay() + 6) % 7));
  return s;
}

// ── Achievements and cosmetics (§11.3, §11.5) ────────────────────────────────

export interface GameStats {
  flowsDone: number;
  underBudget: number;
  /** Provider switches whose handoff worked. */
  relays: number;
  crossReviews: number;
  /** Consecutive days in which every Tester step passed (at least one ran). */
  greenDays: number;
  /** Consecutive days with quota samples and none at 100 %. */
  noCapDays: number;
  savedFlows: number;
  maxFloors: number;
}

/** Spanish fallbacks (Fase 18): the desktop uses `cosmetics.<id>.name` / `.description`. */
export const COSMETICS: Record<CosmeticId, { name: string; description: string }> = {
  statue: { name: 'Estatua del primer flujo', description: 'Una estatua en la plaza de la ciudad.' },
  park: { name: 'Árboles y parque', description: 'Un parque con árboles junto a la plaza.' },
  drone: { name: 'Dron de traspasos', description: 'Un dron que lleva los traspasos entre edificios.' },
  watchtower: { name: 'Torre de vigilancia', description: 'Una torre en el borde de la ciudad.' },
  golden_helmet: { name: 'Casco dorado', description: 'Los operarios llevan casco dorado.' },
  night_mode: { name: 'Modo noche', description: 'Cielo nocturno con todas las ventanas encendidas.' },
  exclusive_template: { name: 'Plantilla exclusiva', description: 'La plantilla de flujo «Obra maestra» en la biblioteca.' },
  crown: { name: 'Corona', description: 'Una corona en la azotea del edificio más alto.' },
};

/** `name`/`description` are Spanish fallbacks (Fase 18): the desktop uses `achievements.<id>.*`. */
export const ACHIEVEMENTS: { id: string; name: string; description: string; stat: keyof GameStats; target: number; cosmetic: CosmeticId }[] = [
  { id: 'first_floor', name: 'Primer piso', description: 'Completa 1 flujo.', stat: 'flowsDone', target: 1, cosmetic: 'statue' },
  { id: 'saver', name: 'Ahorrador', description: '10 tareas terminadas bajo el presupuesto estimado.', stat: 'underBudget', target: 10, cosmetic: 'park' },
  { id: 'perfect_relay', name: 'Relevo perfecto', description: '5 cambios de proveedor con traspaso exitoso.', stat: 'relays', target: 5, cosmetic: 'drone' },
  { id: 'fresh_eyes', name: 'Ojos frescos', description: '20 revisiones cruzadas entre proveedores.', stat: 'crossReviews', target: 20, cosmetic: 'watchtower' },
  { id: 'zero_red', name: 'Cero rojo', description: '7 días seguidos con todos los pasos Tester en verde.', stat: 'greenDays', target: 7, cosmetic: 'golden_helmet' },
  { id: 'never_zero', name: 'Nunca a cero', description: '7 días sin que ninguna cuota llegue al 100 %.', stat: 'noCapDays', target: 7, cosmetic: 'night_mode' },
  { id: 'architect', name: 'Arquitecto', description: 'Guarda 5 flujos propios.', stat: 'savedFlows', target: 5, cosmetic: 'exclusive_template' },
  { id: 'skyscraper', name: 'Rascacielos', description: 'Un módulo con 15 pisos ganados.', stat: 'maxFloors', target: 15, cosmetic: 'crown' },
];

export function achievementsFor(stats: GameStats, unlockedAt: Map<string, string>): AchievementView[] {
  return ACHIEVEMENTS.map((a) => ({
    id: a.id,
    name: a.name,
    description: a.description,
    progress: Math.min(a.target, stats[a.stat]),
    target: a.target,
    unlockedAt: unlockedAt.get(a.id),
    cosmetic: a.cosmetic,
  }));
}

/** Achievements whose target is reached now but that were not unlocked before. */
export function newlyUnlocked(stats: GameStats, unlockedAt: Map<string, string>) {
  return ACHIEVEMENTS.filter((a) => !unlockedAt.has(a.id) && stats[a.stat] >= a.target);
}

export function cosmeticsFor(unlockedAt: Map<string, string>, equipped: Set<string>): CosmeticView[] {
  return ACHIEVEMENTS.map((a) => ({
    id: a.cosmetic,
    ...COSMETICS[a.cosmetic],
    achievementId: a.id,
    unlocked: unlockedAt.has(a.id),
    equipped: unlockedAt.has(a.id) && equipped.has(a.cosmetic),
  }));
}

// ── Weekly goals (§11.4) ─────────────────────────────────────────────────────

export interface WeekStats {
  /** Highest Claude 7-day quota use seen this week; undefined without samples. */
  claudeWeekPct?: number;
  relays: number;
  /** Tasks implemented with Claude and reviewed by Gemini. */
  geminiReviewsOfClaude: number;
  /** The week is on its last day or already over: "less than" goals can be judged. */
  weekEnding: boolean;
}

/** `name`/`description` are Spanish fallbacks (Fase 18): the desktop uses `goals.<id>.*`. */
export const WEEKLY_GOALS: { id: string; name: string; description: string; xp: number; target: number; unit?: '%'; lowerIsBetter?: boolean; stat: keyof Omit<WeekStats, 'weekEnding'> }[] = [
  { id: 'efficient_week', name: 'Semana eficiente', description: 'Usa menos del 70 % de la cuota semanal de Claude. Se puede reclamar el domingo.', xp: 300, target: 70, unit: '%', lowerIsBetter: true, stat: 'claudeWeekPct' },
  { id: 'three_relays', name: 'Tres relevos', description: '3 cambios de proveedor con traspaso completo.', xp: 200, target: 3, stat: 'relays' },
  { id: 'cross_review', name: 'Revisión cruzada', description: 'Que Gemini revise 5 tareas hechas por Claude.', xp: 250, target: 5, stat: 'geminiReviewsOfClaude' },
];

export function goalsFor(week: string, stats: WeekStats, claimed: Map<string, string>): WeeklyGoalView[] {
  return WEEKLY_GOALS.map((g) => {
    const value = stats[g.stat];
    const progress = Math.round(value ?? 0);
    const done = g.lowerIsBetter ? stats.weekEnding && value !== undefined && value < g.target : progress >= g.target;
    return {
      id: g.id,
      week,
      name: g.name,
      description: g.description,
      progress: g.lowerIsBetter ? progress : Math.min(progress, g.target),
      target: g.target,
      unit: g.unit,
      lowerIsBetter: g.lowerIsBetter,
      xp: g.xp,
      done,
      claimedAt: claimed.get(`${g.id}:${week}`),
    };
  });
}
