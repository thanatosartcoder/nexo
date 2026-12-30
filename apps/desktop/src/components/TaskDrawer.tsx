import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ArrowRightLeft, Check, CheckSquare, Clock, Code2, Copy, ExternalLink, GitBranch, GitCompare, GitPullRequestCreate, LayoutGrid, Loader2, Maximize2, Minimize2, Minus, Pause, Pencil, Play, Plus, Route, Square, Swords, Terminal as TerminalIcon, X } from 'lucide-react';
import { appendChecklistItem, parseChecklist, toggleChecklistItem, type HubCommand, type ModelRef, type ReviewDraft, type Run, type Task } from '@hub/shared';
import { color, providerColor } from '@hub/ui';
import { openWorktree } from '../state/openWorktree';
import { hasCredentials, testUrlPatch } from '../state/browserAddress';
import { useHub } from '../state/store';
import { flowHoldKey, useSendHold } from '../state/sendHold';
import { DRAWER_MIN_LEFT, clampDrawerX, drawerAtRight, escapeAction, modeOnOpen, readDrawerLayout, writeDrawerLayout, type DrawerLayout } from '../state/drawerLayout';
import { MarkdownView } from './MarkdownView';
import { Pill, ProviderBadge, Toggle, cx } from './primitives';
import { BrowserLoginCard } from './BrowserLoginCard';
import { BrowserReportCard } from './BrowserReportCard';
import { CheckpointCard } from './CheckpointCard';
import { PublishCard } from './PublishCard';
import { PromptPickerButton, SlashPromptMenu, appendPromptText, type PromptContext } from './PromptPicker';
import { RuleChipsPicker } from './RuleChipsPicker';
import { StatusBadge } from './TaskCard';
import { AgentOutput, OutputToggle, useRawOutput, type OutputProps } from './AgentOutput';
import { ConsoleOverlay } from './ConsoleOverlay';
import { WorktreeTerminal } from './WorktreeTerminal';
import { quotaBlock, whenShort } from '../state/quotaBlock';
import { stepLabel } from '../state/flowDraft';
import { routeLine } from '../state/priorityChain';
import { describeMsg, useT } from '../i18n';

type Translate = ReturnType<typeof useT>;

const EMPTY: string[] = [];

function fmtTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

function duration(run: Run, now: number, t: Translate): string {
  const end = run.endedAt ? Date.parse(run.endedAt) : now;
  const s = Math.max(0, Math.round((end - Date.parse(run.startedAt)) / 1000));
  return s >= 60 ? t('common.duration.minSec', { min: Math.floor(s / 60), sec: s % 60 }) : t('common.duration.sec', { sec: s });
}

