import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { matchesLibraryQuery, useApplicableLibrary } from '../state/library';
import { cx } from './primitives';
import { useT } from '../i18n';

/**
 * Multi-chip selector of reusable rules for tasks, flows and steps (Plan 5, Fase 16).
 * Slugs the library doesn't know (e.g. typed in YAML) stay visible in amber so they can be removed.
 */
export const RuleChipsPicker = memo(function RuleChipsPicker({
  value,
  onChange,
  showAutoCount,
  disabled,
  label,
}: {
  value: readonly string[];
  onChange: (next: string[]) => void;
  /** Show how many auto-applied rules also reach every run of this repo. */
  showAutoCount?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const t = useT();
  const { rules, ruleBySlug, autoRules } = useApplicableLibrary();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const visible = useMemo(() => rules.filter((r) => matchesLibraryQuery(r, query)), [rules, query]);
  const selected = new Set(value);
  const toggle = (slug: string) => onChange(selected.has(slug) ? value.filter((s) => s !== slug) : [...value, slug]);
  const autoExtra = showAutoCount ? autoRules.filter((r) => !selected.has(r.slug)).length : 0;

  return (
    <div ref={boxRef} className="relative flex flex-col gap-1.5">
      <span className="label-mono">{label ?? t('context.picker.rulesLabel')}</span>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((slug) => {
          const rule = ruleBySlug.get(slug);
          return (
            <span
              key={slug}
              title={rule ? `/${slug}` : t('context.picker.ruleMissing')}
              className={cx(
                'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px]',
                // i18n-ignore class names, not text
                rule ? 'border-line text-text-2' : 'border-warning/40 text-warning',
              )}
            >
              {rule ? rule.title : `/${slug}`}
              {!disabled && (
                <button type="button" aria-label={t('context.picker.removeRule', { name: rule?.title ?? slug })} onClick={() => toggle(slug)} className="text-text-muted hover:text-danger">
                  <X size={12} />
                </button>
              )}
            </span>
          );
        })}
        {!disabled && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-0.5 text-[11px] text-text-muted transition-colors hover:border-line-strong hover:text-text"
          >
            <Plus size={12} /> {t('context.picker.addRule')}
          </button>
        )}
        {autoExtra > 0 && (
          <span className="text-[11px] text-text-muted" title={autoRules.map((r) => r.title).join(', ')}>
            {t('context.picker.autoExtra', { n: autoExtra })}
          </span>
        )}
      </div>

      {open && (
        <div className="absolute left-0 top-full z-50 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-2 shadow-2xl animate-[menu-in_.11s_ease-out]">
          <input
            autoFocus
            aria-label={t('context.picker.searchRulesAria')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
              }
            }}
            placeholder={t('context.picker.searchRulePlaceholder')}
            className="h-8 w-full rounded-[10px] border border-line bg-surface px-2.5 text-xs text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
          />
          <ul className="mt-1.5 max-h-64 overflow-y-auto">
            {visible.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-text-muted">
                {rules.length ? t('context.picker.noRuleMatch') : t('context.picker.noRules')}
              </li>
            ) : (
              visible.map((r) => {
                const on = selected.has(r.slug);
                return (
                  <li key={r.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle(r.slug)}
                      className={cx(
                        'flex w-full items-center gap-3 rounded-[12px] px-3 py-2.5 text-left transition-colors',
                        // i18n-ignore class names, not text
                        on ? 'bg-glass-hover text-text' : 'text-text-2 hover:bg-glass',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13.5px] text-text">{r.title}</span>
                        <span className="block truncate text-[11.5px] text-text-muted">
                          {r.autoApply ? t('context.picker.ruleAuto', { slug: r.slug }) : `/${r.slug}`}
                        </span>
                      </span>
                      {on && <Check size={14} className="shrink-0 text-cta" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
});
