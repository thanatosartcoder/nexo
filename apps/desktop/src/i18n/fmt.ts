import { intlLocale, t } from './locale';

type DateIn = Date | string | number;
const toDate = (d: DateIn) => (d instanceof Date ? d : new Date(d));

/** Intl wrappers bound to the active language (spec §3.1). */
export const fmt = {
  number: (n: number) => n.toLocaleString(intlLocale()),
  /** Compact token count: 1.3M / 12k / 950, with the language's decimal mark (1,3M in Spanish). */
  tokensK: (n: number) =>
    n >= 1e6
      ? `${(n / 1e6).toLocaleString(intlLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}M`
      : n >= 1000
        ? `${Math.round(n / 1000)}k`
        : `${n}`,
  /** Dollars, always `$`: cents under $10 ($3.50 / $3,50), whole dollars from there on. */
  usd: (n: number) =>
    `$${n < 10 ? n.toLocaleString(intlLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : Math.round(n).toLocaleString(intlLocale())}`,
  date: (d: DateIn, opts?: Intl.DateTimeFormatOptions) => toDate(d).toLocaleDateString(intlLocale(), opts),
  time: (d: DateIn, opts: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: '2-digit' }) =>
    toDate(d).toLocaleTimeString(intlLocale(), opts),
  dateTime: (d: DateIn, opts: Intl.DateTimeFormatOptions) => toDate(d).toLocaleString(intlLocale(), opts),
  /** «hace 5 min» / «5 min. ago»; under 45 s it says «hace un momento». */
  relative(ts: DateIn, now = Date.now()): string {
    const ms = toDate(ts).getTime();
    if (!Number.isFinite(ms)) return '—'; // unparseable input must not reach Intl (RangeError)
    const s = Math.round((now - ms) / 1000);
    if (s < 45) return t('common.justNow');
    const rtf = new Intl.RelativeTimeFormat(intlLocale(), { numeric: 'always', style: 'short' });
    if (s < 3600) return rtf.format(-Math.round(s / 60), 'minute');
    if (s < 86_400) return rtf.format(-Math.round(s / 3600), 'hour');
    return rtf.format(-Math.round(s / 86_400), 'day');
  },
};
