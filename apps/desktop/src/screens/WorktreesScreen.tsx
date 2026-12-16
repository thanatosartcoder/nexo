import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Code2, FileDiff, FolderGit2, GitBranch, Loader2, RefreshCw, SquareArrowOutUpRight, Terminal as TerminalIcon, Trash2, X } from 'lucide-react';
import type { WorktreeView } from '@hub/shared';
import { openWorktree } from '../state/openWorktree';
import { useHub } from '../state/store';
import { Glass, Pill, ProviderBadge, cx } from '../components/primitives';
import { StatusBadge } from '../components/TaskCard';

const fmtSize = (kb?: number) => (kb === undefined ? '—' : kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : kb >= 1024 ? `${Math.round(kb / 1024)} MB` : `${kb} KB`);

function ago(iso?: string): string {
  if (!iso) return '—';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'ahora';
  if (s < 3600) return `hace ${Math.round(s / 60)} min`;
  if (s < 86_400) return `hace ${Math.round(s / 3600)} h`;
  return `hace ${Math.round(s / 86_400)} d`;
}

const KIND: Record<WorktreeView['kind'], { label: string; tone: string }> = {
  task: { label: 'Tarea', tone: 'text-text-2' },
  arena: { label: 'Arena', tone: 'text-gold' },
  orphan: { label: 'Huérfano', tone: 'text-warning' },
};

const isCleanable = (w: WorktreeView) => w.kind === 'orphan' || w.taskStatus === 'done';
const hasUncommitted = (w: WorktreeView) => w.dirty || w.untracked > 0;

