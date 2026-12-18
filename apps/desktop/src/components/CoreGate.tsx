import { useState } from 'react';
import { FolderOpen, RotateCw } from 'lucide-react';
import { chooseProject, restartCore } from '../state/core';
import { useHub } from '../state/store';
import { Glass, Pill } from './primitives';
import { useT } from '../i18n';

/** Desktop app: what to show until the orchestrator is up and connected. */
export function CoreGate() {
  const t = useT();
  const core = useHub((s) => s.core);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  // i18n-ignore: TypeScript generic, not text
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
            <p className="label-mono">{t('coreGate.firstStep')}</p>
            <h1 className="mt-2 text-3xl font-light tracking-tight text-text">{t('coreGate.chooseTitle')}</h1>
            <p className="mt-3 text-sm leading-relaxed text-text-2">
              {t('coreGate.introBefore')}
              {/* i18n-ignore: directory path, not text */}
              <code className="font-mono">.hub/</code>
              {t('coreGate.introAfter')}
            </p>
          </>
        ) : starting ? (
          <div role="status" aria-live="polite">
            <p className="label-mono">{t('coreGate.orchestrator')}</p>
            <h1 className="mt-2 text-3xl font-light tracking-tight text-text">{t('coreGate.starting')}</h1>
            <p className="mt-3 break-all font-mono text-xs text-text-muted">{core?.repo}</p>
            <div className="mt-5 h-1 overflow-hidden rounded-full bg-surface-raised">
              <div className="h-full w-1/3 animate-[travel_1.4s_ease-in-out_infinite] rounded-full bg-cta/70" />
            </div>
          </div>
        ) : (
          <div role="alert">
            <p className="label-mono !text-danger">{t('coreGate.stopped')}</p>
            <h1 className="mt-2 text-2xl font-light tracking-tight text-text">{core?.message ?? t('coreGate.notRunning')}</h1>
            <p className="mt-2 break-all font-mono text-xs text-text-muted">{core?.repo}</p>
            {core && core.logTail.length > 0 && (
              <pre className="mt-4 max-h-48 overflow-auto rounded-xl bg-bg-deep p-3 font-mono text-[11px] leading-relaxed text-text-2">
                {core.logTail.slice(-15).join('\n')}
              </pre>
            )}
            <p className="mt-2 text-xs text-text-muted">{t('coreGate.logPath', { path: '~/.hub-ia/logs/core.log' })}</p>
          </div>
        )}

        {error && <p className="mt-4 text-sm text-danger">{error}</p>}

        {!starting && (
          <div className="mt-6 flex gap-2">
            <Pill variant="cta" disabled={busy} onClick={() => run(chooseProject)}>
              <FolderOpen size={15} /> {state === 'no-repo' ? t('coreGate.pickFolder') : t('coreGate.otherFolder')}
            </Pill>
            {state !== 'no-repo' && (
              <Pill disabled={busy} onClick={() => run(restartCore)}>
                <RotateCw size={15} /> {t('coreGate.retry')}
              </Pill>
            )}
          </div>
        )}
      </Glass>
    </div>
  );
}
