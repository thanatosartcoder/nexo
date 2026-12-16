import { useEffect, useMemo, useState } from 'react';
import { Lightbulb, RefreshCw } from 'lucide-react';
import type { DailyUsagePoint, Provider, RoleStat } from '@hub/shared';
import { color } from '@hub/ui';
import { useHub } from '../state/store';
import { Glass, Pill, ProviderBadge, cx } from './primitives';

const NAMES: Record<Provider, string> = { claude: 'Claude', gemini: 'Gemini', opencode: 'OpenCode' };
const ROLE: Record<string, string> = {
  planner: 'Planner',
  researcher: 'Investigador',
  implementer: 'Implementer',
  reviewer: 'Reviewer',
  tester: 'Tester',
  docs: 'Docs',
  custom: 'Personalizado',
};

const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`);
const usd = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`;

function delta(now: number, before: number, days: 7 | 30): string | undefined {
  if (!before) return undefined;
  const pct = Math.round(((now - before) / before) * 100);
  const span = days === 30 ? 'los 30 d previos' : 'la semana anterior';
  return pct === 0 ? `igual que ${span}` : `${pct > 0 ? '+' : ''}${pct} % vs. ${span}`;
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 flex-1 rounded-[16px] border border-line bg-[rgb(255_255_255/0.03)] p-4">
      <p className="label-mono">{label}</p>
      <p className="mt-1.5 text-[24px] font-light tracking-tight text-text">{value}</p>
      {sub && <p className="mt-0.5 text-[11.5px] leading-snug text-text-muted">{sub}</p>}
    </div>
  );
}

