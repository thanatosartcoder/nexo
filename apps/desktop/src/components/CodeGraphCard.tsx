import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CodeGraphGroupStats } from '@hub/shared';
import { useHub } from '../state/store';
import { Toggle } from './primitives';
import { fmt, useT, type MessageKey } from '../i18n';

const MIN_RUNS = 5;

const ROWS: { key: keyof CodeGraphGroupStats; label: MessageKey }[] = [
  { key: 'runs', label: 'context.codeGraph.runs' },
  { key: 'exploreBeforeEdit', label: 'context.codeGraph.exploreBeforeEdit' },
  { key: 'toolTotal', label: 'context.codeGraph.toolTotal' },
  { key: 'graphToolCalls', label: 'context.codeGraph.graphToolCalls' },
  { key: 'inputTokens', label: 'context.codeGraph.inputTokens' },
];

function ago(iso: string | undefined, never: string): string {
  if (!iso) return never;
  return fmt.relative(iso);
}

/** Code index status, A/B comparison and control mode (Plan 5, Fase 17). Lazy-loaded from Settings. */
export function CodeGraphCard() {
  const t = useT();
  const status = useHub((s) => s.codeIndex);
  const stats = useHub((s) => s.codeGraphStats);
  const send = useHub((s) => s.send);

  useEffect(() => {
    if (status) send({ c: 'codeGraph.stats' });
  }, [send, status?.indexedAt, !!status]);

  if (!status) return <p className="text-sm text-text-muted">{t('context.codeGraph.openProject')}</p>;

  const enough = !!stats && stats.withGraph.runs >= MIN_RUNS && stats.withoutGraph.runs >= MIN_RUNS;
  const state =
    status.state === 'indexing'
      ? t('context.codeGraph.indexing')
      : status.state === 'error'
        ? t('context.codeGraph.error', { detail: status.error ?? t('context.codeGraph.unknownError') })
        : t('context.codeGraph.updated', { ago: ago(status.indexedAt, t('context.codeGraph.never')) });

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-text">
          <span className="font-medium">{fmt.number(status.files)}</span> {t('context.codeGraph.files')} · <span className="font-medium">{fmt.number(status.edges)}</span> {t('context.codeGraph.edges')}
          <span className={status.state === 'error' ? 'ml-2 text-danger' : 'ml-2 text-text-muted'}>{state}</span>
        </div>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-text-muted hover:bg-glass-hover hover:text-text disabled:opacity-50"
          disabled={status.state === 'indexing'}
          onClick={() => send({ c: 'codeGraph.reindex' })}
        >
          <RefreshCw size={13} className={status.state === 'indexing' ? 'animate-spin' : undefined} /> {t('context.codeGraph.reindex')}
        </button>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-text-muted">
            <th scope="col" className="py-1 font-normal">
              <span className="sr-only">{t('context.codeGraph.metric')}</span>
            </th>
            <th scope="col" className="py-1 text-right font-normal">{t('context.codeGraph.withKey')}</th>
            <th scope="col" className="py-1 text-right font-normal">{t('context.codeGraph.withoutKey')}</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <td className="py-1.5 text-text-muted">{t(r.label)}</td>
              <td className="py-1.5 text-right text-text">{stats ? fmt.number(stats.withGraph[r.key]) : '—'}</td>
              <td className="py-1.5 text-right text-text">{stats ? fmt.number(stats.withoutGraph[r.key]) : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!enough && (
        <p className="text-xs text-text-muted">
          {t('context.codeGraph.insufficient', { min: MIN_RUNS })}
        </p>
      )}

      <Toggle
        checked={status.control}
        label={t('context.codeGraph.control')}
        onChange={(enabled) => send({ c: 'codeGraph.setControl', enabled })}
      />
    </div>
  );
}
