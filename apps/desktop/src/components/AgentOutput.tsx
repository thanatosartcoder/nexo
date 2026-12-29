import { useState } from 'react';
import { useT } from '../i18n';
import { readKey, writeKey } from '../state/safeStorage';
import { AgentActivity } from './AgentActivity';
import { Terminal } from './Terminal';

const KEY = 'nexo:raw-output';

/** Whether the agent's output shows its raw lines. The simple view is the default; the choice is remembered. */
export function useRawOutput(): [boolean, (raw: boolean) => void] {
  const [raw, setRaw] = useState(() => readKey(KEY) === '1');
  return [
    raw,
    (next) => {
      setRaw(next);
      writeKey(KEY, next ? '1' : '0');
    },
  ];
}

export function OutputToggle({ raw, onChange }: { raw: boolean; onChange: (raw: boolean) => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={() => onChange(!raw)}
      className="h-7 rounded-full border border-line bg-surface/80 px-3 text-[11px] text-text-2 hover:text-text"
    >
      {raw ? t('activity.showSimple') : t('activity.showDetails')}
    </button>
  );
}

export function AgentOutput({ runKey, chunks, raw, fontSize }: { runKey: string; chunks: string[]; raw: boolean; fontSize?: number }) {
  return raw ? <Terminal runKey={runKey} chunks={chunks} fontSize={fontSize} /> : <AgentActivity key={runKey} chunks={chunks} />;
}
