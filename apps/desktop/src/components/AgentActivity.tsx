import { memo, useLayoutEffect, useRef } from 'react';
import {
  BookOpen,
  Bot,
  Camera,
  Check,
  CircleAlert,
  ClipboardCheck,
  Eye,
  FileText,
  FlaskConical,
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
import { useT } from '../i18n';
import { readActivity, type ActivityItem, type Phrase } from '../state/agentActivity';
import { MarkdownView } from './MarkdownView';
import { cx } from './primitives';

/** Rows drawn at once: older steps stay in the details. */
const SHOWN = 400;
const DETAIL_MAX = 160;

const ICON: Partial<Record<Phrase, LucideIcon>> = {
  start: Play, done: Check, doneErrors: CircleAlert, error: CircleAlert,
  read: FileText, search: Search, edit: Pencil, write: Pencil, plan: ListChecks, helper: Bot, web: Globe,
  runTests: FlaskConical, tests: FlaskConical, testsPassed: Check, testsFailed: CircleAlert, check: ClipboardCheck,
  gitLook: GitBranch, git: GitBranch, github: GitBranch,
  pageOpen: Globe, pageBack: Globe, pageLook: Eye, pageFind: Search, pageShot: Camera, pageLogs: FileText,
  pageClick: MousePointer2, pageType: Pencil, pageWait: Eye, pageSize: Eye, pageOther: Globe,
  projectNotes: BookOpen, memorySearch: BookOpen, handoffRead: BookOpen, handoffWrite: BookOpen, decision: BookOpen,
  stepResult: ClipboardCheck, testReport: ClipboardCheck, tool: Wrench,
  denied: Hand, deniedChained: Hand, deniedNotListed: Hand, waiting: Hand, approved: Check, approvedAlways: Check,
  failed: CircleAlert, commandFailed: CircleAlert, continuing: RotateCcw,
};

function tone(phrase: Phrase): string {
  if (phrase === 'error' || phrase === 'doneErrors' || phrase === 'testsFailed') return 'text-danger';
  if (phrase.startsWith('denied') || phrase === 'failed' || phrase === 'commandFailed' || phrase === 'waiting') return 'text-warning';
  if (phrase === 'done' || phrase === 'testsPassed' || phrase === 'edit' || phrase === 'write') return 'text-gemini';
  return 'text-text-muted';
}

/** `/a/long/way/to/file.ts` → `…/file.ts`; the tooltip and the details keep it whole. */
export const shortPaths = (s: string): string => s.replace(/(?<![\w.:/~-])\/(?:[^/\s"'`]+\/){3,}(?=[^/\s"'`])/g, '…/');

const Row = memo(function Row({ item }: { item: ActivityItem }) {
  const t = useT();
  if (item.kind === 'text') return <MarkdownView content={item.text} compact className="min-w-0 break-words py-0.5 text-text" />;
  const Glyph = ICON[item.phrase] ?? SquareTerminal;
  const color = tone(item.phrase);
  const { detail, count = 1 } = item;
  const short = detail && shortPaths(detail);
  // Only files have a plural; the rest repeat the same phrase.
  const label = t(`activity.${item.phrase}`, { count });
  const repeats = count > 1 && item.phrase !== 'read';
  return (
    <div className="flex min-w-0 items-start gap-2 text-[12.5px] leading-relaxed text-text-2">
      <Glyph size={13} className={cx('mt-1 shrink-0', color)} />
      <p className="min-w-0 break-words">
        <span className={color === 'text-text-muted' ? undefined : color}>{detail ? label : label.replace(/:$/, '')}</span>
        {repeats && <span className="text-text-muted"> ×{count}</span>}
        {short && (
          <span className="break-all font-mono text-[11px] text-text-muted" title={detail}>
            {' '}
            {short.length > DETAIL_MAX ? `${short.slice(0, DETAIL_MAX)}…` : short}
          </span>
        )}
        {item.add !== undefined && (
          <span className="font-mono text-[11px]">
            {' '}
            <span className="text-gemini">+{item.add}</span> <span className="text-danger">−{item.del}</span>
          </span>
        )}
      </p>
    </div>
  );
});

/** What the agent is doing, in plain words. Same chunks as `Terminal`, which shows them raw. */
export function AgentActivity({ chunks }: { chunks: string[] }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const read = useRef<{ chunks: string[]; items: ActivityItem[] }>({ chunks: [], items: [] });
  if (read.current.chunks !== chunks) {
    const prev = read.current.chunks;
    const n = prev.length;
    // The store appends, but a backlog or its cap can replace what came before: then read everything again.
    const grew = n > 0 && chunks.length >= n && chunks[0] === prev[0] && chunks[n - 1] === prev[n - 1] && chunks.length !== n;
    read.current = { chunks, items: grew ? readActivity(chunks.slice(n), read.current.items) : readActivity(chunks) };
  }
  const { items } = read.current;
  const from = Math.max(0, items.length - SHOWN);

  useLayoutEffect(() => {
    const el = box.current;
    if (el && atEnd.current) el.scrollTop = el.scrollHeight;
  }, [chunks]);

  return (
    <div className="relative h-full w-full">
      <div
        ref={box}
        role="log"
        aria-label={t('common.agentOutput')}
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="absolute inset-0 flex flex-col gap-1.5 overflow-y-auto rounded-[12px] bg-bg-deep p-3 pt-11"
      >
        {from > 0 && <p className="text-[11px] text-text-muted">{t('activity.earlier', { count: from })}</p>}
        {items.slice(from).map((item, i) => (
          <Row key={from + i} item={item} />
        ))}
      </div>
    </div>
  );
}
