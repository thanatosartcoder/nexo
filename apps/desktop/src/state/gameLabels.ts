import type { CosmeticId, RankId } from '@hub/shared';
import { t, type MessageKey } from '../i18n';

type Pair = { name: MessageKey; description: MessageKey };

const ACHIEVEMENT: Record<string, Pair> = {
  first_floor: { name: 'achievements.first_floor.name', description: 'achievements.first_floor.description' },
  saver: { name: 'achievements.saver.name', description: 'achievements.saver.description' },
  perfect_relay: { name: 'achievements.perfect_relay.name', description: 'achievements.perfect_relay.description' },
  fresh_eyes: { name: 'achievements.fresh_eyes.name', description: 'achievements.fresh_eyes.description' },
  zero_red: { name: 'achievements.zero_red.name', description: 'achievements.zero_red.description' },
  never_zero: { name: 'achievements.never_zero.name', description: 'achievements.never_zero.description' },
  architect: { name: 'achievements.architect.name', description: 'achievements.architect.description' },
  skyscraper: { name: 'achievements.skyscraper.name', description: 'achievements.skyscraper.description' },
};

const COSMETIC: Record<CosmeticId, Pair> = {
  statue: { name: 'cosmetics.statue.name', description: 'cosmetics.statue.description' },
  park: { name: 'cosmetics.park.name', description: 'cosmetics.park.description' },
  drone: { name: 'cosmetics.drone.name', description: 'cosmetics.drone.description' },
  watchtower: { name: 'cosmetics.watchtower.name', description: 'cosmetics.watchtower.description' },
  golden_helmet: { name: 'cosmetics.golden_helmet.name', description: 'cosmetics.golden_helmet.description' },
  night_mode: { name: 'cosmetics.night_mode.name', description: 'cosmetics.night_mode.description' },
  exclusive_template: { name: 'cosmetics.exclusive_template.name', description: 'cosmetics.exclusive_template.description' },
  crown: { name: 'cosmetics.crown.name', description: 'cosmetics.crown.description' },
};

const GOAL: Record<string, Pair> = {
  efficient_week: { name: 'goals.efficient_week.name', description: 'goals.efficient_week.description' },
  three_relays: { name: 'goals.three_relays.name', description: 'goals.three_relays.description' },
  cross_review: { name: 'goals.cross_review.name', description: 'goals.cross_review.description' },
};

const RANK: Record<RankId, { name: MessageKey; unlocks: MessageKey }> = {
  aldea: { name: 'ranks.aldea.name', unlocks: 'ranks.aldea.unlocks' },
  pueblo: { name: 'ranks.pueblo.name', unlocks: 'ranks.pueblo.unlocks' },
  ciudad: { name: 'ranks.ciudad.name', unlocks: 'ranks.ciudad.unlocks' },
  metropolis: { name: 'ranks.metropolis.name', unlocks: 'ranks.metropolis.unlocks' },
};

/** The map's own entry for `id`, never an inherited property (`toString`, `constructor`…). */
const own = <V>(map: Record<string, V>, id: string | undefined): V | undefined => (id && Object.hasOwn(map, id) ? map[id] : undefined);

/** Each label comes from the dictionary by id; the core's Spanish text is only the fallback for an id this build does not know. */
const pick = <K extends string>(map: Record<K, Pair>, id: string, field: keyof Pair, fallback: string | undefined): string => {
  const key = own<Pair>(map, id)?.[field];
  return key ? t(key) : (fallback ?? id);
};

export const achievementName = (id: string, fallback?: string) => pick(ACHIEVEMENT, id, 'name', fallback);
export const achievementDescription = (id: string, fallback?: string) => pick(ACHIEVEMENT, id, 'description', fallback);
export const cosmeticName = (id: string, fallback?: string) => pick(COSMETIC, id, 'name', fallback);
export const cosmeticDescription = (id: string, fallback?: string) => pick(COSMETIC, id, 'description', fallback);
export const goalName = (id: string, fallback?: string) => pick(GOAL, id, 'name', fallback);
export const goalDescription = (id: string, fallback?: string) => pick(GOAL, id, 'description', fallback);

export function rankName(id: RankId | undefined, fallback: string): string {
  const key = own(RANK, id)?.name;
  return key ? t(key) : fallback;
}
export function rankUnlocks(id: RankId, fallback: string): string {
  const key = own(RANK, id)?.unlocks;
  return key ? t(key) : fallback;
}

const XP_KEY: Record<string, MessageKey> = {
  flow_done: 'xp.flow_done',
  task_under_budget: 'xp.task_under_budget',
  handoff_ok: 'xp.handoff_ok',
  cross_review: 'xp.cross_review',
  goal_claimed: 'xp.goal_claimed',
};

/** Label of an XP kind in the UI language; the core's fallback when the kind is unknown or missing. */
export function xpLabel(kind: string | undefined, fallback: string): string {
  const key = own(XP_KEY, kind);
  return key ? t(key) : fallback;
}
