import { useState } from 'react';
import { FolderOpen, RotateCw } from 'lucide-react';
import { chooseProject, restartCore } from '../state/core';
import { useHub } from '../state/store';
import { Glass, Pill } from './primitives';

/** Desktop app: what to show until the orchestrator is up and connected. */
export function CoreGate() {
  const core = useHub((s) => s.core);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const state = core?.state;
  const starting = !core || state === 'starting' || state === 'running' || state === 'external';

  return (
    <div className="grid flex-1 place-items-center">
      <Glass className="w-full max-w-lg p-8">
        {state === 'no-repo' ? (
          <>
            <p className="label-mono">Primer paso</p>
            <h1 className="mt-2 text-3xl font-light tracking-tight text-text">Elige tu proyecto</h1>
            <p className="mt-3 text-sm leading-relaxed text-text-2">
              Nexo trabaja sobre la carpeta de un repositorio. Cada tarea usa su propio worktree en <code className="font-mono">.hub/</code>, sin
              tocar tu rama.
            </p>
          </>
        ) : starting ? (
          <div role="status" aria-live="polite">
            <p className="label-mono">Orquestador</p>
            <h1 className="mt-2 text-3xl font-light tracking-tight text-text">Arrancando…</h1>
            <p className="mt-3 break-all font-mono text-xs text-text-muted">{core?.repo}</p>
            <div className="mt-5 h-1 overflow-hidden rounded-full bg-surface-raised">
              <div className="h-full w-1/3 animate-[travel_1.4s_ease-in-out_infinite] rounded-full bg-cta/70" />
            </div>
          </div>
        ) : (
          <div role="alert">
            <p className="label-mono !text-danger">Orquestador detenido</p>
            <h1 className="mt-2 text-2xl font-light tracking-tight text-text">{core?.message ?? 'El orquestador no está corriendo.'}</h1>
            <p className="mt-2 break-all font-mono text-xs text-text-muted">{core?.repo}</p>
            {core && core.logTail.length > 0 && (
              <pre className="mt-4 max-h-48 overflow-auto rounded-xl bg-bg-deep p-3 font-mono text-[11px] leading-relaxed text-text-2">
                {core.logTail.slice(-15).join('\n')}
              </pre>
            )}
            <p className="mt-2 text-xs text-text-muted">Registro completo: ~/.hub-ia/logs/core.log</p>
          </div>
        )}

        {error && <p className="mt-4 text-sm text-danger">{error}</p>}

        {!starting && (
          <div className="mt-6 flex gap-2">
            <Pill variant="cta" disabled={busy} onClick={() => run(chooseProject)}>
              <FolderOpen size={15} /> {state === 'no-repo' ? 'Elegir carpeta' : 'Otra carpeta'}
            </Pill>
            {state !== 'no-repo' && (
              <Pill disabled={busy} onClick={() => run(restartCore)}>
                <RotateCw size={15} /> Reintentar
              </Pill>
            )}
          </div>
        )}
      </Glass>
    </div>
  );
}
