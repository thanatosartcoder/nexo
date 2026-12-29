import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Code2, FileDiff, GitBranch, Loader2, RefreshCw, SquareArrowOutUpRight, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';
import type { WorktreeView } from '@hub/shared';
import { openWorktree } from '../state/openWorktree';
import { useHub } from '../state/store';
import { Glass, Pill, ProviderBadge, cx } from '../components/primitives';
import { EmptyState } from '../components/EmptyState';
import { StatusBadge } from '../components/TaskCard';
import { fmt, useT, type MessageKey } from '../i18n';

const fmtSize = (kb?: number) =>
  kb === undefined ? '—' : kb >= 1024 * 1024 ? `${fmt.number(Math.round(kb / 1024 / 102.4) / 10)} GB` : kb >= 1024 ? `${fmt.number(Math.round(kb / 1024))} MB` : `${fmt.number(kb)} KB`;

function ago(iso?: string): string {
  if (!iso) return '—';
  return fmt.relative(iso);
}

const KIND: Record<WorktreeView['kind'], { label: MessageKey; tone: string }> = {
  task: { label: 'worktrees.kindTask', tone: 'text-text-2' },
  arena: { label: 'worktrees.kindArena', tone: 'text-gold' },
  orphan: { label: 'worktrees.kindOrphan', tone: 'text-warning' },
};

const isCleanable = (w: WorktreeView) => w.kind === 'orphan' || w.taskStatus === 'done';
const hasUncommitted = (w: WorktreeView) => w.dirty || w.untracked > 0;

/**
 * Shared by the header and every row, each its own grid: the actions column has a fixed width (its widest case, three
 * icons plus "Cambios") because an `auto` one would size differently in each and shift the other columns.
 */
// i18n-ignore: CSS class names
const COLUMNS = 'grid grid-cols-[28px_minmax(0,2.4fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_90px_110px_280px] gap-4 px-5';

