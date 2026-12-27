import { useEffect, useRef, useState } from 'react';
import { CheckSquare, Download, GitBranch, Loader2, Plus, X } from 'lucide-react';
import { appendChecklistItem, type TaskStatus } from '@hub/shared';
import { PromptPickerButton, SlashPromptMenu, appendPromptText, type PromptPick } from '../components/PromptPicker';
import { RuleChipsPicker } from '../components/RuleChipsPicker';
import { TaskCard } from '../components/TaskCard';
import { Count, Glass, Pill, ProviderBadge, cx } from '../components/primitives';
import { matchesFilters, useFilters } from '../state/filters';
import { isTicketInput, isTicketUrl } from '../state/ticketInput';
import { useHub } from '../state/store';
import { describeMsg, useT, type MessageKey } from '../i18n';

const COLUMNS: { status: TaskStatus; titleKey: MessageKey }[] = [
  { status: 'todo', titleKey: 'tasks.board.todo' },
  { status: 'running', titleKey: 'common.status.running' },
  { status: 'review', titleKey: 'common.status.review' },
  { status: 'done', titleKey: 'tasks.board.done' },
];

const DRAG_TYPE = 'application/x-hub-task';

/**
 * Kanban (SPEC §12.1 #1) with drag & drop and full new-task dialog (title + description + checklist + ticket import + base branch + model).
 */
