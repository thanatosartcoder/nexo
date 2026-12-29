import { useMemo, useState } from 'react';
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

export function AgentOutput({ runKey, chunks, raw, active, taskId, worktreePath, canSeeChanges, fontSize }: OutputProps & { fontSize?: number }) {
  const openDiff = useHub((s) => s.openDiff);
  const openPreview = useHub((s) => s.openPreview);
  const running = useHub((s) => s.runningCommands[runKey]);
  const links = useMemo<FileLinks>(
    () => ({
      taskId,
      openFile: worktreePath ? (path) => void openWorktreeFile(worktreePath, path) : undefined,
      openPreview: worktreePath ? (path, changed) => openPreview(taskId, path, changed) : undefined,
      openChange: canSeeChanges ? (path) => openDiff(taskId, path) : undefined,
    }),
    [taskId, worktreePath, canSeeChanges, openDiff, openPreview],
  );
  return raw ? <Terminal runKey={runKey} chunks={chunks} fontSize={fontSize} /> : <AgentActivity key={runKey} chunks={chunks} active={active} running={running} links={links} />;
}
