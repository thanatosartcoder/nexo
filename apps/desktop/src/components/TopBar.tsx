import { useEffect, useRef, useState } from 'react';
import { AlignLeft, Check, CheckSquare, ChevronDown, Command, Download, FolderKanban, FolderPlus, GitBranch, Loader2, Plus, X } from 'lucide-react';
import { appendChecklistItem, type Provider } from '@hub/shared';
import { color } from '@hub/ui';
import { PromptPickerButton, SlashPromptMenu, appendPromptText } from './PromptPicker';
import { RuleChipsPicker } from './RuleChipsPicker';
import { useHub } from '../state/store';
import { useFilters, type Filters } from '../state/filters';
import { isTicketInput, isTicketUrl } from '../state/ticketInput';
import { ProviderIcon, cx } from './primitives';
import { LanguageBar } from './LanguageBar';
import { QuotasPanel } from './QuotasPanel';
import { chooseProject, inTauri, pickAndAddRepo } from '../state/core';
import { describeMsg, useT } from '../i18n';

type Translate = ReturnType<typeof useT>;

/** Filter definition with labels already translated by whoever builds it; `FilterPill` renders them as-is. */
interface FilterDef<K extends keyof Filters> {
  key: K;
  label: string;
  options: { value: Filters[K]; label: string }[];
}

function filterPills(t: Translate) {
  const all = t('topbar.filters.all');
  const provider: FilterDef<'provider'> = {
    key: 'provider',
    label: t('topbar.filters.provider'),
    options: [
      { value: undefined, label: all },
      { value: 'claude', label: 'Claude' },
      { value: 'gemini', label: 'Gemini' },
    ],
  };
  const level: FilterDef<'level'> = {
    key: 'level',
    label: t('topbar.filters.level'),
    options: [
      { value: undefined, label: all },
      { value: 'low', label: t('topbar.filters.levelLow') },
      { value: 'mid', label: t('topbar.filters.levelMid') },
      { value: 'high', label: t('topbar.filters.levelHigh') },
    ],
  };
  const status: FilterDef<'status'> = {
    key: 'status',
    label: t('topbar.filters.status'),
    options: [
      { value: undefined, label: all },
      { value: 'todo', label: t('common.status.todo') },
      { value: 'running', label: t('common.status.running') },
      { value: 'review', label: t('common.status.review') },
      { value: 'done', label: t('common.status.done') },
    ],
  };
  return [
    <FilterPill key="provider" def={provider} />,
    <FilterPill key="level" def={level} />,
    <FilterPill key="status" def={status} />,
  ];
}