function ModelSelect({
  value,
  onChange,
  models,
  label,
  auto,
}: {
  value: string;
  onChange: (v: string) => void;
  models: ModelRef[];
  label: string;
  /** Label of the "router decides" option (value ''). */
  auto?: string;
}) {
  return (
    <label className="flex min-w-0 flex-1 flex-col gap-1">
      <span className="label-mono">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="glass h-11 rounded-full px-4 text-sm text-text focus:outline-none"
      >
        {auto && (
          <option value="" className="bg-panel-solid">
            {auto}
          </option>
        )}
        {models.map((m) => (
          <option key={m.model} value={m.model} className="bg-panel-solid">
            {m.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="label-mono">{label}</p>
      <p className="mt-0.5 font-mono text-[15px] text-text">{value}</p>
    </div>
  );
}

/** "Aplicar flujo" (SPEC §9.3), or the progress of the flow the task is in. */
export function FlowSection({ taskId, busy }: { taskId: string; busy: boolean }) {
  const t = useT();
  const flows = useHub((s) => s.flows);
  const wf = useHub((s) => s.workflows.find((w) => w.taskId === taskId && (w.status === 'running' || w.status === 'paused' || w.status === 'waiting_approval')));
  const live = useHub((s) => s.mode === 'live');
  const send = useHub((s) => s.send);
  const setSection = useHub((s) => s.setSection);
  const usable = flows.filter((f) => !f.error);
  const [slug, setSlug] = useState('');
  const [note, setNote] = useState('');
  const [supervised, setSupervised] = useState(true);
  const { held, hold } = useSendHold(flowHoldKey(wf));
  const act = (cmd: HubCommand) => {
    hold();
    send(cmd);
  };
  useEffect(() => {
    if (!slug && usable[0]) setSlug(usable[0].slug);
  }, [usable.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (wf) {
    return (
      <div className="rounded-[16px] border border-line p-3">
        <div className="flex items-center gap-2">
          <Route size={14} className="text-text-muted" />
          <button type="button" onClick={() => setSection('canvas')} className="min-w-0 flex-1 truncate text-left text-[13px] text-text underline-offset-4 hover:underline">
            {t('tasks.flow.stepOf', { name: wf.name, step: (wf.step ?? 0) + 1, total: wf.steps.length })}
          </button>
          <span className="font-mono text-[11px] text-text-muted">
            {fmtTokens(wf.tokens ?? 0)}
            {wf.budget ? ` / ${fmtTokens(wf.budget)}` : ''}
          </span>
        </div>
        <ol className="mt-2 flex gap-1" aria-label={t('tasks.flow.stepsAria')}>
          {wf.steps.map((s, i) => (
            <li
              key={i}
              title={s.model ? `${stepLabel(s)} · ${s.model.label}` : stepLabel(s)}
              className={cx(
                'h-1.5 flex-1 rounded-full',
                s.state === 'done'
                  ? 'bg-gemini'
                  : s.state === 'active'
                    ? 'animate-pulse bg-text'
                    : s.state === 'paused' || s.state === 'waiting_approval'
                      ? 'bg-warning'
                      : s.state === 'failed'
                        ? 'bg-danger'
                        : 'bg-surface-raised',
              )}
            />
          ))}
        </ol>
        {wf.note && <p className="mt-2 text-[12px] text-warning">{describeMsg(wf.noteMsg, wf.note)}</p>}
        {wf.status === 'waiting_approval' && wf.publish ? (
          <PublishCard taskId={taskId} live={live} />
        ) : wf.status === 'waiting_approval' && wf.id && wf.browserLogin ? (
          <BrowserLoginCard wf={wf as typeof wf & { browserLogin: NonNullable<typeof wf.browserLogin> }} live={live} />
        ) : wf.status === 'waiting_approval' && wf.id && wf.checkpoint ? (
          <CheckpointCard wf={wf as typeof wf & { checkpoint: NonNullable<typeof wf.checkpoint> }} live={live} />
        ) : wf.status === 'waiting_approval' && wf.id ? (
          <div className="mt-2.5 flex flex-col gap-2">
            <input
              aria-label={t('common.approvalNoteAria')}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('tasks.flow.approvalNotePlaceholder')}
              className="glass h-9 w-full rounded-full px-3 text-[12.5px] text-text placeholder:text-text-muted focus:outline-none"
            />
            <div className="flex gap-2">
              <Pill
                variant="cta"
                className="h-10 flex-1 text-[13px]"
                disabled={!live || held}
                onClick={() => {
                  act({ c: 'workflow.approve', workflowRunId: wf.id!, ...(note.trim() ? { note: note.trim() } : {}) });
                  setNote('');
                }}
              >
                {t('common.approve')}
              </Pill>
              <Pill
                variant="warning"
                className="h-10 flex-1 text-[13px]"
                disabled={!live || held || !note.trim() || (wf.step ?? 0) === 0}
                onClick={() => {
                  act({ c: 'workflow.reject', workflowRunId: wf.id!, note: note.trim() });
                  setNote('');
                }}
              >
                {t('common.requestChanges')}
              </Pill>
              <Pill className="h-10 text-[13px]" disabled={!live || held} onClick={() => act({ c: 'workflow.cancel', taskId })}>
                {t('common.cancel')}
              </Pill>
            </div>
          </div>
        ) : (
          <div className="mt-2.5 flex gap-2">
            {wf.status === 'running' ? (
              <Pill className="h-10 flex-1 text-[13px]" disabled={!live || held} onClick={() => act({ c: 'workflow.pause', taskId })}>
                <Pause size={13} /> {t('tasks.flow.pause')}
              </Pill>
            ) : (
              <Pill variant="cta" className="h-10 flex-1 text-[13px]" disabled={!live || held} onClick={() => act({ c: 'workflow.resume', taskId })}>
                <Play size={13} /> {t('tasks.flow.resume')}
              </Pill>
            )}
            <Pill className="h-10 text-[13px]" disabled={!live || held} onClick={() => act({ c: 'workflow.cancel', taskId })}>
              {t('common.cancel')}
            </Pill>
          </div>
        )}
      </div>
    );
  }
  if (busy) return null;
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-end gap-2">
        <label className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="label-mono">{t('tasks.flow.apply')}</span>
          <select value={slug} onChange={(e) => setSlug(e.target.value)} className="glass h-11 rounded-full px-4 text-sm text-text focus:outline-none">
            {usable.map((f) => (
              <option key={f.slug} value={f.slug} className="bg-panel-solid">
                {t('tasks.flow.option', { name: f.name, steps: f.steps, tokens: fmtTokens(f.estimate) })}
              </option>
            ))}
          </select>
        </label>
        <Pill disabled={!live || held || !slug} onClick={() => act({ c: 'flow.apply', taskId, slug, supervised })}>
          {held ? <Loader2 size={14} className="animate-spin" /> : <Route size={14} />} {t('tasks.flow.applyButton')}
        </Pill>
      </div>
      <div title={t('tasks.flow.supervisedHint')}>
        <Toggle checked={supervised} label={t('tasks.flow.supervised')} onChange={setSupervised} disabled={!live} />
      </div>
    </div>
  );
}

/** The publish card outside a flow, from any task that already ran. */
function PublishSection({ taskId, live }: { taskId: string; live: boolean }) {
  const t = useT();
  const inFlow = useHub((s) => s.workflows.some((w) => w.taskId === taskId && (w.status === 'running' || w.status === 'paused' || w.status === 'waiting_approval')));
  // Still open after an agent fixed a hook error, which hides this section while it runs.
  const [open, setOpen] = useState(() => !!useHub.getState().publish[taskId]);
  if (inFlow) return null;
  if (open) return <PublishCard taskId={taskId} live={live} onClose={() => setOpen(false)} />;
  return (
    <Pill disabled={!live} onClick={() => setOpen(true)}>
      <GitPullRequestCreate size={14} /> {t('tasks.publish.open')}
    </Pill>
  );
}

/** Previous tasks that look like this one; start from their handoff (Plan 2, Fase 5.3). */
function SimilarWorkBox({ taskId, live }: { taskId: string; live: boolean }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const matches = useHub((s) => s.similar[taskId]);
  useEffect(() => {
    if (live) send({ c: 'task.similar', taskId });
  }, [taskId, live, send]);
  if (!matches?.length) return null;
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-line bg-[rgb(255_255_255/0.03)] p-3.5">
      <p className="label-mono">{t('tasks.similar.title')}</p>
      {matches.map((m) => (
        <div key={m.taskId} className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <button type="button" onClick={() => openTask(m.taskId)} className="block max-w-full truncate text-left text-[13px] text-text hover:underline" title={m.title}>
              {m.title}
            </button>
            <p className="truncate text-[11.5px] text-text-muted" title={m.summary}>
              {m.summary ?? t('tasks.similar.noHandoff')} · {m.status === 'done' ? t('tasks.similar.merged') : t('tasks.similar.inReview')}
            </p>
          </div>
          {m.handoffId && (
            <Pill disabled={!live} title={t('tasks.similar.startFromTitle')} onClick={() => send({ c: 'run.start', taskId, reuseFrom: m.taskId })}>
              {t('tasks.similar.startFrom')}
            </Pill>
          )}
        </div>
      ))}
    </div>
  );
}

/** Wait for quota instead of switching model (ADR-0017). */
function QueueRow({ taskId, queued, block, label, live }: { taskId: string; queued: boolean; block?: { reason: 'weekly' | 'session'; until?: string }; label: string; live: boolean }) {
  const t = useT();
  const send = useHub((s) => s.send);
  if (!queued && !block) return null;
  return (
    <div className="flex items-center gap-3 rounded-[14px] border border-line bg-[rgb(255_255_255/0.03)] px-3.5 py-2.5 text-[12.5px]">
      <Clock size={15} className="shrink-0 text-gold" />
      <p className="flex-1 text-text-2">
        {queued
          ? block?.until
            ? t('tasks.queue.waitingUntil', { label, when: whenShort(block.until) })
            : t('tasks.queue.waiting', { label })
          : t(block!.reason === 'weekly' ? 'tasks.queue.blockedWeekly' : 'tasks.queue.blockedSession', { label, when: whenShort(block!.until) })}
      </p>
      <Pill disabled={!live} onClick={() => send({ c: 'run.queue', taskId, queued: !queued })}>
        {queued ? t('tasks.queue.stopWaiting') : t('tasks.queue.wait')}
      </Pill>
    </div>
  );
}

/** Local PR review draft (Fase 7.5): formatted for copy/paste, never posted to GitHub. */
function ReviewDraftCard({ draft }: { draft: ReviewDraft }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copyAll = () => {
    const lines = [draft.summary];
    if (draft.comments.length) {
      lines.push('', ...draft.comments.map((c) => `- **\`${c.path}:${c.line}\`**: ${c.body}`));
    }
    void navigator.clipboard?.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-[16px] border border-line bg-[rgb(255_255_255/0.03)] p-3.5 text-[12.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="label-mono">{draft.prNumber ? t('tasks.review.titleWithPr', { number: draft.prNumber }) : t('tasks.review.title')}</span>
        <div className="flex items-center gap-1.5">
          {draft.prUrl && (
            <a
              href={draft.prUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-8 items-center gap-1 rounded-full border border-line px-2.5 text-[11.5px] text-text-2 transition-colors hover:border-line-strong hover:text-text"
            >
              <ExternalLink size={12} /> {t('tasks.review.openPr')}
            </a>
          )}
          <Pill className="h-8 px-2.5 text-[11.5px]" onClick={copyAll}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? t('common.copied') : t('tasks.review.copyAll')}
          </Pill>
        </div>
      </div>
      <MarkdownView content={draft.summary} compact />
      {draft.comments.length > 0 && (
        <ul className="space-y-1.5 border-t border-line pt-2">
          {draft.comments.map((c, i) => (
            <li key={i} className="rounded-[10px] border border-line/70 px-2.5 py-1.5">
              <p className="font-mono text-[11px] text-gold">
                {c.path}:{c.line}
              </p>
              <MarkdownView content={c.body} compact className="mt-0.5" />
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-text-muted">{t('tasks.review.localOnly')}</p>
    </div>
  );
}

const EMPTY_SLUGS: string[] = [];

/** Where this task's changes are served, for browser steps (Fase 27). Empty = the repository's address. */
export function TestUrlField({ task, worktreePath }: { task: Task; worktreePath?: string }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const repoUrl = useHub((s) => s.settings?.browser?.url);
  const [rejected, setRejected] = useState(() => hasCredentials(task.testUrl ?? ''));
  // The address can change from outside (another window, the core): the warning follows it.
  useEffect(() => setRejected(hasCredentials(task.testUrl ?? '')), [task.testUrl]);
  return (
    <div className="flex flex-col gap-2 rounded-[14px] border border-line px-3 py-2 text-xs">
      <label className="flex items-center gap-2">
        <span className="label-mono shrink-0">{t('tasks.drawer.testUrl')}</span>
        <input
          type="url"
          key={task.testUrl ?? ''}
          defaultValue={task.testUrl ?? ''}
          placeholder={repoUrl}
          aria-invalid={rejected || undefined}
          aria-describedby={rejected ? 'task-url-warning' : undefined}
          onChange={(e) => setRejected(hasCredentials(e.target.value))}
          onBlur={(e) => {
            const testUrl = testUrlPatch(task.testUrl, e.target.value);
            if (testUrl !== undefined) send({ c: 'task.update', taskId: task.id, testUrl });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              // Undo the typing without closing the drawer (its Escape listener is on window).
              e.stopPropagation();
              e.currentTarget.value = task.testUrl ?? '';
              setRejected(hasCredentials(e.currentTarget.value));
            }
            if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur();
          }}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-text placeholder:text-text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-cta/60"
        />
      </label>
      {rejected && (
        <p id="task-url-warning" role="alert" className="text-warning">
          {t('settings.browser.credentials')}
        </p>
      )}
      {worktreePath && (
        <div className="flex flex-col gap-1 text-text-muted">
          <span>{t('tasks.drawer.testUrlHint')}</span>
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 break-all font-mono">{worktreePath}</span>
            <button type="button" aria-label={t('tasks.drawer.copyPath')} title={t('tasks.drawer.copyPath')} onClick={() => void navigator.clipboard?.writeText(worktreePath)} className="shrink-0 hover:text-text">
              <Copy size={12} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Task detail (SPEC §12.1 #1): live CLI output, tokens, cost, time and "Pasar la posta". */
export function TaskDrawer() {
  const t = useT();
  const openTaskId = useHub((s) => s.openTaskId);
  const task = useHub((s) => s.tasks.find((x) => x.id === s.openTaskId));
  const allRuns = useHub((s) => s.runs);
  const models = useHub((s) => s.models);
  const mode = useHub((s) => s.mode);
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const openPlan = useHub((s) => s.openPlan);
  const openDiff = useHub((s) => s.openDiff);
  const openArena = useHub((s) => s.openArena);
  const output = useHub((s) => s.output);
  const quotas = useHub((s) => s.quotas);
  const settings = useHub((s) => s.settings);
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const repoPath = useHub((s) => s.repoPath ?? s.core?.repo);

  const runs = useMemo(() => allRuns.filter((r) => r.taskId === openTaskId), [allRuns, openTaskId]);
  const [shownRunId, setShownRunId] = useState<string>();
  const latest = runs[0];
  const shown = runs.find((r) => r.id === shownRunId) ?? latest;
  const running = latest?.status === 'running' ? latest : undefined;

  const [model, setModel] = useState('');
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [now, setNow] = useState(Date.now());
  const [consoleTab, setConsoleTab] = useState<'agent' | 'shell'>('agent');
  const noTerminal = useHub((s) => s.unsupported.includes('terminal'));
  // Side panel, full screen or minimized; the side panel can be dragged sideways (remembered between sessions).
  const [layout, setLayoutState] = useState<DrawerLayout>(readDrawerLayout);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const setLayout = (next: DrawerLayout) => {
    setLayoutState(next);
    writeDrawerLayout(next);
  };
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === 'undefined' ? 1440 : window.innerWidth));
  const drag = useRef<{ startX: number; base: number } | undefined>(undefined);
  const needsYou = useHub((s) => s.workflows.some((w) => w.taskId === s.openTaskId && w.status === 'waiting_approval'));
  const waitingCard = useHub((s) => s.workflows.some((w) => w.taskId === s.openTaskId && (!!w.browserLogin || !!w.publish)));
  const [consoleExpanded, setConsoleExpanded] = useState(false);
  const [rawOutput, setRawOutput] = useRawOutput();
  const [editingDetails, setEditingDetails] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [draftChecklist, setDraftChecklist] = useState<{ text: string; checked: boolean }[]>([]);
  const [draftNewItem, setDraftNewItem] = useState('');
  const [previewDesc, setPreviewDesc] = useState(false);
  const projectName = useHub((s) => s.projectName);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const promptContext = useMemo<PromptContext | undefined>(
    () =>
      task && {
        tarea: task.title,
        descripcion: task.description,
        rama: `hub/${task.id}`,
        repo: projectName,
        ...(task.module && task.module !== '—' ? { modulo: task.module } : {}),
      },
    [task?.id, task?.title, task?.description, task?.module, projectName], // eslint-disable-line react-hooks/exhaustive-deps
  );
  /** Rules linked to a picked prompt are attached to the task right away. */
  const attachRules = (slugs: string[]) => {
    if (!task || !slugs.length) return;
    const next = [...new Set([...(task.ruleSlugs ?? []), ...slugs])];
    if (next.length !== (task.ruleSlugs ?? []).length) send({ c: 'task.update', taskId: task.id, ruleSlugs: next });
  };

  const startEditing = () => {
    if (!task) return;
    setDraftTitle(task.title);
    const items = parseChecklist(task.description);
    const checklistLines = new Set(items.map((it) => it.lineIndex));
    const plainLines = (task.description ?? '')
      .split(/\r?\n/)
      .filter((_, idx) => !checklistLines.has(idx));
    setDraftDesc(plainLines.join('\n').trim());
    setDraftChecklist(items.map((it) => ({ text: it.text, checked: it.checked })));
    setDraftNewItem('');
    setPreviewDesc(false);
    setEditingDetails(true);
  };

  const addDraftItem = () => {
    const clean = draftNewItem.trim();
    if (!clean) return;
    setDraftChecklist((prev) => [...prev, { text: clean, checked: false }]);
    setDraftNewItem('');
  };

  const saveEditing = () => {
    if (!task) return;
    const allItems = [
      ...draftChecklist.filter((it) => it.text.trim()),
      ...(draftNewItem.trim() ? [{ text: draftNewItem.trim(), checked: false }] : []),
    ];
    const parts: string[] = [];
    if (draftDesc.trim()) parts.push(draftDesc.trim());
    if (allItems.length) {
      parts.push(allItems.map((it) => `- [${it.checked ? 'x' : ' '}] ${it.text.trim()}`).join('\n'));
    }
    const fullDesc = parts.join('\n\n').trim();
    send({
      c: 'task.update',
      taskId: task.id,
      title: draftTitle.trim() || task.title,
      description: fullDesc || null,
    });
    setEditingDetails(false);
  };

  // Follow the newest run when a new one starts (e.g. after passing the baton).
  useEffect(() => setShownRunId(undefined), [latest?.id]);
  useEffect(() => {
    if (shown && !output[shown.id]) send({ c: 'run.backlog', runId: shown.id });
  }, [shown?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);
  useEffect(() => {
    if (!task) return;
    setModel(task.manual === false ? '' : task.model.model);
    // Suggest the other provider for the baton (SPEC: cross-provider handoff).
    const other = models.find((m) => m.provider !== task.model.provider) ?? models.find((m) => m.model !== task.model.model);
    setTarget(other?.model ?? task.model.model);
  }, [task?.id, task?.model.model, task?.manual, models.length]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setEditingDetails(false);
    setConsoleTab('agent');
  }, [task?.id]);

  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const action = escapeAction(layoutRef.current.mode, editingDetails);
      if (action === 'stopEditing') setEditingDetails(false);
      else if (action === 'exitFull') setLayout({ ...layoutRef.current, mode: 'normal' });
      else openTask(undefined);
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [openTask, editingDetails]); // eslint-disable-line react-hooks/exhaustive-deps

  // Opening a task always shows it, even if the drawer was minimized.
  useEffect(() => {
    if (layoutRef.current.mode === 'min') setLayout({ ...layoutRef.current, mode: modeOnOpen('min') });
  }, [openTaskId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lumi and the toasts make room only while the side panel sits at the right edge.
  const atRight = drawerAtRight({ mode: layout.mode, x: clampDrawerX(layout.x, viewportWidth) });
  useEffect(() => {
    if (useHub.getState().drawerAtRight !== atRight) useHub.setState({ drawerAtRight: atRight });
  }, [atRight]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!openTaskId || !task) return null;
  const route = routeLine(task);

  const totalTokens = runs.reduce((s, r) => s + r.tokens, 0);
  const totalCost = runs.reduce((s, r) => s + r.costUsd, 0);
  const live = mode === 'live';
  const [simulatedBefore, simulatedAfter] = t('tasks.drawer.simulated', { command: '\u0001' }).split('\u0001');
  const worktreePath = live && repoPath && runs.length > 0 && task.status !== 'done' ? `${repoPath}/.hub/worktrees/${task.id}` : undefined;

  const outputProps: OutputProps | undefined = shown && {
    runKey: shown.id,
    chunks: output[shown.id] ?? EMPTY,
    raw: rawOutput,
    active: shown.status === 'running',
    taskId: task.id,
    worktreePath,
    canSeeChanges: live && !!latest,
  };

  const full = layout.mode === 'full';
  const offsetX = clampDrawerX(layout.x, viewportWidth);

  if (layout.mode === 'min') {
    return (
      <button
        type="button"
        onClick={() => setLayout({ ...layout, mode: 'normal' })}
        aria-label={t('tasks.drawer.restore', { title: task.title })}
        title={t('tasks.drawer.restore', { title: task.title })}
        className={cx(
          'glass fixed bottom-5 z-40 flex h-11 max-w-[340px] items-center gap-2 rounded-full px-4 text-[13px] text-text',
          (needsYou || task.status === 'review') && 'border border-warning/45',
        )}
        style={{ left: '50%', transform: 'translateX(-50%)' }}
      >
        <ProviderBadge provider={task.model.provider} size={20} />
        <span className="min-w-0 flex-1 truncate">{task.title}</span>
        <StatusBadge status={task.status} />
      </button>
    );
  }

  const onHeaderPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (full || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button,a,input,select,textarea,label')) return;
    e.preventDefault();
    drag.current = { startX: e.clientX, base: offsetX };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onHeaderPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    setLayoutState((l) => ({ ...l, x: clampDrawerX(d.base + e.clientX - d.startX, window.innerWidth) }));
  };
  const onHeaderPointerUp = () => {
    if (!drag.current) return;
    drag.current = undefined;
    writeDrawerLayout(layoutRef.current);
  };

  return (
    <aside
      aria-label={t('tasks.drawer.aria', { title: task.title })}
      className={cx('glass fixed bottom-5 right-5 top-[84px] z-40 flex flex-col rounded-[var(--radius-canvas)] !bg-panel-solid/95', !full && 'w-[480px]')}
      style={full ? { left: DRAWER_MIN_LEFT } : offsetX ? { transform: `translateX(${offsetX}px)` } : undefined}
    >
      <header
        className="flex items-start gap-3 border-b border-line p-5"
        title={full ? undefined : t('tasks.drawer.moveHint')}
        style={full ? undefined : { cursor: drag.current ? 'grabbing' : 'grab' }}
        onPointerDown={onHeaderPointerDown}
        onPointerMove={onHeaderPointerMove}
        onPointerUp={onHeaderPointerUp}
        onPointerCancel={onHeaderPointerUp}
        onDoubleClick={(e) => {
          if (full || (e.target as HTMLElement).closest('button,a,input,select,textarea,label')) return;
          setLayout({ ...layout, x: 0 });
        }}
      >
        <ProviderBadge provider={task.model.provider} size={32} />
        <div className="min-w-0 flex-1">
          <p className="label-mono flex items-center gap-2">
            <span>
              {task.module} · {t('tasks.card.level', { level: task.level })}
            </span>
            {task.baseBranch && (
              <span className="inline-flex items-center gap-1 rounded-full border border-blueprint/40 bg-blueprint/10 px-2 py-0.5 text-[10px] normal-case tracking-normal text-blueprint">
                <GitBranch size={10} />
                {task.baseBranch}
              </span>
            )}
          </p>
          <h2 className="mt-1 text-[17px] font-light leading-snug text-text">{task.title}</h2>
          {task.reasons && task.reasons.length > 0 && (
            <p className="mt-1.5 text-[12px] leading-snug text-text-muted">
              {t('tasks.drawer.level', { level: task.level, reasons: (task.reasonMsgs?.map((m) => describeMsg(m, m.message)) ?? task.reasons).join(' · ') })}
            </p>
          )}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <div className="flex items-center gap-1">
            <StatusBadge status={task.status} />
            <button
              type="button"
              aria-label={t('tasks.drawer.minimize')}
              title={t('tasks.drawer.minimize')}
              onClick={() => setLayout({ ...layout, mode: 'min' })}
              className="-mt-1 grid h-9 w-9 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text"
            >
              <Minus size={17} />
            </button>
            <button
              type="button"
              aria-label={t(full ? 'tasks.drawer.exitFullscreen' : 'tasks.drawer.fullscreen')}
              title={t(full ? 'tasks.drawer.exitFullscreen' : 'tasks.drawer.fullscreen')}
              aria-pressed={full}
              onClick={() => setLayout({ ...layout, mode: full ? 'normal' : 'full' })}
              className="-mt-1 grid h-9 w-9 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text"
            >
              {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button type="button" aria-label={t('common.close')} onClick={() => openTask(undefined)} className="-mr-2 -mt-1 grid h-9 w-9 place-items-center rounded-full text-text-muted hover:bg-glass-hover hover:text-text">
              <X size={18} />
            </button>
          </div>
          {live && task.module && task.module !== '—' && (
            <button
              type="button"
              onClick={() => {
                openPlan(task.module, { taskId: task.id });
                openTask(undefined);
              }}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blueprint/50 px-2.5 text-[11px] text-blueprint hover:bg-glass-hover"
            >
              <LayoutGrid size={12} /> {t('tasks.drawer.viewInPlan')}
            </button>
          )}
          {live && latest && (
            <button
              type="button"
              onClick={() => openDiff(task.id)}
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blueprint/50 bg-blueprint/12 px-2.5 text-[11.5px] font-medium text-blueprint transition-colors hover:bg-blueprint/22"
            >
              <GitCompare size={12} /> {t('common.changes')}
            </button>
          )}
        </div>
      </header>

      {/* Full screen: two columns (details | console and flow), each scrolling on its own; the side panel keeps one column. */}
      <div
        className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 [&>*]:shrink-0"
        style={full ? { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', columnGap: 20, overflow: 'hidden' } : undefined}
      >
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto [&>*]:shrink-0" style={full ? undefined : { display: 'contents' }}>
        {!live && (
          <p className="rounded-[12px] border border-warning/40 px-3 py-2 text-[12px] text-warning">
            {simulatedBefore}
            {/* i18n-ignore shell command, not translatable */}
            <code className="font-mono">{`pnpm core -- --repo <${t('tasks.drawer.pathPlaceholder')}>`}</code>
            {simulatedAfter}
          </p>
        )}

        <div className="rounded-[16px] border border-line bg-[rgb(255_255_255/0.025)] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono">{t('tasks.drawer.description')}</span>
            {live && !editingDetails && (
              <button
                type="button"
                onClick={startEditing}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-text-muted transition-colors hover:bg-glass-hover hover:text-text"
              >
                <Pencil size={11} />
                {task.description ? t('common.edit') : t('common.add')}
              </button>
            )}
          </div>
          {editingDetails ? (
            <form
              className="mt-2.5 flex flex-col gap-2.5"
              onSubmit={(e) => {
                e.preventDefault();
                saveEditing();
              }}
            >
              <input
                aria-label={t('tasks.drawer.taskTitleAria')}
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                className="h-9 rounded-[10px] border border-line bg-surface px-3 text-[13px] text-text focus:border-cta/60 focus:outline-none"
              />
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <span className="label-mono">{t('tasks.drawer.descMarkdown')}</span>
                  <div className="ml-auto mr-2">
                    <PromptPickerButton
                      align="right"
                      context={promptContext}
                      onSelect={(pick) => {
                        setDraftDesc((d) => appendPromptText(d, pick.text));
                        setPreviewDesc(false);
                        attachRules(pick.ruleSlugs);
                      }}
                    />
                  </div>
                  <div className="flex rounded-full border border-line bg-surface p-0.5 text-[10.5px]">
                    <button
                      type="button"
                      onClick={() => setPreviewDesc(false)}
                      className={cx(
                        'rounded-full px-2.5 py-0.5 transition-colors',
                        !previewDesc ? 'bg-cta font-medium text-cta-text' : 'text-text-muted hover:text-text',
                      )}
                    >
                      {t('common.edit')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPreviewDesc(true)}
                      className={cx(
                        'rounded-full px-2.5 py-0.5 transition-colors',
                        // i18n-ignore scanner false positive: class names in a ternary, no text
                        previewDesc ? 'bg-cta font-medium text-cta-text' : 'text-text-muted hover:text-text',
                      )}
                    >
                      {t('tasks.drawer.preview')}
                    </button>
                  </div>
                </div>
                {previewDesc ? (
                  <div className="min-h-[96px] rounded-[12px] border border-line bg-surface p-3">
                    {draftDesc.trim() ? (
                      <MarkdownView content={draftDesc} compact />
                    ) : (
                      <p className="text-xs text-text-muted">{t('tasks.drawer.noDescYet')}</p>
                    )}
                  </div>
                ) : (
                  <div className="relative flex flex-col">
                  <textarea
                    ref={descRef}
                    autoFocus
                    rows={4}
                    aria-label={t('tasks.drawer.taskDescAria')}
                    value={draftDesc}
                    onChange={(e) => setDraftDesc(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                        e.preventDefault();
                        saveEditing();
                      }
                    }}
                    placeholder={t('tasks.drawer.descPlaceholder')}
                    className="rounded-[12px] border border-line bg-surface p-3 text-[12.5px] leading-relaxed text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                  />
                  <SlashPromptMenu inputRef={descRef} value={draftDesc} onChange={setDraftDesc} context={promptContext} onRules={attachRules} />
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <span className="label-mono inline-flex items-center gap-1.5">
                  <CheckSquare size={11} />{' '}
                  {t('tasks.drawer.checklist', { count: draftChecklist.length > 0 ? `(${draftChecklist.length})` : '' })}
                </span>
                {draftChecklist.length > 0 && (
                  <ul className="space-y-1">
                    {draftChecklist.map((item, idx) => (
                      <li key={idx} className="flex items-center gap-2 rounded-[9px] border border-line bg-surface/70 px-2.5 py-1">
                        <input
                          type="checkbox"
                          checked={item.checked}
                          onChange={() =>
                            setDraftChecklist((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, checked: !x.checked } : x)),
                            )
                          }
                          className="h-3.5 w-3.5 shrink-0 accent-[var(--color-gemini)]"
                        />
                        <input
                          value={item.text}
                          onChange={(e) =>
                            setDraftChecklist((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, text: e.target.value } : x)),
                            )
                          }
                          aria-label={t('tasks.drawer.subtaskAria', { n: idx + 1 })}
                          className={cx(
                            'min-w-0 flex-1 bg-transparent text-[12.5px] text-text focus:outline-none',
                            // i18n-ignore scanner false positive: class names, no text
                            item.checked && 'text-text-muted line-through',
                          )}
                        />
                        <button
                          type="button"
                          aria-label={t('tasks.drawer.removeSubtask')}
                          onClick={() => setDraftChecklist((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded-full p-0.5 text-text-muted hover:bg-glass-hover hover:text-danger"
                        >
                          <X size={12} />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex items-center gap-1.5">
                  <input
                    value={draftNewItem}
                    onChange={(e) => setDraftNewItem(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addDraftItem();
                      }
                    }}
                    placeholder={t('tasks.drawer.addSubtaskPlaceholder')}
                    className="h-8 min-w-0 flex-1 rounded-[9px] border border-line bg-surface px-2.5 text-[12px] text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!draftNewItem.trim()}
                    onClick={addDraftItem}
                    aria-label={t('tasks.drawer.addSubtaskAria')}
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] border border-line-strong bg-surface-raised text-text hover:bg-glass-hover disabled:opacity-40"
                  >
                    <Plus size={13} />
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <Pill type="button" className="h-8 px-3 text-[12px]" onClick={() => setEditingDetails(false)}>
                  {t('common.cancel')}
                </Pill>
                <Pill type="submit" variant="cta" className="h-8 px-3.5 text-[12px]">
                  {t('common.save')}
                </Pill>
              </div>
            </form>
          ) : task.description ? (
            <DescriptionWithChecklist
              description={task.description}
              editable={live}
              onToggle={(idx) =>
                send({
                  c: 'task.update',
                  taskId: task.id,
                  description: toggleChecklistItem(task.description!, idx),
                })
              }
              onAddItem={(item) =>
                send({
                  c: 'task.update',
                  taskId: task.id,
                  description: appendChecklistItem(task.description, item),
                })
              }
            />
          ) : (
            <div className="mt-1.5 space-y-2">
              <button
                type="button"
                disabled={!live}
                onClick={startEditing}
                className="block w-full text-left text-[12.5px] text-text-muted transition-colors hover:text-text-2 disabled:cursor-default"
              >
                {t('tasks.drawer.noDescription')}
              </button>
              {live && (
                <QuickSubtaskInput
                  onAdd={(item) =>
                    send({
                      c: 'task.update',
                      taskId: task.id,
                      description: appendChecklistItem(undefined, item),
                    })
                  }
                />
              )}
            </div>
          )}
        </div>

        {live && (
          <div className="rounded-[16px] border border-line p-3.5">
            <RuleChipsPicker
              label={t('tasks.drawer.rules')}
              value={task.ruleSlugs ?? EMPTY_SLUGS}
              onChange={(next) => send({ c: 'task.update', taskId: task.id, ruleSlugs: next.length ? next : null })}
              showAutoCount
            />
          </div>
        )}

        {live && runs.length === 0 && branches.length > 0 && (
          <label className="flex items-center gap-2 rounded-[14px] border border-line px-3 py-2 text-xs">
            <GitBranch size={13} className="shrink-0 text-text-muted" />
            <span className="label-mono shrink-0">{t('tasks.drawer.baseBranch')}</span>
            <input
              list="drawer-branches"
              defaultValue={task.baseBranch ?? ''}
              key={`${task.id}:${task.baseBranch ?? ''}`}
              placeholder={t('tasks.drawer.baseBranchPlaceholder', { branch: currentBranch ?? 'HEAD' })}
              onBlur={(e) => {
                const next = e.target.value.trim() || null;
                if ((task.baseBranch ?? null) !== next) {
                  send({ c: 'task.update', taskId: task.id, baseBranch: next });
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur();
              }}
              className="min-w-0 flex-1 bg-transparent font-mono text-xs text-text placeholder:text-text-muted focus:outline-none"
            />
            <datalist id="drawer-branches">
              {branches.map((b) => (
                <option key={b} value={b} />
              ))}
            </datalist>
          </label>
        )}

        <div className="grid grid-cols-3 gap-3">
          <Stat label={t('common.tokens')} value={fmtTokens(totalTokens)} />
          <Stat label={t('tasks.drawer.cost')} value={`$${totalCost.toFixed(3)}`} />
          <Stat label={t('common.time')} value={shown ? duration(shown, now, t) : '—'} />
        </div>

        {live && <TestUrlField key={task.id} task={task} worktreePath={worktreePath} />}

        {worktreePath && (
          <div className="flex gap-2">
            <Pill className="h-9 flex-1 text-[12.5px]" onClick={() => void openWorktree(worktreePath, 'editor')}>
              <Code2 size={14} /> {t('common.openEditor')}
            </Pill>
            <Pill className="h-9 flex-1 text-[12.5px]" onClick={() => void openWorktree(worktreePath, 'terminal')}>
              <TerminalIcon size={14} /> {t('common.openTerminal')}
            </Pill>
          </div>
        )}

        </div>
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto [&>*]:shrink-0" style={full ? undefined : { display: 'contents' }}>
        {runs.length > 1 && (
          <div role="tablist" aria-label={t('tasks.drawer.runs')} className="flex gap-1.5 overflow-x-auto">
            {[...runs].reverse().map((r, i) => (
              <button
                key={r.id}
                type="button"
                role="tab"
                aria-selected={r.id === shown?.id}
                onClick={() => setShownRunId(r.id)}
                className={cx(
                  'flex h-9 shrink-0 items-center gap-2 rounded-full border px-3 font-mono text-[11px]',
                  r.id === shown?.id ? 'border-cta/60 text-text' : 'border-line text-text-muted hover:text-text',
                )}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: providerColor[r.model.provider] ?? 'var(--color-text)' }} />
                {i + 1}. {r.model.label.replace(/^(Claude|Gemini)( 4)? /, '')}
                {r.handoffFrom && <ArrowRightLeft size={11} aria-label={t('tasks.drawer.fromHandoff')} />}
                <span>{fmtTokens(r.tokens)}</span>
              </button>
            ))}
          </div>
        )}

        {live && (
          <div className="flex items-center justify-between gap-2">
            <div role="tablist" aria-label={t('tasks.drawer.console')} className="flex gap-1 rounded-full border border-line bg-surface/60 p-0.5 text-[11.5px]">
              <button
                type="button"
                role="tab"
                aria-selected={consoleTab === 'agent'}
                onClick={() => setConsoleTab('agent')}
                className={cx(
                  'h-7 rounded-full px-3 transition-colors',
                  consoleTab === 'agent' ? 'bg-cta font-medium text-cta-text' : 'text-text-2 hover:text-text',
                )}
              >
                {t('common.agentOutput')}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={consoleTab === 'shell'}
                onClick={() => setConsoleTab('shell')}
                className={cx(
                  'inline-flex h-7 items-center gap-1.5 rounded-full px-3 transition-colors',
                  consoleTab === 'shell' ? 'bg-cta font-medium text-cta-text' : 'text-text-2 hover:text-text',
                )}
              >
                <TerminalIcon size={12} /> {t('tasks.drawer.terminal')}
              </button>
            </div>
            {consoleTab === 'shell' && !noTerminal && (
              <span className="font-mono text-[10.5px] text-text-muted">{t('tasks.drawer.interactive')}</span>
            )}
          </div>
        )}

        <div className={cx('flex-1', consoleTab === 'shell' ? 'min-h-[280px]' : 'min-h-[220px]')}>
          {consoleTab === 'shell' && noTerminal ? (
            <p className="py-8 text-center text-sm text-text-muted">{t('terminal.unavailable')}</p>
          ) : consoleTab === 'shell' && live ? (
            <WorktreeTerminal taskId={task.id} />
          ) : shown ? (
            <div className="relative h-full">
              <AgentOutput {...outputProps!} />
              <div className="absolute right-2 top-2 flex items-center gap-1.5">
                <OutputToggle raw={rawOutput} onChange={setRawOutput} />
                <button
                  type="button"
                  onClick={() => setConsoleExpanded(true)}
                  aria-label={t('tasks.drawer.expandConsole')}
                  title={t('tasks.drawer.expandConsole')}
                  className="grid h-7 w-7 place-items-center rounded-full border border-line bg-surface/80 text-text-2 hover:text-text"
                >
                  <Maximize2 size={13} />
                </button>
              </div>
              {consoleExpanded && (
                <ConsoleOverlay
                  title={task.title}
                  subtitle={shown.model.label}
                  output={outputProps!}
                  onRawChange={setRawOutput}
                  onClose={() => setConsoleExpanded(false)}
                />
              )}
            </div>
          ) : (
            <div className="grid h-full place-items-center rounded-[12px] bg-bg-deep text-sm text-text-muted">{t('tasks.drawer.notRunYet')}</div>
          )}
        </div>

        <FlowSection taskId={task.id} busy={!!running} />
        {task.reviewDraft && <ReviewDraftCard draft={task.reviewDraft} />}
        {task.browserReport && <BrowserReportCard report={task.browserReport} active={running?.id === task.browserReport.runId} />}
        {latest && !running && <PublishSection key={task.id} taskId={task.id} live={live} />}

        {running ? (
          <Pill onClick={() => send({ c: 'run.cancel', runId: running.id })} disabled={!live}>
            <Square size={14} /> {t('tasks.drawer.stop')}
          </Pill>
        ) : (
          <div className="flex items-end gap-2">
            <ModelSelect
              label={t('tasks.drawer.model')}
              value={model}
              models={models}
              auto={task.manual === false || model === '' ? t('tasks.drawer.autoNamed', { model: task.model.label }) : t('tasks.drawer.autoRouter')}
              onChange={(v) => {
                setModel(v);
                // Persist the choice: '' hands the task back to the router.
                send({ c: 'task.update', taskId: task.id, model: v || null });
              }}
            />
            {/* A flow waiting for the login or the publication goes on only from its card. */}
            {!waitingCard && (
              <Pill variant="cta" disabled={!live} onClick={() => send({ c: 'run.start', taskId: task.id })}>
                <Play size={14} /> {latest ? t('tasks.drawer.resume') : t('tasks.drawer.start')}
              </Pill>
            )}
          </div>
        )}
        {!running && route && (
          <p className="text-xs text-text-2">
            {route.model !== undefined && t('tasks.route.chosenStep', { n: route.n ?? 1, model: task.model.label })}
            {route.skipped.map((st) => ` ${t('tasks.route.skipped', { model: models.find((m) => m.model === st.model)?.label ?? st.model, reason: describeMsg(st.skipped, '') })}`).join('')}
          </p>
        )}
        {!latest && task.status === 'todo' && <SimilarWorkBox taskId={task.id} live={live} />}
        {!running && task.status !== 'done' && <QueueRow taskId={task.id} queued={!!task.queuedAt} block={quotaBlock(quotas, settings, task.model.provider)} label={task.model.label} live={live} />}
        {task.status === 'review' && (
          <Pill onClick={() => send({ c: 'task.update', taskId: task.id, status: 'done' })}>
            <Check size={14} /> {t('tasks.drawer.markDone')}
          </Pill>
        )}

        <fieldset className="flex flex-col gap-2 rounded-[16px] border border-line p-3">
          <legend className="label-mono px-1">{t('tasks.drawer.handoff')}</legend>
          {live && (
            <div className="flex justify-end">
              <PromptPickerButton
                align="right"
                context={promptContext}
                onSelect={(pick) => {
                  setNote((n) => appendPromptText(n, pick.text));
                  attachRules(pick.ruleSlugs);
                }}
              />
            </div>
          )}
          <div className="flex items-end gap-2">
            <ModelSelect label={t('tasks.drawer.handoffTo')} value={target} onChange={setTarget} models={models} />
            <Pill
              variant="cta"
              disabled={!live || !target || !latest}
              onClick={() => {
                send({ c: 'handoff.pass', taskId: task.id, toModel: target, note: note.trim() || undefined });
                setNote('');
              }}
            >
              <ArrowRightLeft size={14} /> {t('tasks.drawer.handoffPass')}
            </Pill>
          </div>
          <textarea
            rows={note.includes('\n') ? 4 : 1}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('tasks.drawer.handoffNote')}
            aria-label={t('tasks.drawer.handoffNoteAria')}
            className="resize-none rounded-[12px] border border-line bg-surface p-3 text-[12.5px] leading-relaxed text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
          />
        </fieldset>

        <div className="flex gap-2">
          <Pill className="flex-1" disabled={!live || !latest} onClick={() => openDiff(task.id)}>
            <GitCompare size={14} /> {t('common.changes')}
          </Pill>
          <Pill className="flex-1" onClick={() => openArena(task.id)} title={t('tasks.drawer.arenaTitle')}>
            <Swords size={14} /> {t('tasks.drawer.arena')}
          </Pill>
        </div>
        </div>
      </div>
    </aside>
  );
}

function QuickSubtaskInput({ onAdd }: { onAdd: (text: string) => void }) {
  const t = useT();
  const [text, setText] = useState('');
  return (
    <form
      className="flex items-center gap-1.5 pt-1"
      onSubmit={(e) => {
        e.preventDefault();
        if (!text.trim()) return;
        onAdd(text.trim());
        setText('');
      }}
    >
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={t('tasks.drawer.quickSubtask')}
        aria-label={t('tasks.drawer.addSubtaskAria')}
        className="h-7 min-w-0 flex-1 rounded-lg border border-line/70 bg-surface/60 px-2.5 text-[12px] text-text placeholder:text-text-muted focus:border-cta/60 focus:outline-none"
      />
      {text.trim() && (
        <button
          type="submit"
          aria-label={t('tasks.drawer.quickSubtaskAdd')}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-cta text-cta-text hover:opacity-90"
        >
          <Plus size={13} />
        </button>
      )}
    </form>
  );
}

function DescriptionWithChecklist({
  description,
  editable,
  onToggle,
  onAddItem,
}: {
  description: string;
  editable: boolean;
  onToggle: (index: number) => void;
  onAddItem: (text: string) => void;
}) {
  const t = useT();
  const items = useMemo(() => parseChecklist(description), [description]);
  const done = items.filter((it) => it.checked).length;

  return (
    <div className="mt-2 space-y-2">
      {items.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-text-muted">
            <CheckSquare size={11} className={done === items.length ? 'text-gemini' : 'text-cta'} />
            {t('tasks.drawer.checklistDone', { done, total: items.length })}
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-surface-raised">
            <div
              className="h-full rounded-full transition-[width] duration-300"
              style={{
                width: `${Math.round((done / items.length) * 100)}%`,
                background: done === items.length ? color.gemini : color.cta,
              }}
            />
          </div>
        </div>
      )}
      <MarkdownView
        content={description}
        compact
        onToggleChecklist={editable ? onToggle : undefined}
      />
      {editable && <QuickSubtaskInput onAdd={onAddItem} />}
    </div>
  );
}
