import type { AssignmentRow } from '@hub/shared';
import type { MessageKey, t as translate } from '../i18n';

/**
 * Labels of the router's DEFAULT_TABLE rows (packages/router/src/select.ts), keyed by levels. They are stored in the
 * person's settings, so a row is translated only while it still holds its exact default; an edited label is shown as written.
 */
const DEFAULT_ROWS: Record<string, { label: string; key: MessageKey }> = {
  '1,2': { label: 'Renombrar, tests simples, docs', key: 'settings.routing.row.l1_2' }, // i18n-ignore: stored default
  '3': { label: 'Features normales', key: 'settings.routing.row.l3' }, // i18n-ignore: stored default
  '4,5': { label: 'Arquitectura, bugs difíciles, tareas largas', key: 'settings.routing.row.l4_5' }, // i18n-ignore: stored default
};

export function routingRowLabel(row: Pick<AssignmentRow, 'levels' | 'label'>, t: typeof translate): string {
  const known = DEFAULT_ROWS[row.levels.join(',')];
  return known && known.label === row.label ? t(known.key) : row.label;
}
