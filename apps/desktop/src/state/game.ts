import { achievementsFor, cosmeticsFor, goalsFor, isoWeek, playerFor } from '@hub/gamification';
import type { GameView, PlayerState } from '@hub/shared';

/** Game view for the simulator or before the core sends one: everything at zero. */
export function emptyGame(player: PlayerState): GameView {
  const zero = { flowsDone: 0, underBudget: 0, relays: 0, crossReviews: 0, greenDays: 0, noCapDays: 0, savedFlows: 0, maxFloors: 0 };
  return {
    player: { ...playerFor(player.xp, player.streakDays), ...player },
    achievements: achievementsFor(zero, new Map()),
    cosmetics: cosmeticsFor(new Map(), new Set()),
    goals: goalsFor(isoWeek(new Date()), { relays: 0, geminiReviewsOfClaude: 0, weekEnding: false }, new Map()),
    recent: [],
  };
}
