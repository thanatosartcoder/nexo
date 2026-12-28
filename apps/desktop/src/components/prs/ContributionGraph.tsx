import { memo, useMemo } from 'react';
import type { GhProfile } from '@hub/shared';
import { intlLocale, useT } from '../../i18n';
import { GRAPH_CELL, LEVEL_OPACITY, graphCells, graphSize } from './graphCells';

/** Level 0 uses the theme's strong line color (already translucent) so empty days show on every theme. */
const EMPTY = { fill: 'var(--color-line-strong)' };

type Contributions = NonNullable<GhProfile['contributions']>;

/** Last year's contribution heatmap: 53×7 cells tinted with the theme accent by level (Phase 23 §4.2). */
export const ContributionGraph = memo(function ContributionGraph({ weeks }: { weeks: Contributions['weeks'] }) {
  const t = useT();
  const locale = intlLocale();
  const cells = useMemo(() => graphCells(weeks), [weeks]);
  const { width, height } = graphSize(weeks.length);
  const dateFmt = useMemo(() => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }), [locale]);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" style={{ display: 'block', maxWidth: '100%', height: 'auto' }}>
      {cells.map((c) => {
        const d = new Date(`${c.date}T00:00:00Z`);
        const label = t('prs.profile.cell', { n: c.count, date: Number.isNaN(d.getTime()) ? c.date : dateFmt.format(d) });
        return (
          <rect
            key={c.date}
            x={c.x}
            y={c.y}
            width={GRAPH_CELL}
            height={GRAPH_CELL}
            rx={2}
            style={c.level === 0 ? EMPTY : { fill: 'var(--logo-a)', fillOpacity: LEVEL_OPACITY[c.level] }}
          >
            <title>{label}</title>
          </rect>
        );
      })}
    </svg>
  );
});
