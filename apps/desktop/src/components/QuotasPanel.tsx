import { memo, useEffect, useMemo, useState } from 'react';
import type { Provider, QuotaWindow } from '@hub/shared';
import { color } from '@hub/ui';
import { fmt, describeMsg, intlLocale, useT, type MessageKey } from '../i18n';
import { useHub } from '../state/store';
import { ProviderBadge, cx } from './primitives';
import { providerLabel, quotaCards } from './providerMeta';

const WINDOW_LABEL = { '5h': 'quotas.window.5h', '7d': 'quotas.window.7d' } as const satisfies Record<string, MessageKey>;
const EFFORTS = [
  { value: 'low', label: 'quotas.effortLow' },
  { value: 'medium', label: 'quotas.effortMedium' },
  { value: 'high', label: 'quotas.effortHigh' },
] as const satisfies readonly { value: string; label: MessageKey }[];

function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function resetsIn(t: ReturnType<typeof useT>, iso: string, now: number): string | undefined {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return undefined;
  const min = Math.max(0, Math.round((at - now) / 60_000));
  if (min < 60) return t('quotas.resetsInMin', { min });
  const h = Math.floor(min / 60);
  if (h < 48) return t('quotas.resetsInHours', { h, min: min % 60 });
  return t('quotas.resetsInDays', { n: Math.round(h / 24) });
}

function toneColor(pct: number): string {
  return pct >= 95 ? color.danger : pct >= 80 ? color.warning : 'var(--color-text-2)';
}

/** Account window if present (model '*'), else the busiest model window. */
function pick(quotas: QuotaWindow[], provider: Provider, window: '5h' | '7d'): QuotaWindow | undefined {
  const all = quotas.filter((q) => q.provider === provider && q.window === window);
  return all.find((q) => q.model === '*') ?? all.sort((a, b) => b.usedPct - a.usedPct)[0];
}

function WindowBar({ q, now }: { q?: QuotaWindow; now: number }) {
  const t = useT();
  if (!q) return null;
  const pct = Math.min(100, Math.max(0, q.usedPct));
  const label = t(WINDOW_LABEL[q.window]);
  if (q.stale) {
    return (
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="label-mono">{label}</span>
          <span className="font-mono text-sm text-text-muted">—</span>
        </div>
        <p className="mt-1 text-[12px] text-text-muted">{t('quotas.staleNote')}</p>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="label-mono">{label}</span>
        <span className="font-mono text-sm" style={{ color: toneColor(pct) }}>
          {t('quotas.pct', { pct: Math.round(pct) })}
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised"
        role="progressbar"
        aria-label={t('quotas.usedAria', { label, pct: Math.round(pct) })}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: toneColor(pct) }} />
      </div>
      <p className="mt-1 font-mono text-[11px] text-text-muted">
        {[resetsIn(t, q.resetsAt, now), q.source === 'cli' ? t('quotas.sourceCli') : t('quotas.sourceEstimate')].filter(Boolean).join(' · ')}
      </p>
    </div>
  );
}

/** Local models have no quota: no bars, only that they are unlimited and where the server lives. */
const LocalCard = memo(function LocalCard({ baseUrl }: { baseUrl: string }) {
  const t = useT();
  return (
    <section className="rounded-2xl border border-line bg-surface/60 p-4" aria-label={t('quotas.providerAria', { name: providerLabel('local', t) })}>
      <header className="flex items-center gap-2.5">
        <ProviderBadge provider="local" size={24} />
        <h3 className="text-[15px] font-medium text-text">{providerLabel('local', t)}</h3>
        <span className="ml-auto font-mono text-[11px] text-text-muted">{t('quotas.localUnlimited')}</span>
      </header>
      <p className="mt-3 break-all font-mono text-[12px] text-text-2">{baseUrl}</p>
    </section>
  );
});

