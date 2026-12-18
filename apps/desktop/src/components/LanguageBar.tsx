import type { LanguageSlice } from '@hub/shared';
import { cx } from './primitives';
import { fmt } from '../i18n';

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
  if (!languages || languages.length === 0) return null;
  const shown = compact ? languages.slice(0, 4) : languages;
  return (
    <div className={cx('flex flex-col gap-1.5', className)}>
      <div
        className={cx('flex w-full overflow-hidden rounded-full bg-surface-raised', compact ? 'h-1.5' : 'h-2')}
        role="img"
        aria-label={`Lenguajes: ${languages.map((l) => `${l.name} ${l.pct}%`).join(', ')}`}
      >
        {languages.map((l, i) => (
          <span
            key={l.name}
            style={{
              width: `${Math.max(l.pct, 1.2)}%`,
              backgroundColor: l.color,
            }}
            className={cx(i > 0 && 'border-l border-bg/70')}
            title={`${l.name} · ${l.pct}% (${fmt.number(l.loc)} líneas)`}
          />
        ))}
      </div>
      <ul className={cx('flex flex-wrap items-center', compact ? 'gap-x-2.5 gap-y-0.5' : 'gap-x-3 gap-y-1')}>
        {shown.map((l) => (
          <li
            key={l.name}
            className="inline-flex items-center gap-1.5 text-[11px]"
            title={`${l.name}: ${fmt.number(l.loc)} líneas de código`}
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} aria-hidden />
            <span className="text-text-2">{l.name}</span>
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
