import { useEffect } from 'react';
import { RefreshCw } from 'lucide-react';
import type { CodeGraphGroupStats } from '@hub/shared';
import { useHub } from '../state/store';
import { Toggle } from './primitives';

const MIN_RUNS = 5;

const ROWS: { key: keyof CodeGraphGroupStats; label: string }[] = [
  { key: 'runs', label: 'Ejecuciones' },
  { key: 'exploreBeforeEdit', label: 'Exploración antes de editar' },
  { key: 'toolTotal', label: 'Llamadas a herramientas' },
  { key: 'graphToolCalls', label: 'Llamadas al grafo' },
  { key: 'inputTokens', label: 'Tokens de entrada' },
];

function ago(iso?: string): string {
  if (!iso) return 'nunca';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return s < 60 ? 'hace un momento' : s < 3600 ? `hace ${Math.round(s / 60)} min` : `hace ${Math.round(s / 3600)} h`;
}

/** Code index status, A/B comparison and control mode (Plan 5, Fase 17). Lazy-loaded from Settings. */
export function CodeGraphCard() {
  const status = useHub((s) => s.codeIndex);
  const stats = useHub((s) => s.codeGraphStats);
  const send = useHub((s) => s.send);

  useEffect(() => {
    if (status) send({ c: 'codeGraph.stats' });
  }, [send, status?.indexedAt, !!status]);

  if (!status) return <p className="text-sm text-text-muted">Abre un proyecto para ver su índice de código.</p>;

  const enough = !!stats && stats.withGraph.runs >= MIN_RUNS && stats.withoutGraph.runs >= MIN_RUNS;
  const state =
    status.state === 'indexing' ? 'Indexando…' : status.state === 'error' ? `Error: ${status.error ?? 'desconocido'}` : `Actualizado ${ago(status.indexedAt)}`;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-text">
          <span className="font-medium">{status.files}</span> archivos · <span className="font-medium">{status.edges}</span> relaciones
          <span className={status.state === 'error' ? 'ml-2 text-danger' : 'ml-2 text-text-muted'}>{state}</span>
        </div>
        <button
          type="button"
          className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-text-muted hover:bg-glass-hover hover:text-text disabled:opacity-50"
          disabled={status.state === 'indexing'}
          onClick={() => send({ c: 'codeGraph.reindex' })}
        >
          <RefreshCw size={13} className={status.state === 'indexing' ? 'animate-spin' : undefined} /> Reindexar
        </button>
      </div>

      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-text-muted">
            <th scope="col" className="py-1 font-normal">
              <span className="sr-only">Métrica</span>
            </th>
            <th scope="col" className="py-1 text-right font-normal">Con archivos clave</th>
            <th scope="col" className="py-1 text-right font-normal">Sin archivos clave</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.key} className="border-t border-line">
              <td className="py-1.5 text-text-muted">{r.label}</td>
              <td className="py-1.5 text-right text-text">{stats ? stats.withGraph[r.key].toLocaleString('es') : '—'}</td>
              <td className="py-1.5 text-right text-text">{stats ? stats.withoutGraph[r.key].toLocaleString('es') : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!enough && (
        <p className="text-xs text-text-muted">
          Datos insuficientes: hacen falta al menos {MIN_RUNS} ejecuciones terminadas en cada columna. Activa el modo control durante unas tareas para llenar la segunda.
        </p>
      )}

      <Toggle
        checked={status.control}
        label="Modo control: no inyectar archivos clave en este proyecto (para comparar)"
        onChange={(enabled) => send({ c: 'codeGraph.setControl', enabled })}
      />
    </div>
  );
}
