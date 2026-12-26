import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import type { ModelRef } from '@hub/shared';
import { cx } from './primitives';
import { useT } from '../i18n';

/** Label + control + inline error, used by the flow editor and inspector. */
export function Field({ label, error, hint, children, className }: { label: string; error?: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('flex min-w-0 flex-col gap-1', className)}>
      <span className="label-mono">{label}</span>
      {children}
      {error ? <span className="text-[12px] text-danger">{error}</span> : hint ? <span className="text-[12px] text-text-muted">{hint}</span> : null}
    </label>
  );
}

const control = 'glass h-11 w-full rounded-full px-4 text-sm text-text placeholder:text-text-muted focus:outline-none';

export function TextInput({ invalid, className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  return <input aria-invalid={invalid || undefined} className={cx(control, invalid && '!border-danger/70', className)} {...rest} />;
}

export function TextArea({ invalid, className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  return (
    <textarea
      aria-invalid={invalid || undefined}
      className={cx('glass w-full resize-y rounded-[14px] px-4 py-3 text-sm leading-relaxed text-text placeholder:text-text-muted focus:outline-none', invalid && '!border-danger/70', className)}
      {...rest}
    />
  );
}

export function Select({ invalid, className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  return (
    <select aria-invalid={invalid || undefined} className={cx(control, 'pr-8', invalid && '!border-danger/70', className)} {...rest}>
      {children}
    </select>
  );
}

/** Models grouped by subscription; unknown ids stay selectable so nothing is silently dropped. */
export function ModelOptions({ models, value, empty }: { models: ModelRef[]; value?: string; empty?: string }) {
  const t = useT();
  const groups = [
    { label: 'Claude', items: models.filter((m) => m.provider === 'claude') },
    { label: 'Gemini', items: models.filter((m) => m.provider === 'gemini') },
    { label: t('fields.otherModels'), items: models.filter((m) => m.provider !== 'claude' && m.provider !== 'gemini') },
  ].filter((g) => g.items.length);
  const known = value && models.some((m) => m.model === value);
  return (
    <>
      {empty !== undefined && (
        <option value="" className="bg-panel-solid">
          {empty}
        </option>
      )}
      {value && !known && (
        <option value={value} className="bg-panel-solid">
          {t('fields.unavailable', { model: value })}
        </option>
      )}
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label} className="bg-panel-solid">
          {g.items.map((m) => (
            <option key={m.model} value={m.model} className="bg-panel-solid">
              {m.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