function FilterPill<K extends keyof Filters>({ def }: { def: FilterDef<K> }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const value = useFilters((s) => s[def.key]);
  const setFilter = useFilters((s) => s.set);
  const current = def.options.find((o) => o.value === value);
  const defLabel = def.label;
  const active = value !== undefined;

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'relative inline-flex h-9 items-center gap-1.5 rounded-full border px-4 text-sm transition-colors',
          'after:absolute after:-inset-y-1 after:inset-x-0 after:content-[""]',
          // i18n-ignore: CSS class names, not text
          active ? 'border-cta/60 bg-cta/10 text-text' : 'border-line-strong text-text-2 hover:bg-glass-hover',
        )}
      >
        {active ? current?.label ?? '' : defLabel}
        <ChevronDown size={14} className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <ul
          role="listbox"
          aria-label={defLabel}
          className="absolute left-0 top-[calc(100%+8px)] z-40 min-w-44 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          {def.options.map((o) => (
            <li key={String(o.value ?? 'all')}>
              <button
                type="button"
                role="option"
                aria-selected={o.value === value}
                onClick={() => {
                  setFilter(def.key, o.value);
                  setOpen(false);
                }}
                className={cx(
                  'flex h-11 w-full items-center rounded-[10px] px-3 text-left text-sm',
                  o.value === value ? 'bg-glass-hover text-text' : 'text-text-2 hover:bg-glass-hover',
                )}
              >
                {o.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FlowFilterPill() {
  const t = useT();
  const flows = useHub((s) => s.flows);
  const options: { value: Filters['workflow']; label: string }[] = [
    { value: undefined, label: t('topbar.filters.all') },
    { value: '__any__', label: t('topbar.filters.withFlow') },
    { value: '__none__', label: t('topbar.filters.withoutFlow') },
    ...flows.filter((f) => !f.error).map((f) => ({ value: f.slug, label: f.name })),
  ];
  return <FilterPill def={{ key: 'workflow', label: t('topbar.filters.flow'), options }} />;
}

function QuotaPill({ provider, onOpen, open }: { provider: Provider; onOpen: () => void; open: boolean }) {
  const t = useT();
  const quotas = useHub((s) => s.quotas);
  // The fuller of the 5-hour and weekly windows; a window that reset since its last report is unknown, not zero.
  const windows = quotas.filter((q) => q.provider === provider && q.model === '*' && !q.stale);
  const worst = windows.reduce<(typeof windows)[number] | undefined>((m, q) => (!m || q.usedPct > m.usedPct ? q : m), undefined);
  const known = !!worst;
  const pct = Math.round(worst?.usedPct ?? 0);
  const tone = pct >= 95 ? color.danger : pct >= 80 ? color.warning : 'var(--color-text-2)';
  const name = provider === 'claude' ? 'Claude' : 'Gemini';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-expanded={open}
      aria-haspopup="dialog"
      aria-label={
        known
          ? t(worst?.window === '7d' ? 'topbar.quota.ariaWeek' : 'topbar.quota.ariaSession', { name, pct })
          : t('topbar.quota.ariaUnknown', { name })
      }
      title={known ? undefined : t('topbar.quota.staleHint')}
      className="glass inline-flex h-9 items-center gap-2 rounded-full px-3.5 font-mono text-xs"
    >
      <ProviderIcon provider={provider} size={15} />
      <span className="text-text-2">{name}</span>
      <span style={{ color: known ? tone : 'var(--color-text-muted)' }}>
        {known ? `${pct}%` : '—'}
        {known && worst.window === '7d' && <span className="ml-1 text-text-muted">{t('topbar.quota.weekShort')}</span>}
      </span>
    </button>
  );
}

