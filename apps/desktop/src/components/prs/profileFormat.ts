import { intlLocale, t } from '../../i18n';

/** «4 h» under 48 hours, «3 d» from there on; «< 1 h» for very fast merges. */
export function formatDuration(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return '';
  if (hours < 1) return t('prs.profile.lessThanHour');
  if (hours < 48) return t('prs.profile.hours', { n: Math.round(hours) });
  return t('prs.profile.days', { n: Math.round(hours / 24) });
}

/** A 0–100 rate as a locale percentage («85 %» in Spanish, «85%» in English). */
export function formatPercent(rate: number): string {
  if (!Number.isFinite(rate)) return '';
  return new Intl.NumberFormat(intlLocale(), { style: 'percent', maximumFractionDigits: 0 }).format(rate / 100);
}