function Row({ w, checked, onToggle }: { w: WorktreeView; checked: boolean; onToggle: () => void }) {
  const t = useT();
  const openTask = useHub((s) => s.openTask);
  const openDiff = useHub((s) => s.openDiff);
  const changes = w.files + w.untracked;
  const selectable = isCleanable(w);
  return (
    <li className={cx(COLUMNS, 'items-center border-b border-line py-3.5 last:border-b-0')}>
      <div className="flex items-center justify-center">
        {selectable ? (
          <input
            type="checkbox"
            aria-label={t('worktrees.select', { name: w.taskTitle ?? w.key })}
            checked={checked}
            onChange={onToggle}
            className="h-4 w-4 cursor-pointer accent-[var(--color-cta)]"
          />
        ) : (
          <span className="h-4 w-4" aria-hidden />
        )}
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className={cx('label-mono shrink-0', KIND[w.kind].tone)}>{t(KIND[w.kind].label)}</span>
          {w.taskStatus && <StatusBadge status={w.taskStatus} />}
        </div>
        <p className="mt-1 truncate text-[14px] text-text" title={w.taskTitle ?? w.key}>
          {w.taskTitle ?? t('worktrees.noTask')}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-text-muted" title={w.path}>
          <GitBranch size={11} className="shrink-0" /> {w.branch ?? t('worktrees.noBranch')}
        </p>
      </div>

      <div className="min-w-0 text-[12.5px]">
        {changes === 0 ? (
          <span className="text-text-muted">{t('worktrees.noChanges')}</span>
        ) : (
          <>
            <span className="text-text-2">
              {[
                w.files > 0 && t('worktrees.changed', { n: w.files }),
                w.untracked > 0 && t('worktrees.added', { n: w.untracked }),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {w.files > 0 && (
              <span className="ml-2 font-mono text-[11.5px]">
                <span className="text-gemini">+{w.additions}</span> <span className="text-danger">−{w.deletions}</span>
              </span>
            )}
          </>
        )}
        <p className="mt-0.5 text-[11.5px] text-text-muted">
          {w.ahead > 0 ? t('worktrees.ownCommits', { n: w.ahead }) : t('worktrees.noOwnCommits')}
          {w.dirty && <span className="text-warning"> · {t('worktrees.uncommittedShort')}</span>}
        </p>
      </div>

      <div className="flex min-w-0 items-center gap-2 text-[12.5px] text-text-2">
        {w.model ? (
          <>
            <ProviderBadge provider={w.model.provider} size={20} />
            <span className="truncate">{w.model.label}</span>
          </>
        ) : (
          <span className="text-text-muted">—</span>
        )}
      </div>

      <span className="font-mono text-[12px] text-text-2">{fmtSize(w.sizeKb)}</span>
      <span className="text-[12px] text-text-muted" title={w.lastRunAt ?? w.modifiedAt}>
        {ago(w.lastRunAt ?? w.modifiedAt)}
      </span>

      <div className="flex justify-end gap-1.5">
        <Pill aria-label={t('common.openEditor')} title={t('common.openEditor')} className="w-11 !px-0" onClick={() => void openWorktree(w.path, 'editor')}>
          <Code2 size={15} />
        </Pill>
        <Pill aria-label={t('common.openTerminal')} title={t('common.openTerminal')} className="w-11 !px-0" onClick={() => void openWorktree(w.path, 'terminal')}>
          <TerminalIcon size={15} />
        </Pill>
        {w.taskId && w.kind === 'task' && (
          <Pill aria-label={t('worktrees.viewChanges')} title={t('worktrees.viewChangesTitle')} className="h-10 gap-1.5 px-3 text-xs" onClick={() => openDiff(w.taskId)}>
            <FileDiff size={14} /> {t('common.changes')}
          </Pill>
        )}
        {w.taskId && (
          <Pill aria-label={t('worktrees.openTask')} title={t('worktrees.openTask')} className="w-11 !px-0" onClick={() => openTask(w.taskId)}>
            <SquareArrowOutUpRight size={15} />
          </Pill>
        )}
      </div>
    </li>
  );
}

/** Every worktree Hub IA created, with its task and what it holds (ADR-0016, Fase 7.1). */
export function WorktreesScreen() {
  const t = useT();
  const list = useHub((s) => s.worktrees);
  const send = useHub((s) => s.send);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [confirmOpen, setConfirmOpen] = useState(false);

  const refresh = () => {
    setLoading(true);
    send({ c: 'worktrees.list' });
  };
  useEffect(refresh, [send]);
  useEffect(() => {
    setLoading(false);
    // Drop selections that no longer exist.
    if (list) {
      const present = new Set(list.filter(isCleanable).map((w) => w.key));
      setSelected((prev) => new Set([...prev].filter((k) => present.has(k))));
    }
  }, [list]);

  const totals = useMemo(() => {
    const l = list ?? [];
    return {
      size: l.reduce((s, w) => s + (w.sizeKb ?? 0), 0),
      orphans: l.filter((w) => w.kind === 'orphan').length,
      done: l.filter((w) => w.taskStatus === 'done').length,
      cleanableSafe: l.filter((w) => isCleanable(w) && !hasUncommitted(w)),
    };
  }, [list]);

  const picked = useMemo(() => (list ?? []).filter((w) => selected.has(w.key)), [list, selected]);
  const pickedSize = useMemo(() => picked.reduce((s, w) => s + (w.sizeKb ?? 0), 0), [picked]);
  const pickedDirty = useMemo(() => picked.filter(hasUncommitted), [picked]);

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const selectCleanSafe = () => setSelected(new Set(totals.cleanableSafe.map((w) => w.key)));

  const confirmRemove = () => {
    if (!picked.length) return;
    send({ c: 'worktrees.remove', keys: picked.map((w) => w.key) });
    setConfirmOpen(false);
    setSelected(new Set());
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4">
      <header className="flex items-end gap-3 px-1">
        <div className="flex-1">
          <p className="label-mono">{t('nav.worktrees')}</p>
          <h1 className="mt-1 text-[22px] font-light text-text">
            {list ? t('worktrees.heading', { n: list.length, size: fmtSize(totals.size) }) : t('nav.worktrees')}
          </h1>
          {list && (totals.orphans > 0 || totals.done > 0) && (
            <p className="mt-1 text-[12.5px] text-text-muted">
              {[totals.done > 0 && t('worktrees.doneTasks', { n: totals.done }), totals.orphans > 0 && t('worktrees.orphans', { n: totals.orphans })]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        {totals.cleanableSafe.length > 0 && picked.length === 0 && (
          <Pill onClick={selectCleanSafe} title={t('worktrees.selectCleanableTitle')}>
            {t('worktrees.selectCleanable', { n: totals.cleanableSafe.length })}
          </Pill>
        )}
        {picked.length > 0 && (
          <Pill variant="warning" onClick={() => setConfirmOpen(true)}>
            <Trash2 size={15} /> {t('worktrees.cleanSelected', { n: picked.length, size: fmtSize(pickedSize) })}
          </Pill>
        )}
        <Pill onClick={refresh} disabled={loading} aria-label={t('worktrees.refresh')}>
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} {t('worktrees.refresh')}
        </Pill>
      </header>

      <Glass className="min-h-0 flex-1 overflow-y-auto !p-0">
        {!list ? (
          <p className="flex items-center gap-2 p-8 text-sm text-text-muted">
            <Loader2 size={15} className="animate-spin" /> {t('worktrees.reading')}
          </p>
        ) : list.length === 0 ? (
          <div className="grid h-full place-items-center p-10">
            <EmptyState pose="sandcastle" title={t('empty.worktrees')} hint={t('worktrees.empty')} />
          </div>
        ) : (
          <>
            <div className={cx(COLUMNS, 'label-mono sticky top-0 z-10 border-b border-line bg-panel-solid py-2.5')}>
              <span />
              <span>{t('worktrees.colTask')}</span>
              <span>{t('common.changes')}</span>
              <span>{t('worktrees.colLastModel')}</span>
              <span>{t('worktrees.colSize')}</span>
              <span>{t('worktrees.colActivity')}</span>
              <span />
            </div>
            <ul>
              {list.map((w) => (
                <Row key={w.key} w={w} checked={selected.has(w.key)} onToggle={() => toggle(w.key)} />
              ))}
            </ul>
          </>
        )}
      </Glass>

      {confirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('worktrees.confirmLabel')}
          onKeyDown={(e) => e.key === 'Escape' && setConfirmOpen(false)}
          className="fixed inset-0 z-40 grid place-items-center bg-bg-deep/75 p-6 backdrop-blur-sm"
        >
          <Glass className="flex max-h-[80vh] w-full max-w-[540px] flex-col gap-4 p-5 !bg-panel-solid/95">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="label-mono">{t('worktrees.cleanTitle')}</p>
                <h2 className="mt-1 text-[18px] font-light text-text">
                  {t('worktrees.confirmQuestion', { n: picked.length, size: fmtSize(pickedSize) })}
                </h2>
              </div>
              <button type="button" onClick={() => setConfirmOpen(false)} aria-label={t('common.close')} className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-text">
                <X size={16} />
              </button>
            </div>

            {pickedDirty.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-[14px] border border-danger/55 bg-danger/10 p-3 text-[12.5px] text-danger">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>
                  {t('worktrees.dirtyCount', { n: pickedDirty.length })}
                  {/* i18n-ignore glob pattern, not prose */}
                  <span className="font-mono">hub/*</span>.
                </span>
              </div>
            )}

            <ul className="max-h-56 space-y-2 overflow-y-auto text-[13px]">
              {picked.map((w) => {
                const dirty = hasUncommitted(w);
                return (
                  <li
                    key={w.key}
                    className={cx('flex items-center justify-between gap-3 rounded-[12px] border px-3 py-2', dirty ? 'border-danger/50' : 'border-line')}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-text">{w.taskTitle ?? w.key}</p>
                      <p className="truncate font-mono text-[11px] text-text-muted">
                        {w.branch ?? w.key}
                        {dirty && <span className="text-danger"> · {t('worktrees.dirtyItem')}</span>}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11.5px] text-text-2">{fmtSize(w.sizeKb)}</span>
                  </li>
                );
              })}
            </ul>

            <div className="flex justify-end gap-2">
              <Pill onClick={() => setConfirmOpen(false)}>{t('common.cancel')}</Pill>
              <Pill variant="warning" onClick={confirmRemove}>
                <Trash2 size={15} /> {t('worktrees.deleteForever')}
              </Pill>
            </div>
          </Glass>
        </div>
      )}
    </div>
  );
}
