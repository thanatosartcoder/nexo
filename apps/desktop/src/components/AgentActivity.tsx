import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Bot,
  Camera,
  Check,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  Copy,
  Eye,
  FileText,
  FlaskConical,
  Folder,
  GitBranch,
  Globe,
  Hand,
  ListChecks,
  MousePointer2,
  Pencil,
  Play,
  RotateCcw,
  Search,
  SquareTerminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { previewKind, type RunningCommand } from '@hub/shared';
import { useT } from '../i18n';
import { isChange, isProblem, readActivity, runningSteps, summarize, type ActivityItem, type FileRef, type Phrase, type Step } from '../state/agentActivity';
import { MarkdownView } from './MarkdownView';
import { cx } from './primitives';

/** Rows drawn at once: older steps stay in the details. */
const SHOWN = 400;
const DETAIL_MAX = 160;
/** File names shown before opening the row. */
const NAMES = 3;

const ICON: Partial<Record<Phrase, LucideIcon>> = {
  start: Play, done: Check, doneErrors: CircleAlert, error: CircleAlert,
  read: FileText, folder: Folder, search: Search, edit: Pencil, write: Pencil, plan: ListChecks, helper: Bot, web: Globe,
  runTests: FlaskConical, tests: FlaskConical, testsPassed: Check, testsFailed: CircleAlert, check: ClipboardCheck,
  gitLook: GitBranch, commit: GitBranch, git: GitBranch, github: GitBranch,
  pageOpen: Globe, pageBack: Globe, pageLook: Eye, pageFind: Search, pageShot: Camera, pageLogs: FileText,
  pageClick: MousePointer2, pageType: Pencil, pageWait: Eye, pageSize: Eye, pageOther: Globe,
  projectNotes: BookOpen, memorySearch: BookOpen, handoffRead: BookOpen, handoffWrite: BookOpen, decision: BookOpen,
  stepResult: ClipboardCheck, testReport: ClipboardCheck, publishDraft: ClipboardCheck, tool: Wrench,
  denied: Hand, deniedChained: Hand, deniedNotListed: Hand,
  failed: CircleAlert, commandFailed: CircleAlert, continuing: RotateCcw,
};

function tone({ phrase, failed }: Step, waiting: boolean): string {
  if (phrase === 'error' || phrase === 'doneErrors' || phrase === 'testsFailed') return 'text-danger';
  if (waiting || failed || phrase.startsWith('denied') || phrase === 'failed' || phrase === 'commandFailed') return 'text-warning';
  if (phrase === 'done' || phrase === 'testsPassed' || phrase === 'edit' || phrase === 'write') return 'text-gemini';
  return 'text-text-muted';
}

