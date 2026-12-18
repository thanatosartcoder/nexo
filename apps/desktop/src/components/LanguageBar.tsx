import type { LanguageSlice } from '@hub/shared';
import { cx } from './primitives';
import { fmt, useT, type t as T } from '../i18n';

/** The city package names the collapsed tail "Otros" (data from the core); painted in the UI language. */
// i18n-ignore core data value, translated here
const OTHER = 'Otros';

export function languageName(name: string, t: typeof T): string {
  return name === OTHER ? t('city.otherLanguages') : name;
}

/** GitHub-style proportional language bar + colored dot percentages (Plan 4, Fase 10.1). */
export function LanguageBar({
  languages,
  compact = false,
  className,
}: {
  languages?: LanguageSlice[];
  compact?: boolean;
  className?: string;
}) {
  const t = useT();
  if (!languages || languages.length === 0) return null;
  const shown = compact ? languages.slice(0, 4) : languages;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div
        className={cx('flex w-full overflow-hidden rounded-full bg-surface-raised', compact ? 'h-1.5' : 'h-2')}
        role="img"
        aria-label={t('city.languagesLabel', { list: languages.map((l) => `${languageName(l.name, t)} ${l.pct}%`).join(', ') })}
      >
        {languages.map((l, i) => (
          <span
            key={l.name}
            style={{
              width: `${Math.max(l.pct, 1.2)}%`,
              backgroundColor: l.color,
            }}
            className={cx(i > 0 && 'border-l border-bg/70')}
            title={t('city.languageSlice', { name: languageName(l.name, t), pct: l.pct, loc: fmt.number(l.loc) })}
          />
        ))}
      </div>
      <ul className={cx('flex flex-wrap items-center', compact ? 'gap-x-2.5 gap-y-0.5' : 'gap-x-3 gap-y-1')}>
        {shown.map((l) => (
          <li
            key={l.name}
            className="inline-flex items-center gap-1.5 text-[11px]"
            title={t('city.languageLoc', { name: languageName(l.name, t), loc: fmt.number(l.loc) })}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} aria-hidden />
            <span className="text-text-2">{languageName(l.name, t)}</span>
            <span className="font-mono text-[10.5px] text-text-muted">{l.pct}%</span>
          </li>
        ))}
        {compact && languages.length > shown.length && (
          <li className="font-mono text-[10.5px] text-text-muted">+{languages.length - shown.length}</li>
        )}
      </ul>
    </div>
  );
}