function Row({ w, checked, onToggle }: { w: WorktreeView; checked: boolean; onToggle: () => void }) {
  const openTask = useHub((s) => s.openTask);
  const openDiff = useHub((s) => s.openDiff);
  const changes = w.files + w.untracked;
  const selectable = isCleanable(w);
  return (
    <li className="grid grid-cols-[28px_minmax(0,2.4fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_90px_110px_auto] items-center gap-4 border-b border-line px-5 py-3.5 last:border-b-0">
      <div className="flex items-center justify-center">
        {selectable ? (
          <input
            type="checkbox"
            aria-label={`Seleccionar ${w.taskTitle ?? w.key}`}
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
          <span className={cx('label-mono shrink-0', KIND[w.kind].tone)}>{KIND[w.kind].label}</span>
          {w.taskStatus && <StatusBadge status={w.taskStatus} />}
        </div>
        <p className="mt-1 truncate text-[14px] text-text" title={w.taskTitle ?? w.key}>
          {w.taskTitle ?? 'Sin tarea: se puede limpiar'}
        </p>
        <p className="mt-0.5 flex items-center gap-1.5 truncate font-mono text-[11px] text-text-muted" title={w.path}>
          <GitBranch size={11} className="shrink-0" /> {w.branch ?? '(sin rama)'}
        </p>
      </div>

      <div className="min-w-0 text-[12.5px]">
        {changes === 0 ? (
          <span className="text-text-muted">Sin cambios</span>
        ) : (
          <>
            <span className="text-text-2">
              {[
                w.files > 0 && `${w.files} cambiado${w.files === 1 ? '' : 's'}`,
                w.untracked > 0 && `${w.untracked} nuevo${w.untracked === 1 ? '' : 's'}`,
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
          {w.ahead > 0 ? `${w.ahead} commit${w.ahead === 1 ? '' : 's'} propio${w.ahead === 1 ? '' : 's'}` : 'sin commits propios'}
          {w.dirty && <span className="text-warning"> · sin confirmar</span>}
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
        <Pill aria-label="Abrir en el editor" title="Abrir en el editor" className="w-10 !px-0" onClick={() => void openWorktree(w.path, 'editor')}>
          <Code2 size={15} />
        </Pill>
        <Pill aria-label="Abrir terminal" title="Abrir terminal" className="w-10 !px-0" onClick={() => void openWorktree(w.path, 'terminal')}>
          <TerminalIcon size={15} />
        </Pill>
        {w.taskId && w.kind === 'task' && (
          <Pill aria-label="Ver cambios" title="Ver cambios en modo Split / Unificado" className="h-10 gap-1.5 px-3 text-xs" onClick={() => openDiff(w.taskId)}>
            <FileDiff size={14} /> Cambios
          </Pill>
        )}
        {w.taskId && (
          <Pill aria-label="Abrir tarea" title="Abrir tarea" className="w-10 !px-0" onClick={() => openTask(w.taskId)}>
            <SquareArrowOutUpRight size={15} />
          </Pill>
        )}
      </div>
    </li>
  );
}

/** Every worktree Hub IA created, with its task and what it holds (ADR-0016, Fase 7.1). */
export function WorktreesScreen() {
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
          <p className="label-mono">Worktrees</p>
          <h1 className="mt-1 text-[22px] font-light text-text">
            {list ? `${list.length} worktree${list.length === 1 ? '' : 's'} · ${fmtSize(totals.size)}` : 'Worktrees'}
          </h1>
          {list && (totals.orphans > 0 || totals.done > 0) && (
            <p className="mt-1 text-[12.5px] text-text-muted">
              {[totals.done > 0 && `${totals.done} de tareas terminadas`, totals.orphans > 0 && `${totals.orphans} sin tarea`].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        {totals.cleanableSafe.length > 0 && picked.length === 0 && (
          <Pill onClick={selectCleanSafe} title="Marca worktrees huérfanos o fusionados sin cambios pendientes">
            Seleccionar limpiables ({totals.cleanableSafe.length})
          </Pill>
        )}
        {picked.length > 0 && (
          <Pill variant="warning" onClick={() => setConfirmOpen(true)}>
            <Trash2 size={15} /> Limpiar seleccionados ({picked.length} · {fmtSize(pickedSize)})
          </Pill>
        )}
        <Pill onClick={refresh} disabled={loading} aria-label="Actualizar">
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Actualizar
        </Pill>
      </header>

      <Glass className="min-h-0 flex-1 overflow-y-auto !p-0">
        {!list ? (
          <p className="flex items-center gap-2 p-8 text-sm text-text-muted">
            <Loader2 size={15} className="animate-spin" /> Leyendo los worktrees…
          </p>
        ) : list.length === 0 ? (
          <div className="grid h-full place-items-center p-10 text-center">
            <div>
              <FolderGit2 size={28} className="mx-auto text-text-muted" />
              <p className="mt-3 text-sm text-text-2">No hay worktrees. Cada tarea crea el suyo en `.hub/worktrees` al ejecutarse.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="label-mono sticky top-0 z-10 grid grid-cols-[28px_minmax(0,2.4fr)_minmax(0,1.3fr)_minmax(0,1.1fr)_90px_110px_auto] gap-4 border-b border-line bg-[rgb(30_23_18/0.92)] px-5 py-2.5 backdrop-blur">
              <span />
              <span>Tarea y rama</span>
              <span>Cambios</span>
              <span>Último modelo</span>
              <span>Tamaño</span>
              <span>Actividad</span>
              <span className="w-[172px]" />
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
          aria-label="Confirmar limpieza de worktrees"
          onKeyDown={(e) => e.key === 'Escape' && setConfirmOpen(false)}
          className="fixed inset-0 z-40 grid place-items-center bg-bg-deep/75 p-6 backdrop-blur-sm"
        >
          <Glass className="flex max-h-[80vh] w-full max-w-[540px] flex-col gap-4 p-5 !bg-panel-solid/95">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="label-mono">Limpiar worktrees</p>
                <h2 className="mt-1 text-[18px] font-light text-text">
                  ¿Eliminar {picked.length} worktree{picked.length === 1 ? '' : 's'} ({fmtSize(pickedSize)})?
                </h2>
              </div>
              <button type="button" onClick={() => setConfirmOpen(false)} aria-label="Cerrar" className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:text-text">
                <X size={16} />
              </button>
            </div>

            {pickedDirty.length > 0 && (
              <div className="flex items-start gap-2.5 rounded-[14px] border border-danger/55 bg-danger/10 p-3 text-[12.5px] text-danger">
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <span>
                  {pickedDirty.length} de los seleccionados tiene cambios sin confirmar. Al borrarlos se perderán esos cambios y sus ramas <span className="font-mono">hub/*</span>.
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
                        {dirty && <span className="text-danger"> · cambios sin confirmar</span>}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[11.5px] text-text-2">{fmtSize(w.sizeKb)}</span>
                  </li>
                );
              })}
            </ul>

            <div className="flex justify-end gap-2">
              <Pill onClick={() => setConfirmOpen(false)}>Cancelar</Pill>
              <Pill variant="warning" onClick={confirmRemove}>
                <Trash2 size={15} /> Eliminar definitivamente
              </Pill>
            </div>
          </Glass>
        </div>
      )}
    </div>
  );
}