/** `/a/long/way/to/file.ts` → `…/file.ts`; the open row and the details keep it whole. */
export const shortPaths = (s: string): string => s.replace(/(?<![\w.:/~-])\/(?:[^/\s"'`]+\/){3,}(?=[^/\s"'`])/g, '…/');

/** What a file does when clicked, with its path relative to the task's folder. Markdown and images open their preview. */
export type FileLinks = {
  taskId: string;
  openFile?: (path: string) => void;
  openChange?: (path: string) => void;
  openPreview?: (path: string, changed: boolean) => void;
};

/** The path inside the task's folder, or undefined when it is outside it or was cut when saved. */
export function taskPath(path: string, taskId: string): string | undefined {
  const mark = `/.hub/worktrees/${taskId}/`;
  const at = path.indexOf(mark);
  const rel = at >= 0 ? path.slice(at + mark.length) : path;
  return !rel || rel.endsWith('…') || /^([/~]|\.\.(\/|$)|[A-Za-z]:\\)/.test(rel) ? undefined : rel;
}

function Counts({ add, del }: { add?: number; del?: number }) {
  if (add === undefined) return null;
  return (
    <span className="font-mono text-[11px]">
      {' '}
      <span className="text-gemini">+{add}</span> <span className="text-danger">−{del}</span>
    </span>
  );
}

function FileRow({ file, change, links }: { file: FileRef; change: boolean; links?: FileLinks }) {
  const t = useT();
  const path = links && taskPath(file.path, links.taskId);
  const preview = path && previewKind(path) ? links?.openPreview : undefined;
  const open = preview ? (p: string) => preview(p, change) : change ? links?.openChange : links?.openFile;
  const name = <span className="break-all font-mono text-[11px]">{path ?? file.path}</span>;
  return (
    <div className="min-w-0">
      {open && path ? (
        <button type="button" onClick={() => open(path)} title={t(preview ? 'activity.seePreview' : change ? 'activity.seeChange' : 'activity.openFile')} className="text-left text-text-2 underline hover:text-text">
          {name}
        </button>
      ) : (
        <span className="text-text-muted">{name}</span>
      )}
      <Counts add={file.add} del={file.del} />
    </div>
  );
}

function CommandBox({ command }: { command: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = () => void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => {});
  return (
    <div className="flex min-w-0 items-start gap-2 rounded-lg border border-line bg-surface p-2">
      <code className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[11px] text-text">{command}</code>
      <button type="button" onClick={copy} aria-label={t('activity.copyCommand')} title={t(copied ? 'activity.copied' : 'activity.copyCommand')} className="shrink-0 text-text-muted hover:text-text">
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
    </div>
  );
}

/** Commands shorter than this don't get a bar: it would only flash. */
const BAR_AFTER = 2;

/** A command that is running. CLIs don't say how much is left, so the bar moves without a percentage. */
function RunningBar({ startedAt, command }: { startedAt: string; command: string }) {
  const t = useT();
  const bar = useRef<HTMLDivElement>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const shown = now - Date.parse(startedAt) >= BAR_AFTER * 1000;
  useEffect(() => {
    if (!shown || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const move = bar.current?.animate([{ transform: 'translateX(-100%)' }, { transform: 'translateX(250%)' }], { duration: 1600, iterations: Infinity, easing: 'ease-in-out' });
    return () => move?.cancel();
  }, [shown]);
  const s = Math.max(0, Math.floor((now - Date.parse(startedAt)) / 1000));
  if (!shown) return null;
  const time = s >= 60 ? t('common.duration.minSec', { min: Math.floor(s / 60), sec: s % 60 }) : t('common.duration.sec', { sec: s });
  return (
    <div className="flex flex-col gap-1 py-1" style={{ paddingLeft: 21 }}>
      <div role="progressbar" aria-label={t('activity.running')} className="h-1 overflow-hidden rounded-full bg-surface-raised">
        <div ref={bar} className="h-full rounded-full bg-gemini" style={{ width: '40%' }} />
      </div>
      <p className="text-[11px] text-text-muted">
        {t('activity.runningFor', { time })}
        {/\bgit commit\b/.test(command) && ` ${t('activity.commitChecks')}`}
      </p>
    </div>
  );
}

const NONE: RunningCommand[] = [];

const Row = memo(function Row({ item, active, links, since }: { item: ActivityItem; active: boolean; links?: FileLinks; since?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (item.kind === 'text') return <MarkdownView content={item.text} compact className="min-w-0 break-words py-0.5 text-text" />;
  const { command, count = 1, files, note, permission } = item;
  const waiting = permission === 'waiting' && active;
  const Glyph = waiting ? Hand : (ICON[item.phrase] ?? SquareTerminal);
  const color = tone(item, waiting);
  const label = t(`activity.${item.phrase}`, { count });
  const names = files && files.slice(0, NAMES).map((f) => shortPaths(f.path)).join(', ') + (files.length > NAMES ? '…' : '');
  // Open, the list below already names the files.
  const short = shortPaths(command ?? item.detail ?? (open ? '' : names) ?? '');
  const add = files?.some((f) => f.add !== undefined) ? files.reduce((n, f) => n + (f.add ?? 0), 0) : undefined;
  const del = files?.reduce((n, f) => n + (f.del ?? 0), 0);
  const change = isChange(item);
  // Phrases about files count them; the rest repeat the same phrase.
  const repeats = count > 1 && item.phrase !== 'read' && !change;
  const state = permission && t(`activity.permission.${permission === 'waiting' && !active ? 'unanswered' : permission}`);
  const unnamed = count - (files?.length ?? 0);

  const line = (
    <>
      <Glyph size={13} className={cx('mt-1 shrink-0', color)} />
      <span className="min-w-0 break-words">
        <span className={color === 'text-text-muted' ? undefined : color}>{short ? label : label.replace(/:$/, '')}</span>
        {repeats && <span className="text-text-muted"> ×{count}</span>}
        {short && (
          <span className="break-all font-mono text-[11px] text-text-muted">
            {' '}
            {short.length > DETAIL_MAX ? `${short.slice(0, DETAIL_MAX)}…` : short}
          </span>
        )}
        <Counts add={add} del={del} />
        {state && <span className={waiting ? 'text-warning' : 'text-text-muted'}> · {state}</span>}
        {item.failed && <span className="text-warning"> · {t('activity.didNotWork')}</span>}
      </span>
    </>
  );
  const row = 'flex min-w-0 items-start gap-2 text-[12.5px] leading-relaxed text-text-2';
  if (!files && !command && !note) return <div className={row}>{line}</div>;
  return (
    <div className="min-w-0">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cx(row, 'w-full text-left hover:text-text')}>
        {line}
        <ChevronRight size={13} className={cx('mt-1 shrink-0 text-text-muted transition-transform', open && 'rotate-90')} />
      </button>
      {since && command && <RunningBar startedAt={since} command={command} />}
      {open && (
        <div className="flex flex-col gap-1.5 py-1 text-[12px]" style={{ paddingLeft: 21 }}>
          {files?.map((f) => <FileRow key={f.path} file={f} change={change} links={links} />)}
          {files && unnamed > 0 && <p className="text-[11px] text-text-muted">{t('activity.unnamed', { count: unnamed })}</p>}
          {command && <CommandBox command={command} />}
          {note && <p className="whitespace-pre-wrap break-words text-text-muted">{note}</p>}
        </div>
      )}
    </div>
  );
});

type Filter = 'all' | 'changes' | 'problems';
const FILTERS: Filter[] = ['all', 'changes', 'problems'];
const KEEP: Record<Filter, (i: ActivityItem) => boolean> = { all: () => true, changes: isChange, problems: isProblem };

function SummaryLine({ items, onFilter }: { items: ActivityItem[]; onFilter: (f: Filter) => void }) {
  const t = useT();
  const sum = useMemo(() => summarize(items), [items]);
  const parts = (
    [
      ['read', undefined],
      ['edited', 'changes'],
      ['commands', undefined],
      ['denied', 'problems'],
      ['failed', 'problems'],
    ] as const
  ).filter(([key]) => sum[key] > 0);
  if (!parts.length) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 pb-2 text-[11px] text-text-muted">
      {parts.map(([key, filter]) => {
        const text = t(`activity.sum.${key}`, { count: sum[key] });
        return filter ? (
          <button key={key} type="button" onClick={() => onFilter(filter)} className={cx('underline hover:text-text', filter === 'problems' && 'text-warning')}>
            {text}
          </button>
        ) : (
          <span key={key}>{text}</span>
        );
      })}
    </p>
  );
}

/** What the agent is doing, in plain words. Same chunks as `Terminal`, which shows them raw. */
export function AgentActivity({ chunks, active = false, running = NONE, links }: { chunks: string[]; active?: boolean; running?: RunningCommand[]; links?: FileLinks }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const [filter, setFilter] = useState<Filter>('all');
  const read = useRef<{ chunks: string[]; items: ActivityItem[] }>({ chunks: [], items: [] });
  if (read.current.chunks !== chunks) {
    const prev = read.current.chunks;
    const n = prev.length;
    // The store appends, but a backlog or its cap can replace what came before: then read everything again.
    const grew = n > 0 && chunks.length > n && chunks[0] === prev[0] && chunks[n - 1] === prev[n - 1];
    read.current = { chunks, items: grew ? readActivity(chunks.slice(n), read.current.items) : readActivity(chunks) };
  }
  const { items } = read.current;
  // The index in the whole run is the key, so an open row stays open when the filter changes or steps arrive.
  const kept = useMemo(() => items.map((item, key) => ({ item, key })).filter(({ item }) => KEEP[filter](item)), [items, filter]);
  const from = Math.max(0, kept.length - SHOWN);
  const since = useMemo(() => runningSteps(items, active ? running : NONE), [items, active, running]);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [chunks, filter]);

  return (
    <div className="relative h-full w-full">
      <div className="absolute inset-0 flex flex-col rounded-[12px] bg-bg-deep">
        {/* The drawer's own buttons float over the right end. */}
        <div role="group" aria-label={t('activity.filterLabel')} className="flex shrink-0 gap-1 px-2 pb-2 pt-2 text-[11px]" style={{ paddingRight: 150 }}>
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cx('h-7 rounded-full px-2.5', filter === f ? 'bg-surface text-text' : 'text-text-muted hover:text-text')}
            >
              {t(`activity.filter.${f}`)}
            </button>
          ))}
        </div>
        <SummaryLine items={items} onFilter={setFilter} />
        <div
          ref={box}
          role="log"
          aria-label={t('common.agentOutput')}
          tabIndex={0}
          onScroll={(e) => {
            const el = e.currentTarget;
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          }}
          className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-3 pb-3"
        >
          {from > 0 && <p className="text-[11px] text-text-muted">{t('activity.earlier', { count: from })}</p>}
          {kept.length === 0 && filter !== 'all' && <p className="text-[12px] text-text-muted">{t(filter === 'changes' ? 'activity.noChanges' : 'activity.noProblems')}</p>}
          {kept.slice(from).map(({ item, key }) => (
            <Row key={key} item={item} active={active} links={links} since={since.get(key)} />
          ))}
        </div>
      </div>
    </div>
  );
}
