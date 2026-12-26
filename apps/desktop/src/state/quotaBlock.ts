import type { HubSettings, Provider, QuotaWindow } from '@hub/shared';
import { fmt, t } from '../i18n';

/** UI mirror of Routing.block (ADR-0017): why a provider can't run now, and when it resets. */
export function quotaBlock(
  quotas: QuotaWindow[],
  settings: HubSettings | undefined,
  provider: Provider,
): { reason: 'weekly' | 'session'; until?: string } | undefined {
  const w = (window: '5h' | '7d') => quotas.find((q) => q.provider === provider && q.model === '*' && q.window === window);
  const h5 = w('5h');
  const d7 = w('7d');
  if (d7 && !d7.stale && d7.usedPct >= 100) return { reason: 'weekly', until: d7.resetsAt };
  if (h5 && !h5.stale && h5.usedPct >= (settings?.switchAtPct ?? 95)) return { reason: 'session', until: h5.resetsAt };
  return undefined;
}

/** "at 14:30", "tomorrow at 9:00", "on Monday at 9:00" (localized). */
export function whenShort(iso?: string): string {
  if (!iso) return t('tasks.when.noReset');
  const d = new Date(iso);
  const time = fmt.time(d);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date())) / 86_400_000);
  return days <= 0
    ? t('tasks.when.today', { time })
    : days === 1
      ? t('tasks.when.tomorrow', { time })
      : t('tasks.when.weekday', { day: fmt.date(d, { weekday: 'long' }), time });
}