/** Pure-SVG stacked daily token chart by provider (Plan 4, Fase 13.1 — zero chart library overhead). */
function DailyUsageChart({ daily }: { daily: DailyUsagePoint[] }) {
  const [hovered, setHovered] = useState<number>();
  const totals = useMemo(() => daily.map((d) => d.claude + d.gemini + d.opencode), [daily]);
  const max = Math.max(1, ...totals);
  const hasAny = totals.some((t) => t > 0);
  const active = hovered !== undefined ? daily[hovered] : undefined;

  const W = 620;
  const H = 112;
  const padX = 4;
  const padTop = 8;
  const padBottom = 18;
  const plotH = H - padTop - padBottom;
  const step = (W - padX * 2) / Math.max(1, daily.length);
  const barW = Math.max(4, Math.min(28, step * 0.68));

  return (
    <div className="rounded-[16px] border border-line bg-[rgb(255_255_255/0.025)] p-4">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="label-mono">Consumo diario por proveedor</span>
        <div className="flex items-center gap-3 font-mono text-[11px] text-text-muted">
          {active ? (
            <span className="text-text">
              {active.date} · {fmtK(active.claude + active.gemini + active.opencode)} tok · {usd(active.equivUsd)}
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: color.gemini }} /> Gemini
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: color.claude }} /> Claude
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: color.blueprint }} /> OpenCode
              </span>
            </>
          )}
        </div>
      </div>

      {!hasAny ? (
        <p className="py-6 text-center text-xs text-text-muted">Sin consumo registrado en este periodo.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="block h-[118px] w-full">
          {[0.5, 1].map((frac) => (
            <line
              key={frac}
              x1={padX}
              x2={W - padX}
              y1={padTop + plotH * (1 - frac)}
              y2={padTop + plotH * (1 - frac)}
              stroke="rgb(255 236 214 / 0.08)"
              strokeDasharray="3 3"
            />
          ))}
          {daily.map((d, i) => {
            const total = totals[i]!;
            const cx = padX + i * step + step / 2;
            const x = cx - barW / 2;
            const hG = (d.gemini / max) * plotH;
            const hC = (d.claude / max) * plotH;
            const hO = (d.opencode / max) * plotH;
            let y = padTop + plotH;
            const showLabel = daily.length <= 7 || i === 0 || i === daily.length - 1 || i % 5 === 0;
            const label = d.date.slice(5);
            return (
              <g
                key={d.date}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(undefined)}
                className="cursor-default"
              >
                <rect x={padX + i * step} y={padTop} width={step} height={plotH} fill="transparent" />
                {total === 0 ? (
                  <rect x={x} y={padTop + plotH - 2} width={barW} height={2} rx={1} fill="rgb(255 236 214 / 0.12)" />
                ) : (
                  <>
                    {hG > 0 && (
                      <rect
                        x={x}
                        y={(y -= hG)}
                        width={barW}
                        height={Math.max(1.5, hG)}
                        rx={2}
                        fill={color.gemini}
                        opacity={hovered === undefined || hovered === i ? 0.95 : 0.45}
                      />
                    )}
                    {hC > 0 && (
                      <rect
                        x={x}
                        y={(y -= hC)}
                        width={barW}
                        height={Math.max(1.5, hC)}
                        rx={2}
                        fill={color.claude}
                        opacity={hovered === undefined || hovered === i ? 0.95 : 0.45}
                      />
                    )}
                    {hO > 0 && (
                      <rect
                        x={x}
                        y={(y -= hO)}
                        width={barW}
                        height={Math.max(1.5, hO)}
                        rx={2}
                        fill={color.blueprint}
                        opacity={hovered === undefined || hovered === i ? 0.95 : 0.45}
                      />
                    )}
                  </>
                )}
                {showLabel && (
                  <text
                    x={cx}
                    y={H - 3}
                    textAnchor="middle"
                    fontSize={9}
                    fill="rgb(205 191 174 / 0.65)"
                    fontFamily="var(--font-mono)"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** Savings, 7d/30d charts and quality-vs-cost report (Plan 2 Fase 5.4–5.5 + Plan 4 Fase 13.1). */
export function WeeklyReport() {
  const report = useHub((s) => s.report);
  const send = useHub((s) => s.send);
  const [days, setDays] = useState<7 | 30>(7);

  useEffect(() => {
    send({ c: 'report.get', days });
  }, [send, days]);

  const roles = useMemo(() => {
    const m = new Map<string, RoleStat[]>();
    for (const s of report?.roles ?? []) m.set(s.role, [...(m.get(s.role) ?? []), s]);
    return [...m.entries()];
  }, [report]);

  if (!report) return null;
  const activeDays = report.days ?? days;
  const tokens = report.providers.reduce((s, p) => s + p.tokens, 0);
  const prevTokens = report.providers.reduce((s, p) => s + p.prevTokens, 0);
  const totalProjTokens = (report.projects ?? []).reduce((s, p) => s + p.tokens, 0);

  return (
    <Glass className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="label-mono">Calidad real vs. Costo</p>
          <h2 className="mt-1 text-xl font-light text-text">Últimos {activeDays} días</h2>
        </div>
        <div className="flex items-center gap-2">
          <div className="flex rounded-full border border-line bg-surface/60 p-0.5 text-xs" role="group" aria-label="Periodo del informe">
            {([7, 30] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={days === d}
                onClick={() => setDays(d)}
                className={cx(
                  'h-8 rounded-full px-3 transition-colors',
                  days === d ? 'bg-cta font-medium text-cta-text' : 'text-text-2 hover:text-text',
                )}
              >
                {d} d
              </button>
            ))}
          </div>
          <Pill aria-label="Actualizar informe" onClick={() => send({ c: 'report.get', days })}>
            <RefreshCw size={14} />
          </Pill>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Tile
          label="Valor API equivalente"
          value={usd(report.equivUsd)}
          sub={delta(report.equivUsd, report.prevEquivUsd, activeDays) ?? 'lo que habrías pagado por API'}
        />
        <Tile
          label="Éxito al 1.º intento"
          value={report.firstTryPct !== undefined ? `${report.firstTryPct} %` : '—'}
          sub="tareas resueltas sin reintentos"
        />
        <Tile
          label="Tareas fusionadas"
          value={String(report.merged)}
          sub={report.tokensPerMerged ? `${fmtK(report.tokensPerMerged)} tok / tarea` : undefined}
        />
        <Tile
          label="Desperdicio"
          value={fmtK(report.waste.tokens)}
          sub={`${report.waste.failed} fallidas · ${report.waste.cancelled} detenidas${tokens ? ` · ${Math.round((100 * report.waste.tokens) / tokens)} %` : ''}`}
        />
      </div>

      {report.daily && report.daily.length > 0 && <DailyUsageChart daily={report.daily} />}

      {report.projects && report.projects.length > 1 && totalProjTokens > 0 && (
        <div className="space-y-2 rounded-[16px] border border-line bg-[rgb(255_255_255/0.025)] p-4">
          <p className="label-mono">Consumo por proyecto ({activeDays} d)</p>
          <div className="space-y-2">
            {report.projects.map((p) => {
              const pct = Math.max(2, Math.round((p.tokens / totalProjTokens) * 100));
              return (
                <div key={p.name} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-text">{p.name}</span>
                    <span className="shrink-0 font-mono text-[11px] text-text-muted">
                      {fmtK(p.tokens)} tok · {p.runs} ejec. · {usd(p.equivUsd)} ({pct}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-raised">
                    <div className="h-full rounded-full bg-cta/75" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="space-y-2">
        {report.providers.map((p) => (
          <div key={p.provider} className="flex items-center gap-3 text-[13px]">
            <ProviderBadge provider={p.provider} size={22} />
            <span className="w-24 text-text">{NAMES[p.provider]}</span>
            <span className="flex-1 font-mono text-text-2">
              {fmtK(p.tokens)} tokens · {p.runs} {p.runs === 1 ? 'ejecución' : 'ejecuciones'} · {usd(p.equivUsd)}
            </span>
            <span className="text-[12px] text-text-muted">{delta(p.tokens, p.prevTokens, activeDays) ?? (p.tokens ? 'sin datos previos' : '')}</span>
          </div>
        ))}
        {!report.providers.length && <p className="text-sm text-text-muted">Sin uso en las dos últimas ventanas.</p>}
        {prevTokens > 0 && <p className="text-[12px] text-text-muted">Total: {fmtK(tokens)} tokens ({delta(tokens, prevTokens, activeDays)}).</p>}
      </div>

      {report.tips.length > 0 && (
        <div className="space-y-2 rounded-[16px] border border-[rgb(214_180_120/0.35)] bg-[rgb(214_180_120/0.07)] p-4">
          <p className="label-mono flex items-center gap-1.5 text-gold">
            <Lightbulb size={13} /> Sugerencias
          </p>
          {report.tips.map((t) => (
            <p key={t} className="text-[13px] leading-relaxed text-text">
              {t}
            </p>
          ))}
        </div>
      )}

      {roles.length > 0 && (
        <div>
          <p className="label-mono mb-2">Modelos por rol · últimos 30 días</p>
          <table className="w-full text-[12.5px]">
            <thead>
              <tr className="label-mono text-left">
                <th className="py-1.5 font-normal">Rol</th>
                <th className="py-1.5 font-normal">Modelo</th>
                <th className="py-1.5 text-right font-normal">Terminados</th>
                <th className="py-1.5 text-right font-normal">1.º intento</th>
                <th className="py-1.5 text-right font-normal">Tokens / paso</th>
                <th className="py-1.5 text-right font-normal">USD / paso</th>
              </tr>
            </thead>
            <tbody>
              {roles.flatMap(([role, stats]) =>
                stats.map((s, i) => (
                  <tr key={`${role}-${s.model.model}`} className={i === 0 ? 'border-t border-line' : ''}>
                    <td className="py-1.5 text-text-2">{i === 0 ? (ROLE[role] ?? role) : ''}</td>
                    <td className="py-1.5">
                      <span className="flex items-center gap-2 text-text">
                        <ProviderBadge provider={s.model.provider} size={16} /> {s.model.label}
                      </span>
                    </td>
                    <td className="py-1.5 text-right font-mono text-text-2">
                      {s.okPct} % <span className="text-text-muted">de {s.runs}</span>
                    </td>
                    <td className="py-1.5 text-right font-mono text-text-2">
                      {s.firstTryPct !== undefined ? `${s.firstTryPct} %` : '—'}
                    </td>
                    <td className="py-1.5 text-right font-mono text-text-2">{fmtK(s.avgTokens)}</td>
                    <td className="py-1.5 text-right font-mono text-text-2">{s.avgUsd !== undefined ? usd(s.avgUsd) : '—'}</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
          <p className="mt-2 text-[11.5px] text-text-muted">Se compara un modelo con otro en el mismo rol cuando tiene al menos 2 pasos. Las propuestas de Arena no cuentan.</p>
        </div>
      )}
    </Glass>
  );
}