const ProviderCard = memo(function ProviderCard({ provider, now }: { provider: Provider; now: number }) {
  const t = useT();
  const quotas = useHub((s) => s.quotas);
  const allForecasts = useHub((s) => s.forecasts);
  const runs = useHub((s) => s.runs);
  const forecasts = useMemo(() => allForecasts.filter((f) => f.provider === provider), [allForecasts, provider]);
  const w5 = useMemo(() => pick(quotas, provider, '5h'), [quotas, provider]);
  const w7 = useMemo(() => pick(quotas, provider, '7d'), [quotas, provider]);
  const { tokens, cost } = useMemo(() => {
    const cutoff = now - 86_400_000;
    let tk = 0;
    let c = 0;
    for (const r of runs) {
      if (r.model.provider === provider && Date.parse(r.startedAt) > cutoff) {
        tk += r.tokens;
        c += r.costUsd ?? 0;
      }
    }
    return { tokens: tk, cost: c };
  }, [runs, provider, now]);

  return (
    <section className="rounded-2xl border border-line bg-surface/60 p-4" aria-label={t('quotas.providerAria', { name: providerLabel(provider, t) })}>
      <header className="flex items-center gap-2.5">
        <ProviderBadge provider={provider} size={24} />
        <h3 className="text-[15px] font-medium text-text">{providerLabel(provider, t)}</h3>
        <span className="ml-auto font-mono text-[11px] text-text-muted">
          {t('quotas.usage24h', {
            tokens: tokens >= 1000 ? `${fmt.number(Math.round(tokens / 100) / 10)}k` : fmt.number(tokens),
            cost: `$${cost.toLocaleString(intlLocale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 })}`,
          })}
        </span>
      </header>
      {w5 || w7 ? (
        <div className="mt-3 space-y-3">
          <WindowBar q={w5} now={now} />
          <WindowBar q={w7} now={now} />
        </div>
      ) : (
        <p className="mt-3 text-sm text-text-muted">{t('quotas.noData')}</p>
      )}
      {forecasts.length > 0 && (
        <ul className="mt-3 space-y-1">
          {forecasts.map((f, i) => (
            <li
              key={i}
              className="text-[13px] leading-snug"
              style={{ color: f.tone === 'danger' ? color.danger : f.tone === 'warn' ? color.warning : 'var(--color-text-2)' }}
            >
              {describeMsg(f.msg, f.text)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});

/** Cuotas y uso (SPEC §8): windows, reset times, forecasts and effort. */
export function QuotasPanel({ className }: { className?: string }) {
  const t = useT();
  const now = useNow();
  const settings = useHub((s) => s.settings);
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  const local = settings?.local;
  const cards = useMemo(() => quotaCards(local), [local]);
  return (
    <div className={cx('space-y-3', className)}>
      {cards.map((p) =>
        p === 'local' ? <LocalCard key={p} baseUrl={local?.baseUrl?.trim() ?? ''} /> : <ProviderCard key={p} provider={p} now={now} />,
      )}
      {settings && (
        <div className="flex items-center justify-between gap-3 px-1">
          <span className="label-mono">{t('quotas.effort')}</span>
          <div className="flex gap-1 rounded-full border border-line p-1" role="radiogroup" aria-label={t('quotas.effortAria')}>
            {EFFORTS.map((e) => (
              <button
                key={e.value}
                type="button"
                role="radio"
                aria-checked={settings.effort === e.value}
                onClick={() => send({ c: 'settings.update', patch: { effort: e.value } })}
                className={cx(
                  'h-8 rounded-full px-3 text-[13px] transition-colors',
                  settings.effort === e.value ? 'bg-cta text-cta-text' : 'text-text-2 hover:text-text',
                )}
              >
                {t(e.label)}
              </button>
            ))}
          </div>
        </div>
      )}
      {mode === 'simulated' && <p className="px-1 text-xs text-text-muted">{t('quotas.simulated')}</p>}
    </div>
  );
}

