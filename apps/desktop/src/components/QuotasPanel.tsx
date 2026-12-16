import { memo, useEffect, useMemo, useState } from 'react';
import type { Provider, QuotaWindow } from '@hub/shared';
import { color } from '@hub/ui';
import { useHub } from '../state/store';
import { ProviderBadge, cx } from './primitives';

const NAMES: Record<Provider, string> = { claude: 'Claude', gemini: 'Gemini', opencode: 'OpenCode' };
const WINDOW_LABEL = { '5h': 'Sesión · 5 h', '7d': 'Semana · 7 d' } as const;
const EFFORTS = [
  { value: 'low', label: 'Bajo' },
  { value: 'medium', label: 'Medio' },
  { value: 'high', label: 'Alto' },
] as const;

function useNow(ms = 30_000): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

function resetsIn(iso: string, now: number): string | undefined {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return undefined;
  const min = Math.max(0, Math.round((t - now) / 60_000));
  if (min < 60) return `se reinicia en ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `se reinicia en ${h} h ${min % 60} min`;
  return `se reinicia en ${Math.round(h / 24)} días`;
}

function toneColor(pct: number): string {
  return pct >= 95 ? color.danger : pct >= 80 ? color.warning : color.text2;
}

/** Account window if present (model '*'), else the busiest model window. */
function pick(quotas: QuotaWindow[], provider: Provider, window: '5h' | '7d'): QuotaWindow | undefined {
  const all = quotas.filter((q) => q.provider === provider && q.window === window);
  return all.find((q) => q.model === '*') ?? all.sort((a, b) => b.usedPct - a.usedPct)[0];
}

function WindowBar({ q, now }: { q?: QuotaWindow; now: number }) {
  if (!q) return null;
  const pct = Math.min(100, Math.max(0, q.usedPct));
  const label = WINDOW_LABEL[q.window];
  if (q.stale) {
    return (
      <div>
        <div className="flex items-baseline justify-between gap-3">
          <span className="label-mono">{label}</span>
          <span className="font-mono text-sm text-text-muted">—</span>
        </div>
        <p className="mt-1 text-[12px] text-text-muted">Se reinició. El dato nuevo llega con la próxima ejecución de este proveedor.</p>
      </div>
    );
  }
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="label-mono">{label}</span>
        <span className="font-mono text-sm" style={{ color: toneColor(pct) }}>
          {Math.round(pct)} %
        </span>
      </div>
      <div
        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface-raised"
        role="progressbar"
        aria-label={`${label}: ${Math.round(pct)} % usado`}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${pct}%`, background: toneColor(pct) }} />
      </div>
      <p className="mt-1 font-mono text-[11px] text-text-muted">
        {[resetsIn(q.resetsAt, now), q.source === 'cli' ? 'dato del CLI' : 'estimado'].filter(Boolean).join(' · ')}
      </p>
    </div>
  );
}

const ProviderCard = memo(function ProviderCard({ provider, now }: { provider: Provider; now: number }) {
  const quotas = useHub((s) => s.quotas);
  const allForecasts = useHub((s) => s.forecasts);
  const runs = useHub((s) => s.runs);
  const forecasts = useMemo(() => allForecasts.filter((f) => f.provider === provider), [allForecasts, provider]);
  const w5 = useMemo(() => pick(quotas, provider, '5h'), [quotas, provider]);
  const w7 = useMemo(() => pick(quotas, provider, '7d'), [quotas, provider]);
  const { tokens, cost } = useMemo(() => {
    const cutoff = now - 86_400_000;
    let t = 0;
    let c = 0;
    for (const r of runs) {
      if (r.model.provider === provider && Date.parse(r.startedAt) > cutoff) {
        t += r.tokens;
        c += r.costUsd ?? 0;
      }
    }
    return { tokens: t, cost: c };
  }, [runs, provider, now]);

  return (
    <section className="rounded-2xl border border-line bg-surface/60 p-4" aria-label={`Cuota de ${NAMES[provider]}`}>
      <header className="flex items-center gap-2.5">
        <ProviderBadge provider={provider} size={24} />
        <h3 className="text-[15px] font-medium text-text">{NAMES[provider]}</h3>
        <span className="ml-auto font-mono text-[11px] text-text-muted">
          24 h · {tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : tokens} tokens · ${cost.toFixed(3)}
        </span>
      </header>
      {w5 || w7 ? (
        <div className="mt-3 space-y-3">
          <WindowBar q={w5} now={now} />
          <WindowBar q={w7} now={now} />
        </div>
      ) : (
        <p className="mt-3 text-sm text-text-muted">Sin datos todavía: aparecen con la primera ejecución.</p>
      )}
      {forecasts.length > 0 && (
        <ul className="mt-3 space-y-1">
          {forecasts.map((f, i) => (
            <li
              key={i}
              className="text-[13px] leading-snug"
              style={{ color: f.tone === 'danger' ? color.danger : f.tone === 'warn' ? color.warning : color.text2 }}
            >
              {f.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});

/** Cuotas y uso (SPEC §8): windows, reset times, forecasts and effort. */
export function QuotasPanel({ className }: { className?: string }) {
  const now = useNow();
  const settings = useHub((s) => s.settings);
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  return (
    <div className={cx('space-y-3', className)}>
      <ProviderCard provider="gemini" now={now} />
      <ProviderCard provider="claude" now={now} />
      {settings && (
        <div className="flex items-center justify-between gap-3 px-1">
          <span className="label-mono">Esfuerzo</span>
          <div className="flex gap-1 rounded-full border border-line p-1" role="radiogroup" aria-label="Esfuerzo de los agentes">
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
                {e.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {mode === 'simulated' && <p className="px-1 text-xs text-text-muted">Datos simulados: no hay orquestador conectado.</p>}
    </div>
  );
}

