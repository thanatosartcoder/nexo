import type { GhContributionLevel } from '@hub/shared';

export const GRAPH_CELL = 9;
export const GRAPH_GAP = 2;
const STEP = GRAPH_CELL + GRAPH_GAP;

/** Fill opacity of the accent for contribution levels 0–4. */
export const LEVEL_OPACITY = [0.08, 0.3, 0.5, 0.75, 1] as const;

export interface GraphCell {
  x: number;
  y: number;
  level: GhContributionLevel;
  date: string;
  count: number;
}

type Week = { days: { date: string; count: number; level: GhContributionLevel }[] };

/** Sunday = 0 from a `YYYY-MM-DD` date, read in UTC so the viewer's time zone cannot shift the row. */
function weekday(date: string): number | undefined {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return Number.isNaN(d) ? undefined : d;
}

/**
 * Positions the heatmap cells: one column per week, one row per weekday (Sunday on top). Partial first/last weeks
 * are placed by each day's own weekday, not its index in the week.
 */
export function graphCells(weeks: readonly Week[]): GraphCell[] {
  const cells: GraphCell[] = [];
  weeks.forEach((week, col) => {
    const offset = week.days.length < 7 && col === 0 ? 7 - week.days.length : 0;
    week.days.forEach((day, i) => {
      const row = weekday(day.date) ?? i + offset;
      const level = (day.level >= 0 && day.level <= 4 ? day.level : 0) as GhContributionLevel;
      cells.push({ x: col * STEP, y: row * STEP, level, date: day.date, count: day.count });
    });
  });
  return cells;
}

export function graphSize(columns: number): { width: number; height: number } {
  return { width: Math.max(0, columns * STEP - GRAPH_GAP), height: 7 * STEP - GRAPH_GAP };
}
