import { useEffect, useMemo, useRef, useState } from 'react';
import { GitBranch, GitPullRequestCreate, Loader2, X } from 'lucide-react';
import type { Task, WorktreeView } from '@hub/shared';
import { useHub } from '../state/store';
import { uiText, type UiText } from '../state/uiText';
import { useT } from '../i18n';
import { Toggle, cx } from './primitives';

interface PrCreateModalProps {
  open: boolean;
  onClose: () => void;
}

interface BranchOption {
  branch: string;
  label: string;
  group: 'current' | 'task' | 'local';
  task?: Task;
}

const EMPTY_WORKTREES: WorktreeView[] = [];
const CUSTOM_BRANCH_VALUE = '__custom__';
const BASE_CANDIDATES = ['main', 'staging', 'master', 'develop'];

function cleanBranchName(name: string): string {
  return name.replace(/^remotes\/origin\//, '').replace(/^origin\//, '').trim();
}

export function PrCreateModal({ open, onClose }: PrCreateModalProps) {
  const t = useT();
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const tasks = useHub((s) => s.tasks);
  const worktrees = useHub((s) => s.worktrees);
  const projectName = useHub((s) => s.projectName);
  const prActionBusy = useHub((s) => s.prActionBusy);
  const prLastAction = useHub((s) => s.prLastAction);
  const send = useHub((s) => s.send);

  const [head, setHead] = useState('');
  const [customMode, setCustomMode] = useState(false);
  const [base, setBase] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [draft, setDraft] = useState(false);
  const [submitError, setSubmitError] = useState<UiText | undefined>();
  const autoFilledTaskRef = useRef<string | undefined>(undefined);
  const pendingSeqRef = useRef<number | undefined>(undefined);

  const safeWorktrees = worktrees ?? EMPTY_WORKTREES;

  const taskById = useMemo(() => {
    const map = new Map<string, Task>();
    for (const tk of tasks) map.set(tk.id, tk);
    return map;
  }, [tasks]);

  const headOptions = useMemo<BranchOption[]>(() => {
    const seen = new Set<string>();
    const options: BranchOption[] = [];

    const addOption = (branch: string, label: string, group: BranchOption['group'], task?: Task) => {
      const clean = branch.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      options.push({ branch: clean, label, group, task });
    };

    if (currentBranch) {
      const taskId = currentBranch.startsWith('hub/') ? currentBranch.slice(4) : undefined;
      const linkedTask = taskId ? taskById.get(taskId) : undefined;
      addOption(
        currentBranch,
        linkedTask
          ? t('prCreate.optionCurrentTask', { branch: currentBranch, title: linkedTask.title })
          : t('prCreate.optionCurrent', { branch: currentBranch }),
        'current',
        linkedTask,
      );
    }

    for (const wt of safeWorktrees) {
      if (!wt.branch) continue;
      const linkedTask = wt.taskId ? taskById.get(wt.taskId) : undefined;
      addOption(
        wt.branch,
        linkedTask ? `${wt.branch} · ${linkedTask.title}` : wt.taskTitle ? `${wt.branch} · ${wt.taskTitle}` : wt.branch,
        'task',
        linkedTask,
      );
    }

    for (const tk of tasks) {
      if (tk.status === 'done') continue;
      const branch = `hub/${tk.id}`;
      addOption(branch, `${branch} · ${tk.title}`, 'task', tk);
    }

    for (const raw of branches) {
      const clean = cleanBranchName(raw);
      if (!clean || clean === 'HEAD') continue;
      const taskId = clean.startsWith('hub/') ? clean.slice(4) : undefined;
      const linkedTask = taskId ? taskById.get(taskId) : undefined;
      addOption(clean, linkedTask ? `${clean} · ${linkedTask.title}` : clean, linkedTask ? 'task' : 'local', linkedTask);
    }

    return options;
  }, [branches, currentBranch, tasks, safeWorktrees, taskById, t]);

  const baseBranches = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of branches) {
      const clean = cleanBranchName(raw);
      if (!clean || clean === 'HEAD' || seen.has(clean)) continue;
      seen.add(clean);
      list.push(clean);
    }
    return list;
  }, [branches]);

  const defaultBase = useMemo(() => {
    for (const candidate of BASE_CANDIDATES) {
      if (baseBranches.includes(candidate)) return candidate;
    }
    return '';
  }, [baseBranches]);

  // Initialize fields whenever the modal opens.
  useEffect(() => {
    if (!open) return;
    if (worktrees === undefined) send({ c: 'worktrees.list' });
    const initialHead = currentBranch ?? headOptions[0]?.branch ?? '';
    const initialOption = headOptions.find((o) => o.branch === initialHead);
    setHead(initialHead);
    setCustomMode(headOptions.length === 0);
    setBase(defaultBase);
    if (initialOption?.task) {
      setTitle(initialOption.task.title);
      setBody(initialOption.task.description ?? '');
      autoFilledTaskRef.current = initialOption.task.id;
    } else {
      setTitle('');
      setBody('');
      autoFilledTaskRef.current = undefined;
    }
    setDraft(false);
    setSubmitError(undefined);
    pendingSeqRef.current = undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Resolve pending creation once pr.actionResult arrives: close on success, preserve form + show error on failure.
  useEffect(() => {
    if (!open || pendingSeqRef.current === undefined || !prLastAction) return;
    if (prLastAction.seq <= pendingSeqRef.current) return;
    if (prLastAction.action !== 'create') return;
    pendingSeqRef.current = undefined;
    if (prLastAction.ok) {
      setSubmitError(undefined);
      onClose();
    } else {
      setSubmitError(prLastAction.message);
    }
  }, [open, prLastAction, onClose]);

  // Close on Escape (ignored while creating so the user sees the outcome).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && prActionBusy !== 'create') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, prActionBusy]);

  if (!open) return null;

  const applyTaskAutofill = (selectedBranch: string) => {
    const option = headOptions.find((o) => o.branch === selectedBranch);
    const task = option?.task ?? (selectedBranch.startsWith('hub/') ? taskById.get(selectedBranch.slice(4)) : undefined);
    if (!task) return;
    const prevAutoTask = autoFilledTaskRef.current ? taskById.get(autoFilledTaskRef.current) : undefined;
    const titleIsEmptyOrAuto = !title.trim() || (prevAutoTask && title.trim() === prevAutoTask.title.trim());
    const bodyIsEmptyOrAuto = !body.trim() || (prevAutoTask && body.trim() === (prevAutoTask.description ?? '').trim());
    if (titleIsEmptyOrAuto) setTitle(task.title);
    if (bodyIsEmptyOrAuto && task.description) setBody(task.description);
    autoFilledTaskRef.current = task.id;
  };

  const handleHeadSelectChange = (val: string) => {
    if (val === CUSTOM_BRANCH_VALUE) {
      setCustomMode(true);
      return;
    }
    setCustomMode(false);
    setHead(val);
    applyTaskAutofill(val);
  };

  const isSubmitting = prActionBusy === 'create';
  const canSubmit = Boolean(title.trim() && head.trim() && !isSubmitting);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitError(undefined);
    pendingSeqRef.current = prLastAction?.seq ?? 0;
    useHub.setState({ prActionBusy: 'create' });
    send({
      c: 'pr.create',
      title: title.trim(),
      body: body.trim() || undefined,
      head: head.trim(),
      base: base.trim() || undefined,
      draft,
    });
  };

  const currentGroup = headOptions.filter((o) => o.group === 'current');
  const taskGroup = headOptions.filter((o) => o.group === 'task');
  const localGroup = headOptions.filter((o) => o.group === 'local');

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('prCreate.title')}
      onClick={() => {
        if (!isSubmitting) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-[var(--radius-card)] border border-line-strong bg-panel-solid shadow-2xl animate-[menu-in_.11s_ease-out]"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid h-8 w-8 place-items-center rounded-xl bg-surface text-gemini">
              <GitPullRequestCreate size={17} />
            </span>
            <div>
              <h2 className="text-[15px] font-medium text-text">{t('prCreate.title')}</h2>
              {projectName && (
                <p className="font-mono text-[11px] text-text-muted">{t('prCreate.activeRepo', { name: projectName })}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="grid h-8 w-8 place-items-center rounded-lg text-text-muted transition-colors hover:bg-surface-raised hover:text-text"
          >
            <X size={16} />
          </button>
        </div>

        {/* Form */}
        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Branches row */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="label-mono flex items-center gap-1.5" htmlFor="pr-head-input">
                  <GitBranch size={11} /> {t('prCreate.headLabel')}
                </label>
                {headOptions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCustomMode((v) => !v)}
                    className="text-[11px] text-text-muted hover:text-text hover:underline"
                  >
                    {customMode ? t('prCreate.pickFromList') : t('prCreate.typeBranch')}
                  </button>
                )}
              </div>

              {customMode ? (
                <input
                  id="pr-head-input"
                  type="text"
                  value={head}
                  onChange={(e) => setHead(e.target.value)}
                  placeholder={t('prCreate.headPlaceholder')}
                  required
                  className="h-10 w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 font-mono text-[12.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
                />
              ) : (
                <select
                  id="pr-head-input"
                  value={headOptions.some((o) => o.branch === head) ? head : CUSTOM_BRANCH_VALUE}
                  onChange={(e) => handleHeadSelectChange(e.target.value)}
                  className="h-10 w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 font-mono text-[12.5px] text-text focus:border-line-strong focus:outline-none"
                >
                  {currentGroup.length > 0 && (
                    <optgroup label={t('prCreate.groupCurrent')}>
                      {currentGroup.map((o) => (
                        <option key={o.branch} value={o.branch}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {taskGroup.length > 0 && (
                    <optgroup label={t('prCreate.groupTasks')}>
                      {taskGroup.map((o) => (
                        <option key={o.branch} value={o.branch}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {localGroup.length > 0 && (
                    <optgroup label={t('prCreate.groupRepo')}>
                      {localGroup.map((o) => (
                        <option key={o.branch} value={o.branch}>
                          {o.label}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <option value={CUSTOM_BRANCH_VALUE}>{t('prCreate.typeOther')}</option>
                </select>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="label-mono flex items-center gap-1.5" htmlFor="pr-base-select">
                <GitBranch size={11} /> {t('prCreate.baseLabel')}
              </label>
              <select
                id="pr-base-select"
                value={base}
                onChange={(e) => setBase(e.target.value)}
                className="h-10 w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 font-mono text-[12.5px] text-text focus:border-line-strong focus:outline-none"
              >
                <option value="">{t('prCreate.baseDefault')}</option>
                {baseBranches.map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Title */}
          <div className="space-y-1.5">
            <label className="label-mono block" htmlFor="pr-title-input">
              {t('prCreate.titleLabel')}
            </label>
            <input
              id="pr-title-input"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('prCreate.titlePlaceholder')}
              required
              autoFocus
              className="h-10 w-full rounded-[var(--radius-chip)] border border-line bg-surface px-3 text-[13.5px] text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="label-mono block" htmlFor="pr-body-input">
              {t('prCreate.bodyLabel')}
            </label>
            <textarea
              id="pr-body-input"
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={t('prCreate.bodyPlaceholder')}
              className="w-full resize-y rounded-[var(--radius-chip)] border border-line bg-surface px-3 py-2.5 text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>

          {/* Draft toggle */}
          <div className="rounded-[var(--radius-chip)] border border-line bg-surface px-3.5 py-1">
            <Toggle checked={draft} label={t('prCreate.draftToggle')} onChange={setDraft} />
          </div>

          {submitError && (
            <div className="rounded-[var(--radius-chip)] border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
              {uiText(submitError)}
            </div>
          )}

          {/* Footer actions */}
          <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
            <button
              type="button"
              disabled={isSubmitting}
              onClick={onClose}
              className="inline-flex h-10 items-center justify-center rounded-full border border-line bg-surface px-4 text-sm text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-40"
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className={cx(
                'inline-flex h-10 items-center justify-center gap-2 rounded-full bg-cta px-5 text-sm font-medium text-cta-text transition-colors hover:bg-white',
                'disabled:cursor-not-allowed disabled:opacity-40',
              )}
            >
              {isSubmitting ? <Loader2 size={15} className="animate-spin" /> : <GitPullRequestCreate size={15} />}
              <span>{isSubmitting ? t('prCreate.creating') : draft ? t('prCreate.createDraft') : t('prCreate.create')}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