export function TasksScreen() {
  const t = useT();
  const tasks = useHub((s) => s.tasks);
  const models = useHub((s) => s.models);
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const defaultModel = useHub((s) => s.defaultModel);
  const openTask = useHub((s) => s.openTask);
  const openTaskId = useHub((s) => s.openTaskId);
  const filters = useFilters();
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  const openSettings = useHub((s) => s.openSettings);
  const ticketImport = useHub((s) => s.ticketImport);
  const importTicket = useHub((s) => s.importTicket);
  const clearTicketImport = useHub((s) => s.clearTicketImport);
  const [over, setOver] = useState<TaskStatus>();
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [checklist, setChecklist] = useState<string[]>([]);
  const [newItem, setNewItem] = useState('');
  const [model, setModel] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [ruleSlugs, setRuleSlugs] = useState<string[]>([]);
  const projectName = useHub((s) => s.projectName);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const appliedSeqRef = useRef<number>(0);
  const mergeRules = (slugs: string[]) => setRuleSlugs((prev) => [...new Set([...prev, ...slugs])]);
  const insertPrompt = (pick: PromptPick) => {
    setDescription((d) => appendPromptText(d, pick.text));
    mergeRules(pick.ruleSlugs);
  };

  const looksLikeTicket = mode === 'live' && isTicketInput(title);
  const myTicketImport = ticketImport && ticketImport.source === 'modal' ? ticketImport : undefined;

  useEffect(() => {
    if (!creating || !myTicketImport || myTicketImport.loading || !myTicketImport.ticket) return;
    if (appliedSeqRef.current === myTicketImport.seq) return;
    appliedSeqRef.current = myTicketImport.seq;
    setTitle(myTicketImport.ticket.title);
    setDescription(myTicketImport.ticket.description);
    if (myTicketImport.ticket.suggestedBranch) setBaseBranch(myTicketImport.ticket.suggestedBranch);
    clearTicketImport();
  }, [creating, myTicketImport, clearTicketImport]);

  const addChecklistItem = () => {
    const clean = newItem.trim();
    if (!clean) return;
    setChecklist((prev) => [...prev, clean]);
    setNewItem('');
  };

  const drop = (taskId: string, status: TaskStatus) => {
    const task = tasks.find((x) => x.id === taskId);
    if (!task || task.status === status || task.status === 'running') return;
    if (status === 'running') {
      if (mode === 'live') send({ c: 'run.start', taskId });
    } else {
      send({ c: 'task.update', taskId, status });
    }
  };

  const createTask = () => {
    const clean = title.trim();
    if (!clean) return;
    // Pressing Enter on a Jira / GitHub / Linear URL imports the ticket first instead of saving the raw URL as title.
    if (mode === 'live' && isTicketUrl(clean)) {
      if (!myTicketImport?.loading) importTicket(clean, 'modal');
      return;
    }
    const items = [...checklist, ...(newItem.trim() ? [newItem.trim()] : [])];
    let fullDesc = description.trim();
    for (const item of items) fullDesc = appendChecklistItem(fullDesc, item);
    send({
      c: 'task.create',
      title: clean,
      ...(fullDesc ? { description: fullDesc } : {}),
      ...(model ? { model } : {}),
      ...(baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
      ...(ruleSlugs.length ? { ruleSlugs } : {}),
    });
    setRuleSlugs([]);
    setTitle('');
    setDescription('');
    setChecklist([]);
    setNewItem('');
    setModel('');
    setBaseBranch('');
    setCreating(false);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        {defaultModel ? (
          <Glass className="flex w-fit items-center gap-3 px-4 py-3">
            <ProviderBadge provider={defaultModel.provider} />
            <div>
              <p className="label-mono">{t('tasks.board.defaultModel')}</p>
              <p className="text-sm text-text">{defaultModel.label}</p>
            </div>
          </Glass>
        ) : (
          <div />
        )}
        <Pill variant="cta" className="h-11 px-5 text-sm" onClick={() => setCreating(true)}>
          <Plus size={16} />
          {t('common.newTask')}
        </Pill>
      </div>

      <div className="grid min-h-0 flex-1 auto-rows-fr grid-cols-2 gap-4 2xl:grid-cols-4">
        {COLUMNS.map((col) => {
          const items = tasks.filter((x) => x.status === col.status && matchesFilters(x, filters));
          return (
            <section
              key={col.status}
              aria-label={t(col.titleKey)}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                setOver(col.status);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(undefined);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOver(undefined);
                const id = e.dataTransfer.getData(DRAG_TYPE);
                if (id) drop(id, col.status);
              }}
              className={cx(
                'glass flex min-h-0 flex-col rounded-[var(--radius-canvas)] p-4 transition-[box-shadow]',
                over === col.status && 'ring-2 ring-cta/50',
              )}
            >
              <header className="flex items-center justify-between pb-3">
                <h2 className="text-[17px] font-light text-text">{t(col.titleKey)}</h2>
                <Count>{items.length}</Count>
              </header>
              <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto">
                {items.map((it) => (
                  <div
                    key={it.id}
                    draggable={it.status !== 'running'}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, it.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    className={cx(it.status !== 'running' && 'cursor-grab active:cursor-grabbing')}
                  >
                    <TaskCard task={it} selected={it.id === openTaskId} onSelect={() => openTask(it.id === openTaskId ? undefined : it.id)} />
                  </div>
                ))}
                {col.status === 'running' && items.length === 0 && mode === 'live' && (
                  <p className="m-auto max-w-[200px] text-center text-xs text-text-muted">{t('tasks.board.dropHint')}</p>
                )}
              </div>
            </section>
          );
        })}
      </div>

      {creating && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('tasks.create.dialogLabel')}
          className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-6"
          onMouseDown={(e) => e.target === e.currentTarget && setCreating(false)}
        >
          <form
            className="flex max-h-[90vh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-[var(--radius-canvas)] border border-line-strong bg-panel-solid p-6 shadow-2xl animate-[menu-in_.11s_ease-out]"
            onSubmit={(e) => {
              e.preventDefault();
              createTask();
            }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-light text-text">{t('common.newTask')}</h2>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={() => setCreating(false)}
                className="grid h-9 w-9 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text"
              >
                <X size={16} />
              </button>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="label-mono">{t('tasks.create.titleLabel')}</span>
              <div className="flex items-center gap-2">
                <input
                  autoFocus
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onPaste={(e) => {
                    if (mode !== 'live') return;
                    const pasted = e.clipboardData.getData('text').trim();
                    if (isTicketUrl(pasted)) importTicket(pasted, 'modal');
                  }}
                  placeholder={t('tasks.create.titlePlaceholder')}
                  className="h-11 min-w-0 flex-1 rounded-[12px] border border-line bg-surface px-3.5 text-sm text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                />
                {looksLikeTicket && (
                  <button
                    type="button"
                    disabled={myTicketImport?.loading}
                    onClick={() => importTicket(title.trim(), 'modal')}
                    className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-[12px] bg-cta px-3.5 text-xs font-medium text-cta-text transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {myTicketImport?.loading ? <Loader2 size={14} className="animate-spin" /> : <Download size={14} />}
                    {t('common.import')}
                  </button>
                )}
              </div>
              {myTicketImport?.error && !myTicketImport.loading && (
                <div className="mt-1 flex items-center justify-between gap-2 rounded-[10px] border border-warning/40 bg-surface px-3 py-2 text-xs text-warning">
                  <span>{describeMsg(myTicketImport.errorMsg, myTicketImport.error)}</span>
                  {myTicketImport.needsSettings && (
                    <button
                      type="button"
                      onClick={() => {
                        setCreating(false);
                        openSettings('integrations');
                      }}
                      className="shrink-0 font-medium text-cta underline"
                    >
                      {t('common.goToSettings')}
                    </button>
                  )}
                </div>
              )}
            </label>
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="label-mono">{t('tasks.create.descLabel')}</span>
                {mode === 'live' && <PromptPickerButton align="right" context={{ tarea: title.trim() || undefined, repo: projectName }} onSelect={insertPrompt} />}
              </div>
              <div className="relative flex flex-col">
              <textarea
                ref={descRef}
                aria-label={t('tasks.create.descLabel')}
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    createTask();
                  }
                }}
                placeholder={t('tasks.create.descPlaceholder')}
                className="rounded-[14px] border border-line bg-surface p-3.5 text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
              />
              {mode === 'live' && (
                <SlashPromptMenu
                  inputRef={descRef}
                  value={description}
                  onChange={setDescription}
                  context={{ tarea: title.trim() || undefined, repo: projectName }}
                  onRules={mergeRules}
                />
              )}
              </div>
            </div>
            {mode === 'live' && <RuleChipsPicker label={t('tasks.create.rulesLabel')} value={ruleSlugs} onChange={setRuleSlugs} showAutoCount />}
            <div className="flex flex-col gap-2">
              <span className="label-mono flex items-center gap-1.5">
                <CheckSquare size={12} />{' '}
                {t('tasks.create.checklistLabel', { count: checklist.length > 0 ? `(${checklist.length})` : t('tasks.create.checklistOptional') })}
              </span>
              {checklist.length > 0 && (
                <ul className="space-y-1.5">
                  {checklist.map((item, idx) => (
                    <li
                      key={`${idx}:${item}`}
                      className="flex items-center gap-2 rounded-[10px] border border-line bg-surface/70 px-3 py-1.5 text-[12.5px] text-text-2"
                    >
                      <span className="h-3.5 w-3.5 shrink-0 rounded-[4px] border border-line-strong" aria-hidden />
                      <span className="min-w-0 flex-1 break-words">{item}</span>
                      <button
                        type="button"
                        aria-label={t('tasks.create.removeSubtask', { item })}
                        onClick={() => setChecklist((prev) => prev.filter((_, i) => i !== idx))}
                        className="rounded-full p-0.5 text-text-muted hover:bg-glass-hover hover:text-danger"
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex items-center gap-2">
                <input
                  value={newItem}
                  onChange={(e) => setNewItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addChecklistItem();
                    }
                  }}
                  placeholder={t('tasks.create.subtaskPlaceholder')}
                  className="h-9 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-3 text-[12.5px] text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!newItem.trim()}
                  onClick={addChecklistItem}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-[10px] border border-line-strong bg-surface-raised px-3 text-xs font-medium text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
                >
                  <Plus size={13} /> {t('tasks.create.add')}
                </button>
              </div>
            </div>
            {branches.length > 0 && (
              <label className="flex flex-col gap-1.5">
                <span className="label-mono flex items-center gap-1.5">
                  <GitBranch size={12} /> {t('tasks.create.baseBranchLabel')}
                </span>
                <input
                  list="modal-branches"
                  value={baseBranch}
                  onChange={(e) => setBaseBranch(e.target.value)}
                  placeholder={t('tasks.create.baseBranchPlaceholder', { branch: currentBranch ?? 'HEAD' })}
                  className="h-11 rounded-full border border-line bg-surface px-4 font-mono text-xs text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                />
                <datalist id="modal-branches">
                  {branches.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
                <span className="text-[11px] text-text-muted">
                  {t('tasks.create.baseBranchHint')}
                </span>
              </label>
            )}
            {models.length > 0 && (
              <label className="flex flex-col gap-1.5">
                <span className="label-mono">{t('tasks.create.modelLabel')}</span>
                <select
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="h-11 rounded-full border border-line bg-surface px-4 text-sm text-text focus:border-cta/60 focus:outline-none"
                >
                  <option value="" className="bg-panel-solid">
                    {t('tasks.create.modelAuto')}
                  </option>
                  {models.map((m) => (
                    <option key={m.model} value={m.model} className="bg-panel-solid">
                      {m.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="flex items-center justify-end gap-2 pt-1">
              <Pill type="button" onClick={() => setCreating(false)}>
                {t('common.cancel')}
              </Pill>
              <Pill type="submit" variant="cta" disabled={!title.trim()}>
                {t('tasks.create.submit')}
              </Pill>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