function NewTaskInput() {
  const t = useT();
  const send = useHub((s) => s.send);
  const mode = useHub((s) => s.mode);
  const openSettings = useHub((s) => s.openSettings);
  const models = useHub((s) => s.models);
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const setPaletteOpen = useHub((s) => s.setPaletteOpen);
  const ticketImport = useHub((s) => s.ticketImport);
  const importTicket = useHub((s) => s.importTicket);
  const clearTicketImport = useHub((s) => s.clearTicketImport);
  const [value, setValue] = useState('');
  const [description, setDescription] = useState('');
  const [checklist, setChecklist] = useState<string[]>([]);
  const [newItem, setNewItem] = useState('');
  const [model, setModel] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [ruleSlugs, setRuleSlugs] = useState<string[]>([]);
  const projectName = useHub((s) => s.projectName);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const mergeRules = (slugs: string[]) => setRuleSlugs((prev) => [...new Set([...prev, ...slugs])]);
  const boxRef = useRef<HTMLDivElement>(null);
  const appliedSeqRef = useRef<number>(0);

  const looksLikeTicket = mode === 'live' && isTicketInput(value);
  const myTicketImport = ticketImport && (!ticketImport.source || ticketImport.source === 'topbar') ? ticketImport : undefined;

  // Apply imported Jira / GitHub / Linear ticket directly into the expanded form.
  useEffect(() => {
    if (!myTicketImport || myTicketImport.loading || !myTicketImport.ticket) return;
    if (appliedSeqRef.current === myTicketImport.seq) return;
    appliedSeqRef.current = myTicketImport.seq;
    setValue(myTicketImport.ticket.title);
    setDescription(myTicketImport.ticket.description);
    if (myTicketImport.ticket.suggestedBranch) setBaseBranch(myTicketImport.ticket.suggestedBranch);
    setExpanded(true);
    clearTicketImport();
  }, [myTicketImport, clearTicketImport]);

  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setExpanded(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setExpanded(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const addChecklistItem = () => {
    const clean = newItem.trim();
    if (!clean) return;
    setChecklist((prev) => [...prev, clean]);
    setNewItem('');
  };

  const submit = () => {
    const title = value.trim();
    if (!title) return;
    // Pressing Enter on a pasted Jira / GitHub / Linear link imports it instead of creating a raw URL task.
    if (mode === 'live' && isTicketInput(title)) {
      if (!myTicketImport?.loading) {
        setExpanded(true);
        importTicket(title, 'topbar');
      }
      return;
    }
    const items = [...checklist, ...(newItem.trim() ? [newItem.trim()] : [])];
    let fullDesc = description.trim();
    for (const item of items) fullDesc = appendChecklistItem(fullDesc, item);
    send({
      c: 'task.create',
      title,
      ...(fullDesc ? { description: fullDesc } : {}),
      ...(model ? { model } : {}),
      ...(baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
      ...(ruleSlugs.length ? { ruleSlugs } : {}),
    });
    setRuleSlugs([]);
    setValue('');
    setDescription('');
    setChecklist([]);
    setNewItem('');
    setModel('');
    setBaseBranch('');
    setExpanded(false);
  };

  return (
    // Shrinks down to 140 px so the top bar fits the 1200 px minimum window without pushing the quota pills off-screen.
    <div ref={boxRef} className="relative" style={{ flex: '0 1 340px', minWidth: 140 }}>
      <form
        className="glass flex h-10 w-full items-center gap-2 rounded-full px-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label htmlFor="new-task" className="sr-only">
          {t('common.newTask')}
        </label>
        <input
          id="new-task"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onPaste={(e) => {
            if (mode !== 'live') return;
            const pasted = e.clipboardData.getData('text').trim();
            if (isTicketUrl(pasted)) {
              setExpanded(true);
              importTicket(pasted, 'topbar');
            }
          }}
          placeholder={t('topbar.newTask.placeholder')}
          className="min-w-0 flex-1 bg-transparent font-mono text-[13px] text-text placeholder:text-text-muted focus:outline-none"
        />
        {looksLikeTicket && (
          <button
            type="button"
            disabled={myTicketImport?.loading}
            onClick={() => {
              setExpanded(true);
              importTicket(value.trim(), 'topbar');
            }}
            title={t('topbar.newTask.importTitle')}
            className="inline-flex h-6 shrink-0 items-center gap-1 rounded-full bg-cta px-2.5 text-[11px] font-medium text-cta-text transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {myTicketImport?.loading ? <Loader2 size={11} className="animate-spin" /> : <Download size={11} />}
            {t('common.import')}
          </button>
        )}
        <button
          type="button"
          onClick={() => setExpanded((o) => !o)}
          aria-expanded={expanded}
          title={t('topbar.newTask.expandTitle')}
          className={cx(
            'inline-flex h-6 w-6 items-center justify-center rounded-md border transition-colors',
            expanded || description.trim()
              ? 'border-cta/60 bg-cta/15 text-text'
              : 'border-line text-text-muted hover:border-line-strong hover:text-text',
          )}
        >
          <AlignLeft size={12} />
        </button>
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          title={t('topbar.newTask.paletteTitle')}
          className="inline-flex items-center gap-0.5 rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-text-muted transition-colors hover:border-line-strong hover:text-text"
        >
          <Command size={11} />K
        </button>
      </form>
      {expanded && (
        <div
          role="dialog"
          aria-label={t('topbar.newTask.detailsLabel')}
          className="absolute right-0 top-[calc(100%+8px)] z-50 flex w-[420px] flex-col gap-3 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <div className="flex items-center justify-between">
            <span className="label-mono">{t('topbar.newTask.detailsHeader')}</span>
            <button
              type="button"
              aria-label={t('common.close')}
              onClick={() => setExpanded(false)}
              className="rounded-full p-1 text-text-muted hover:bg-glass-hover hover:text-text"
            >
              <X size={14} />
            </button>
          </div>
          {myTicketImport?.loading && (
            <div className="flex items-center gap-2 rounded-[10px] border border-cta/30 bg-surface px-3 py-2 text-xs text-text-2">
              <Loader2 size={13} className="shrink-0 animate-spin text-cta" />
              <span>{t('topbar.newTask.importing')}</span>
            </div>
          )}
          {myTicketImport?.error && !myTicketImport.loading && (
            <div className="flex items-start justify-between gap-2 rounded-[10px] border border-warning/40 bg-surface px-3 py-2 text-xs text-warning">
              <span className="leading-relaxed">{describeMsg(myTicketImport.errorMsg, myTicketImport.error)}</span>
              {myTicketImport.needsSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setExpanded(false);
                    openSettings('integrations');
                  }}
                  className="shrink-0 font-medium text-cta underline"
                >
                  {t('common.goToSettings')}
                </button>
              )}
            </div>
          )}
          <input
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onPaste={(e) => {
              if (mode !== 'live') return;
              const pasted = e.clipboardData.getData('text').trim();
              if (isTicketUrl(pasted)) importTicket(pasted, 'topbar');
            }}
            placeholder={t('topbar.newTask.titlePlaceholder')}
            className="h-10 rounded-[12px] border border-line bg-surface px-3 text-sm text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
          />
          <div className="relative flex flex-col">
          <textarea
            ref={descRef}
            aria-label={t('topbar.newTask.descLabel')}
            autoFocus={Boolean(value.trim())}
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            placeholder={t('topbar.newTask.descPlaceholder')}
            className="rounded-[12px] border border-line bg-surface p-3 text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
          />
          {mode === 'live' && (
            <SlashPromptMenu
              inputRef={descRef}
              value={description}
              onChange={setDescription}
              context={{ tarea: value.trim() || undefined, repo: projectName }}
              onRules={mergeRules}
            />
          )}
          </div>
          {mode === 'live' && (
            <div className="flex items-start justify-between gap-2">
              <RuleChipsPicker value={ruleSlugs} onChange={setRuleSlugs} showAutoCount />
              <PromptPickerButton
                align="right"
                context={{ tarea: value.trim() || undefined, repo: projectName }}
                onSelect={(pick) => {
                  setDescription((d) => appendPromptText(d, pick.text));
                  mergeRules(pick.ruleSlugs);
                }}
              />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <span className="label-mono inline-flex items-center gap-1.5">
              <CheckSquare size={11} />{' '}
              {checklist.length > 0 ? t('topbar.newTask.subtasksCount', { n: checklist.length }) : t('topbar.newTask.subtasks')}
            </span>
            {checklist.length > 0 && (
              <ul className="max-h-28 space-y-1 overflow-y-auto">
                {checklist.map((item, idx) => (
                  <li key={`${idx}:${item}`} className="flex items-center gap-2 rounded-[8px] border border-line bg-surface/70 px-2.5 py-1 text-xs text-text-2">
                    <span className="h-3 w-3 shrink-0 rounded-[3px] border border-line-strong" aria-hidden />
                    <span className="min-w-0 flex-1 truncate">{item}</span>
                    <button
                      type="button"
                      aria-label={t('topbar.newTask.removeSubtask', { item })}
                      onClick={() => setChecklist((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-text-muted hover:text-danger"
                    >
                      <X size={12} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center gap-1.5">
              <input
                value={newItem}
                onChange={(e) => setNewItem(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addChecklistItem();
                  }
                }}
                placeholder={t('topbar.newTask.addSubtaskPlaceholder')}
                className="h-8 min-w-0 flex-1 rounded-[10px] border border-line bg-surface px-2.5 text-xs text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
              />
              <button
                type="button"
                disabled={!newItem.trim()}
                onClick={addChecklistItem}
                aria-label={t('topbar.newTask.addSubtask')}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-[10px] border border-line-strong bg-surface-raised text-text hover:bg-glass-hover disabled:opacity-40"
              >
                <Plus size={13} />
              </button>
            </div>
          </div>
          {branches.length > 0 && (
            <label className="flex items-center gap-2">
              <GitBranch size={13} className="shrink-0 text-text-muted" />
              <input
                list="topbar-branches"
                aria-label={t('topbar.newTask.baseBranchLabel')}
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                placeholder={t('topbar.newTask.baseBranchPlaceholder', { branch: currentBranch ?? 'HEAD' })}
                className="h-9 min-w-0 flex-1 rounded-full border border-line bg-surface px-3 font-mono text-xs text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-cta/60"
              />
              <datalist id="topbar-branches">
                {branches.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </label>
          )}
          <div className="flex items-center gap-2">
            {models.length > 0 && (
              <select
                aria-label={t('topbar.newTask.modelLabel')}
                value={model}
                onChange={(e) => setModel(e.target.value)}
                className="h-9 min-w-0 flex-1 rounded-full border border-line bg-surface px-3 text-xs text-text focus:outline-none"
              >
                <option value="" className="bg-panel-solid">
                  {t('topbar.newTask.modelAuto')}
                </option>
                {models.map((m) => (
                  <option key={m.model} value={m.model} className="bg-panel-solid">
                    {m.label}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              disabled={!value.trim()}
              onClick={submit}
              className="h-9 shrink-0 rounded-full bg-cta px-4 text-xs font-medium text-cta-text transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              {t('topbar.newTask.create')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const QUICK_PROFILE_COLORS = ['#7DB38E', '#7B9BD1', '#D9895B', '#EBC77A', '#C38CEB', '#E0795A'];

function RepoSwitcher() {
  const t = useT();
  const projectName = useHub((s) => s.projectName);
  const repos = useHub((s) => s.repos);
  const profiles = useHub((s) => s.profiles);
  const repoLanguages = useHub((s) => s.repoLanguages);
  const mode = useHub((s) => s.mode);
  const send = useHub((s) => s.send);
  const openSettings = useHub((s) => s.openSettings);
  const [open, setOpen] = useState(false);
  const [addingPath, setAddingPath] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [profileFilter, setProfileFilter] = useState<string>('all');
  const [creatingProfile, setCreatingProfile] = useState(false);
  const [profName, setProfName] = useState('');
  const [profColor, setProfColor] = useState(QUICK_PROFILE_COLORS[0]!);
  const [profRepos, setProfRepos] = useState<string[]>([]);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);

  const handleAdd = async () => {
    if (inTauri()) {
      setOpen(false);
      if (mode === 'live') {
        await pickAndAddRepo(send);
      } else {
        await chooseProject().catch(() => undefined);
      }
      return;
    }
    setAddingPath(true);
  };

  const shortenPath = (p: string) => p.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');

  const activeRepo = repos.find((r) => r.active);
  const hasProfiles = profiles.length > 0 || repos.some((r) => r.profileName);
  const visibleRepos = profileFilter === 'all' ? repos : repos.filter((r) => (r.profileId ?? '__none__') === profileFilter);
  const groupedRepos = (() => {
    if (!hasProfiles) return [{ label: undefined as string | undefined, color: undefined as string | undefined, items: visibleRepos }];
    const map = new Map<string, { label: string; color?: string; items: typeof repos }>();
    const ungrouped: typeof repos = [];
    for (const r of visibleRepos) {
      if (r.profileName) {
        const cur = map.get(r.profileName) ?? { label: r.profileName, color: r.profileColor, items: [] };
        cur.items.push(r);
        map.set(r.profileName, cur);
      } else {
        ungrouped.push(r);
      }
    }
    const groups = [...map.values()];
    if (ungrouped.length) groups.push({ label: t('topbar.repo.noProfile'), color: undefined, items: ungrouped });
    return groups;
  })();

  const saveQuickProfile = () => {
    const name = profName.trim();
    if (!name) return;
    send({ c: 'workspace.saveProfile', profile: { name, color: profColor, repos: profRepos } });
    setProfName('');
    setProfRepos([]);
    setCreatingProfile(false);
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('topbar.repo.switchTitle')}
        onClick={() => {
          setOpen((o) => !o);
          setAddingPath(false);
          setCreatingProfile(false);
        }}
        className="inline-flex h-11 items-center gap-2 rounded-full pr-3 text-[15px] font-medium text-text hover:text-white"
      >
        {activeRepo?.profileColor && (
          <span className="h-2 w-2 rounded-full" style={{ background: activeRepo.profileColor }} aria-hidden />
        )}
        <span>{projectName || '…'}</span>
        {activeRepo?.profileName && (
          <span className="rounded-full border border-line bg-glass px-2 py-0.5 font-mono text-[10px] text-text-muted">
            {activeRepo.profileName}
          </span>
        )}
        {repos.length > 1 && (
          <span className="rounded-full border border-line-strong bg-glass px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
            {repos.length}
          </span>
        )}
        <ChevronDown size={15} className={cx('text-text-muted transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('topbar.repo.menuLabel')}
          className="absolute left-0 top-[calc(100%+6px)] z-50 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-1.5 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <div className="flex items-center justify-between px-3 py-1.5">
            <span className="font-mono text-[10px] uppercase tracking-wider text-text-muted">
              {t('topbar.repo.workspaceHeader')}
            </span>
            {mode === 'live' && (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  openSettings('workspaces');
                }}
                className="font-mono text-[10px] text-text-muted hover:text-text"
              >
                {t('topbar.repo.profiles')}
              </button>
            )}
          </div>
          {repoLanguages.length > 0 && (
            <div className="mx-1.5 mb-1.5 rounded-[10px] border border-line bg-surface/60 px-2.5 py-2">
              <LanguageBar languages={repoLanguages} compact />
            </div>
          )}
          {profiles.length > 0 && (
            <div className="mx-1.5 mb-1.5 flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => setProfileFilter('all')}
                className={cx(
                  'h-6 rounded-full border px-2.5 font-mono text-[10px] transition-colors',
                  profileFilter === 'all' ? 'border-cta/60 bg-cta/15 text-text' : 'border-line text-text-muted hover:text-text',
                )}
              >
                {t('topbar.filters.all')}
              </button>
              {profiles.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setProfileFilter(p.id)}
                  className={cx(
                    'inline-flex h-6 items-center gap-1 rounded-full border px-2.5 font-mono text-[10px] transition-colors',
                    profileFilter === p.id ? 'border-cta/60 bg-cta/15 text-text' : 'border-line text-text-muted hover:text-text',
                  )}
                >
                  {p.color && <span className="h-1.5 w-1.5 rounded-full" style={{ background: p.color }} />}
                  {p.name}
                </button>
              ))}
            </div>
          )}
          {repos.length > 0 ? (
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {groupedRepos.map((grp, gi) => (
                <div key={grp.label ?? gi}>
                  {grp.label && (
                    <div className="flex items-center gap-1.5 px-3 pb-1 pt-1 font-mono text-[10px] uppercase tracking-wider text-text-muted">
                      {grp.color && <span className="h-1.5 w-1.5 rounded-full" style={{ background: grp.color }} />}
                      <span>{grp.label}</span>
                    </div>
                  )}
                  <ul className="space-y-0.5">
                    {grp.items.map((r) => (
                      <li key={r.path} className="group flex items-center gap-1">
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            if (!r.active) send({ c: 'workspace.switchRepo', path: r.path });
                            setOpen(false);
                          }}
                          className={cx(
                            'flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-3 py-2 text-left transition-colors',
                            // i18n-ignore: CSS class names, not text
                            r.active ? 'bg-cta/12 text-text' : 'text-text-2 hover:bg-glass-hover hover:text-text',
                          )}
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
                            {r.active ? <Check size={14} className="text-cta" /> : null}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{r.name}</span>
                            <span className="block truncate font-mono text-[11px] text-text-muted">{shortenPath(r.path)}</span>
                          </span>
                          {!!r.runningCount && (
                            <span
                              className="shrink-0 rounded-full bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300"
                              title={t('topbar.repo.runningTitle', { n: r.runningCount })}
                            >
                              {r.runningCount}
                            </span>
                          )}
                        </button>
                        {repos.length > 1 && !r.runningCount && (
                          <button
                            type="button"
                            title={t('topbar.repo.removeTitle', { name: r.name })}
                            aria-label={t('topbar.repo.removeAria', { name: r.name })}
                            onClick={(e) => {
                              e.stopPropagation();
                              send({ c: 'workspace.removeRepo', path: r.path });
                            }}
                            className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-muted opacity-0 transition-opacity hover:bg-glass-hover hover:text-danger group-hover:opacity-100"
                          >
                            <X size={13} />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3 py-2 text-xs text-text-muted">{projectName || t('topbar.repo.noRepo')}</div>
          )}

          {mode === 'live' && (
            <>
              <div className="my-1.5 h-px bg-line" />
              {creatingProfile ? (
                <div className="space-y-2 rounded-[12px] border border-line bg-surface/80 p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="label-mono">{t('topbar.repo.newProfile')}</span>
                    <button type="button" onClick={() => setCreatingProfile(false)} className="text-text-muted hover:text-text">
                      <X size={12} />
                    </button>
                  </div>
                  <input
                    autoFocus
                    value={profName}
                    onChange={(e) => setProfName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && saveQuickProfile()}
                    placeholder={t('topbar.repo.profilePlaceholder')}
                    className="h-8 w-full rounded-lg border border-line bg-bg-deep px-2.5 text-xs text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                  />
                  <div className="flex items-center gap-1.5">
                    {QUICK_PROFILE_COLORS.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={t('topbar.repo.colorAria', { color: c })}
                        onClick={() => setProfColor(c)}
                        className={cx('h-4 w-4 rounded-full', profColor === c && 'ring-2 ring-cta')}
                        style={{ background: c }}
                      />
                    ))}
                  </div>
                  {repos.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {repos.map((r) => {
                        const sel = profRepos.includes(r.path);
                        return (
                          <button
                            key={r.path}
                            type="button"
                            onClick={() =>
                              setProfRepos((prev) => (sel ? prev.filter((x) => x !== r.path) : [...prev, r.path]))
                            }
                            className={cx(
                              'h-6 rounded-full border px-2 font-mono text-[10px] transition-colors',
                              // i18n-ignore: CSS class names, not text
                              sel ? 'border-cta/60 bg-cta/15 text-text' : 'border-line text-text-muted hover:text-text',
                            )}
                          >
                            {r.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        openSettings('workspaces');
                      }}
                      className="text-[11px] text-text-muted hover:text-text"
                    >
                      {t('topbar.repo.moreOptions')}
                    </button>
                    <button
                      type="button"
                      disabled={!profName.trim()}
                      onClick={saveQuickProfile}
                      className="h-7 rounded-full bg-cta px-3 text-[11px] font-medium text-cta-text hover:opacity-90 disabled:opacity-40"
                    >
                      {t('common.save')}
                    </button>
                  </div>
                </div>
              ) : addingPath ? (
                <form
                  className="flex items-center gap-1.5 p-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const p = manualPath.trim();
                    if (!p) return;
                    send({ c: 'workspace.addRepo', path: p });
                    setManualPath('');
                    setAddingPath(false);
                    setOpen(false);
                  }}
                >
                  <input
                    autoFocus
                    value={manualPath}
                    onChange={(e) => setManualPath(e.target.value)}
                    placeholder={t('topbar.repo.pathPlaceholder')}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-line-strong bg-surface px-2.5 font-mono text-xs text-text placeholder:text-text-muted focus:border-cta focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="h-8 shrink-0 rounded-lg bg-cta px-2.5 text-xs font-medium text-black hover:opacity-90"
                  >
                    {t('topbar.repo.open')}
                  </button>
                </form>
              ) : (
                <div className="space-y-0.5">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleAdd()}
                    className="flex h-9 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
                  >
                    <FolderPlus size={14} className="text-cta" />
                    {t('topbar.repo.addRepo')}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setProfColor(QUICK_PROFILE_COLORS[profiles.length % QUICK_PROFILE_COLORS.length]!);
                      setProfRepos(activeRepo ? [activeRepo.path] : []);
                      setCreatingProfile(true);
                    }}
                    className="flex h-9 w-full items-center gap-2 rounded-[10px] px-3 text-left text-sm text-text-2 transition-colors hover:bg-glass-hover hover:text-text"
                  >
                    <FolderKanban size={14} className="text-gold" />
                    {t('topbar.repo.createProfile')}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function QuotaMenu() {
  const t = useT();
  const setSection = useHub((s) => s.setSection);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close the popover on outside click or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="relative flex items-center gap-2" ref={ref}>
      <QuotaPill provider="gemini" open={open} onOpen={() => setOpen((o) => !o)} />
      <QuotaPill provider="claude" open={open} onOpen={() => setOpen((o) => !o)} />
      {open && (
        <div
          role="dialog"
          aria-label={t('topbar.quotaMenu.title')}
          className="absolute right-0 top-12 z-40 w-[380px] rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]"
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[15px] font-medium text-text">{t('topbar.quotaMenu.title')}</h2>
            <button
              type="button"
              className="label-mono rounded-full px-2 py-1 hover:text-text"
              onClick={() => {
                setOpen(false);
                setSection('quotas');
              }}
            >
              {t('topbar.quotaMenu.viewAll')}
            </button>
          </div>
          <QuotasPanel />
        </div>
      )}
    </div>
  );
}

export function TopBar() {
  const t = useT();
  const mode = useHub((s) => s.mode);
  const connected = useHub((s) => s.connected);
  return (
    <header className="flex h-[72px] shrink-0 items-center gap-2 pr-5 pt-2" data-tauri-drag-region>
      <RepoSwitcher />
      <div className="mx-2 h-5 w-px bg-line-strong" aria-hidden />
      <div className="flex items-center gap-2">
        {filterPills(t)}
        <FlowFilterPill />
      </div>
      <div className="flex-1" data-tauri-drag-region />
      {mode === 'simulated' && connected === 'in-process' && (
        <span className="label-mono rounded-full border border-warning/40 px-3 py-1.5 !text-warning" title={t('topbar.simulatedTitle')}>
          {t('topbar.simulated')}
        </span>
      )}
      <NewTaskInput />
      <QuotaMenu />
    </header>
  );
}
