import type { HubSettings, Provider, QuotaWindow } from '@hub/shared';

/** UI mirror of Routing.block (ADR-0017): why a provider can't run now, and when it resets. */
export function quotaBlock(
  quotas: QuotaWindow[],
  settings: HubSettings | undefined,
  provider: Provider,
): { reason: string; until?: string } | undefined {
  const w = (window: '5h' | '7d') => quotas.find((q) => q.provider === provider && q.model === '*' && q.window === window);
  const h5 = w('5h');
  const d7 = w('7d');
  if (d7 && !d7.stale && d7.usedPct >= 100) return { reason: 'sin cuota semanal', until: d7.resetsAt };
  if (h5 && !h5.stale && h5.usedPct >= (settings?.switchAtPct ?? 95)) return { reason: 'sin cuota de la sesión', until: h5.resetsAt };
  return undefined;
}

/** "14:30", "mañana 9:00", "lunes 9:00". */
export function whenShort(iso?: string): string {
  if (!iso) return 'cuando haya cuota';
  const d = new Date(iso);
  const time = d.toLocaleTimeString('es', { hour: 'numeric', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((day(d) - day(new Date())) / 86_400_000);
  return days <= 0 ? `a las ${time}` : days === 1 ? `mañana a las ${time}` : `el ${d.toLocaleDateString('es', { weekday: 'long' })} a las ${time}`;
}
