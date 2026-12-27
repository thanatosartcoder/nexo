import type { ReactNode } from 'react';
import type { ModelRef } from '@hub/shared';
import { useT } from '../../i18n';
import { Glass } from '../../components/primitives';

export function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Glass className="p-6">
      <h2 className="text-lg font-medium text-text">{title}</h2>
      {hint && <p className="mt-1 max-w-2xl text-sm leading-relaxed text-text-2">{hint}</p>}
      <div className="mt-4">{children}</div>
    </Glass>
  );
}

export function ModelSelect({
  value,
  models,
  label,
  onChange,
}: {
  value: string;
  models: ModelRef[];
  label: string;
  onChange: (id: string) => void;
}) {
  const t = useT();
  const known = models.some((m) => m.model === value);
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-text focus:border-line-strong focus:outline-none"
    >
      {!known && <option value={value}>{t('settings.routing.notInstalled', { model: value })}</option>}
      {models.map((m) => (
        <option key={m.model} value={m.model}>
          {m.label}
        </option>
      ))}
    </select>
  );
}
