import { useMemo, useRef, useState } from 'react';
import { useT } from '../i18n';
import { openWorktreeFile } from '../state/openWorktree';
import { useHub } from '../state/store';
import { readKey, writeKey } from '../state/safeStorage';
import { AgentActivity, type FileLinks } from './AgentActivity';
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

export type OutputProps = {
  runKey: string;
  chunks: string[];
  raw: boolean;
  /** The run is still going: a permission without an answer is really waiting. */
  active: boolean;
  taskId: string;
  /** Without them, files are listed but don't open. */
  worktreePath?: string;
  canSeeChanges: boolean;
};

/** `onLeave` runs before the changes view opens, for a layer that would cover it. */
export function AgentOutput({ runKey, chunks, raw, active, taskId, worktreePath, canSeeChanges, fontSize, onLeave }: OutputProps & { fontSize?: number; onLeave?: () => void }) {
  const openDiff = useHub((s) => s.openDiff);
  // Kept in a ref: a new callback on every render would redraw all the rows while the agent writes.
  const leave = useRef(onLeave);
  leave.current = onLeave;
  const links = useMemo<FileLinks>(
    () => ({
      taskId,
      openFile: worktreePath ? (path) => void openWorktreeFile(worktreePath, path) : undefined,
      openChange: canSeeChanges
        ? (path) => {
            leave.current?.();
            openDiff(taskId, path);
          }
        : undefined,
    }),
    [taskId, worktreePath, canSeeChanges, openDiff],
  );
  return raw ? <Terminal runKey={runKey} chunks={chunks} fontSize={fontSize} /> : <AgentActivity key={runKey} chunks={chunks} active={active} links={links} />;
}
