import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestCreate,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  MessageSquareText,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  SquareArrowOutUpRight,
  Stethoscope,
  Terminal,
  Users,
  XCircle,
} from 'lucide-react';
import {
  mergeReadiness,
  parseChecklist,
  type FileDiff,
  type PrCheckRun,
  type PrCommitEntry,
  type PrDetail,
  type PrPanelError,
  type PrReviewComment,
  type PrReviewEntry,
  type PrSummary,
} from '@hub/shared';
import { parsePatchLines, tokenizeCodeLine, type TokenKind } from '../components/diffSyntax';
import { MiniCiBar, PrCiPipeline, summarizeChecks } from '../components/PrCiPipeline';
import { PrCreateModal } from '../components/PrCreateModal';
import { MarkdownView } from '../components/MarkdownView';
import { Glass, Pill, cx } from '../components/primitives';
import { EmptyState } from '../components/EmptyState';
import { Avatar } from '../components/prs/Avatar';
import { ProfileAnchor } from '../components/prs/ProfileAnchor';
import { ViewerProfile } from '../components/prs/ViewerProfile';
import { canBackToDraft, holdEnds, mergeTitleKey, prSnapshotKey, readinessBadge, readinessCommand } from '../components/prs/mergeReadinessUi';
import { useHub } from '../state/store';
import { slotParts, uiText, type UiText } from '../state/uiText';
import { describeMsg, fmt, useT, type MessageKey } from '../i18n';

type UiFilter = 'open' | 'mine' | 'review' | 'drafts' | 'closed';
type DetailTab = 'conversation' | 'changes' | 'commits';
type ReviewChoice = 'approve' | 'request_changes' | 'comment';
type MergeChoice = 'squash' | 'merge' | 'rebase';

const EMPTY_CHECKS: PrCheckRun[] = [];
const EMPTY_REVIEWS: PrReviewEntry[] = [];
const EMPTY_COMMENTS: PrReviewComment[] = [];
const EMPTY_THREADS: PrReviewComment[][] = [];
const EMPTY_COMMITS: PrCommitEntry[] = [];

const TOKEN_CLASS: Record<TokenKind, string> = {
  kw: 'text-[#E3A6FF]',
  str: 'text-[#B8DF9F]',
  num: 'text-[#F0B97A]',
  // i18n-ignore scanner false positive: className, no text
  cmt: 'text-text-muted italic',
  type: 'text-[#89C7F5]',
  var: 'text-[#F5B48A]',
};

const FILE_STATUS_BADGE: Record<FileDiff['status'], { code: string; cls: string }> = {
  added: { code: 'A', cls: 'text-gemini bg-gemini/15 border-gemini/30' },
  modified: { code: 'M', cls: 'text-warning bg-warning/15 border-warning/40' },
  deleted: { code: 'D', cls: 'text-danger bg-danger/12 border-danger/40' },
  renamed: { code: 'R', cls: 'text-blueprint bg-blueprint/12 border-blueprint/40' },
};

const FILTER_OPTIONS: { id: UiFilter; labelKey: MessageKey }[] = [
  { id: 'open', labelKey: 'prs.filter.open' },
  { id: 'mine', labelKey: 'prs.filter.mine' },
  { id: 'review', labelKey: 'prs.filter.review' },
  { id: 'drafts', labelKey: 'prs.filter.drafts' },
  { id: 'closed', labelKey: 'prs.filter.closed' },
];

function ago(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  const sec = Math.max(0, (Date.now() - ts) / 1000);
  if (sec < 86_400 * 30) return fmt.relative(ts);
  return fmt.date(ts, { day: 'numeric', month: 'short' });
}

function reviewBadgeMeta(decision?: PrSummary['reviewDecision']): { labelKey: MessageKey; cls: string } | undefined {
  if (decision === 'APPROVED') {
    return { labelKey: 'prs.reviewBadge.approved', cls: 'border-gemini/30 bg-gemini/15 text-gemini' };
  }
  if (decision === 'CHANGES_REQUESTED') {
    return { labelKey: 'prs.reviewBadge.changes', cls: 'border-danger/40 bg-danger/12 text-danger' };
  }
  if (decision === 'REVIEW_REQUIRED') {
    return { labelKey: 'prs.reviewBadge.pending', cls: 'border-line bg-surface text-text-muted' };
  }
  return undefined;
}

function prStateMeta(pr: PrSummary): { labelKey: MessageKey; cls: string; icon: typeof GitPullRequest } {
  if (pr.state === 'MERGED') {
    return { labelKey: 'prs.state.merged', cls: 'border-blueprint/40 bg-blueprint/12 text-blueprint', icon: GitMerge };
  }
  if (pr.state === 'CLOSED') {
    return { labelKey: 'prs.state.closed', cls: 'border-danger/40 bg-danger/12 text-danger', icon: GitPullRequestClosed };
  }
  if (pr.isDraft) {
    return { labelKey: 'prs.state.draft', cls: 'border-line bg-surface text-text-muted', icon: GitPullRequestDraft };
  }
  return { labelKey: 'prs.state.open', cls: 'border-gemini/30 bg-gemini/15 text-gemini', icon: GitPullRequest };
}

/**
 * Merge state from the repo's own rules (`mergeReadiness`, Fase 24). Nothing for a closed PR, nor for a draft whose
 * state pill already says «Borrador».
 */
export function MergeReadinessBadge({ pr, size = 'md' }: { pr: PrSummary; size?: 'sm' | 'md' }) {
  const t = useT();
  const r = mergeReadiness(pr);
  if (!r || (r.kind === 'draft' && pr.isDraft)) return null;
  const meta = readinessBadge(r);
  return (
    <span
      data-merge-readiness={r.kind}
      className={cx(
        'rounded-full border font-medium',
        size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]',
        meta.cls,
      )}
    >
      {t(meta.labelKey, { base: pr.baseRefName })}
    </span>
  );
}

function errorGuide(
  error: PrPanelError,
  t: (key: MessageKey) => string,
): { title: string; body: string; command?: string } {
  switch (error.code) {
    case 'no-gh':
      return {
        title: t('prs.error.noGhTitle'),
        body: t('prs.error.noGhBody'),
        // i18n-ignore shell command, not translatable
        command: 'brew install gh',
      };
    case 'no-auth':
      return {
        title: t('prs.error.noAuthTitle'),
        body: t('prs.error.noAuthBody'),
        // i18n-ignore shell command, not translatable
        command: 'gh auth login',
      };
    case 'no-remote':
      return {
        title: t('prs.error.noRemoteTitle'),
        body: t('prs.error.noRemoteBody'),
        // i18n-ignore shell command, not translatable
        command: 'git remote -v',
      };
    default:
      return {
        title: t('prs.error.failedTitle'),
        body: describeMsg(error.msg, error.message) || t('prs.error.failedBody'),
      };
  }
}

const HighlightedCode = memo(function HighlightedCode({ text, filePath }: { text: string; filePath: string }) {
  const tokens = useMemo(() => tokenizeCodeLine(text, filePath), [text, filePath]);
  return (
    <>
      {tokens.map((t, i) =>
        t.kind ? (
          <span key={i} className={TOKEN_CLASS[t.kind]}>
            {t.text}
          </span>
        ) : (
          <span key={i}>{t.text}</span>
        ),
      )}
    </>
  );
});

/** A requested reviewer: users get avatar + profile anchor; teams (`org/slug`) are plain text with a team icon. */
export function RequestedReviewer({ name, isTeam }: { name: string; isTeam?: boolean }) {
  if (isTeam) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, maxWidth: '100%' }}>
        <Users size={14} aria-hidden style={{ flexShrink: 0 }} />
        <span className="truncate">{name}</span>
      </span>
    );
  }
  return (
    <ProfileAnchor login={name}>
      <Avatar login={name} size={16} />
      <span className="truncate">@{name}</span>
    </ProfileAnchor>
  );
}

/** Commit author: avatar + anchor only for a real GitHub login, plain git name otherwise. */
export function CommitAuthor({ commit }: { commit: Pick<PrCommitEntry, 'author' | 'authorLogin'> }) {
  if (!commit.authorLogin) return <span className="truncate">{commit.author}</span>;
  return (
    <ProfileAnchor login={commit.authorLogin}>
      <Avatar login={commit.authorLogin} size={16} />
      <span className="truncate">{commit.authorLogin}</span>
    </ProfileAnchor>
  );
}

export const PrListCard = memo(function PrListCard({
  pr,
  selected,
  onSelect,
}: {
  pr: PrSummary;
  selected: boolean;
  onSelect: (number: number) => void;
}) {
  const t = useT();
  const review = reviewBadgeMeta(pr.reviewDecision);
  const state = prStateMeta(pr);
  const visibleLabels = pr.labels.slice(0, 3);
  const extraLabels = pr.labels.length - visibleLabels.length;

  return (
    <button
      type="button"
      onClick={() => onSelect(pr.number)}
      className={cx(
        'w-full rounded-[14px] border p-3 text-left transition-colors',
        selected
          ? 'border-line-strong bg-surface-raised shadow-md'
          : 'border-line bg-glass hover:border-line-strong hover:bg-glass-hover',
      )}
    >
      {/* Row 1: #number + state/draft pill + review badge */}
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-mono text-[11.5px] font-medium text-text-2">#{pr.number}</span>
          {(pr.isDraft || pr.state !== 'OPEN') && (
            <span className={cx('rounded-full border px-2 py-0.5 text-[10px] font-medium', state.cls)}>
              {t(state.labelKey)}
            </span>
          )}
          <MergeReadinessBadge pr={pr} size="sm" />
        </div>
        {review && (
          <span className={cx('rounded-full border px-2 py-0.5 text-[10px] font-medium', review.cls)}>
            {t(review.labelKey)}
          </span>
        )}
      </div>

      {/* Row 2: bold title (2-line clamp) */}
      <p className="mt-1.5 line-clamp-2 text-[13.5px] font-medium leading-snug text-text">{pr.title}</p>

      {/* Optional compact label pills (up to 3) */}
      {visibleLabels.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          {visibleLabels.map((lbl) => {
            const hex = lbl.color && /^[0-9a-fA-F]{6}$/.test(lbl.color) ? `#${lbl.color}` : undefined;
            return (
              <span
                key={lbl.name}
                className="inline-flex max-w-[120px] items-center gap-1 truncate rounded-full border border-line bg-surface/80 px-2 py-0.5 text-[10px] text-text-2"
                title={lbl.name}
              >
                {hex && <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: hex }} aria-hidden />}
                <span className="truncate">{lbl.name}</span>
              </span>
            );
          })}
          {extraLabels > 0 && (
            <span className="rounded-full border border-line bg-surface/60 px-1.5 py-0.5 font-mono text-[10px] text-text-muted">
              +{extraLabels}
            </span>
          )}
        </div>
      )}

      {/* Row 3: author, branches, stats, relative time, linked task */}
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-text-muted">
        <ProfileAnchor login={pr.author} isBot={pr.authorIsBot} focusable={false}>
          <Avatar login={pr.author} size={16} isBot={pr.authorIsBot} />
          <span className="truncate font-medium text-text-2">@{pr.author}</span>
        </ProfileAnchor>
        <span className="truncate font-mono text-[10.5px]" title={`${pr.headRefName} → ${pr.baseRefName}`}>
          {pr.headRefName} → {pr.baseRefName}
        </span>
      </div>

      <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-text-muted">
        <div className="flex items-center gap-2 font-mono text-[10.5px]">
          <span className="text-gemini">+{pr.additions}</span>
          <span className="text-danger">−{pr.deletions}</span>
          <span>·</span>
          <span>{ago(pr.updatedAt)}</span>
        </div>
        {pr.linkedTaskId && (
          <span className="rounded-full border border-gold/60 bg-gold/15 px-2 py-0.5 font-mono text-[10px] text-gold">
            {t('prs.task')}
          </span>
        )}
      </div>

      {/* Row 4: Mini segmented CI bar */}
      <div className="mt-2.5">
        <MiniCiBar checks={pr.checks} />
      </div>
    </button>
  );
});

type PrLastAction = { seq: number; action: string; number?: number; ok: boolean; message: UiText; url?: string };

/** Solid Review popover isolated so toggling never re-renders the whole PR screen. */
export function ReviewPopover({
  prNumber,
  busy,
  submitting,
  lastAction,
  onSubmit,
  onBackToDraft,
  backToDraftRunning = false,
  initialOpen = false,
}: {
  prNumber: number;
  busy: boolean;
  submitting: boolean;
  lastAction?: PrLastAction;
  onSubmit: (event: ReviewChoice, body?: string) => void;
  /** «Volver a borrador»: only passed for an open PR that is not a draft. */
  onBackToDraft?: () => void;
  /** «Volver a borrador» is running (`prActionBusy === 'ready'`): the menu stays open with a spinner. */
  backToDraftRunning?: boolean;
  /** Tests only: render the menu open. */
  initialOpen?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(initialOpen);
  const [confirmDraft, setConfirmDraft] = useState(false);
  const [event, setEvent] = useState<ReviewChoice>('approve');
  const [body, setBody] = useState('');
  const [errorMsg, setErrorMsg] = useState<UiText | undefined>();
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingSeqRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!open) setConfirmDraft(false);
  }, [open]);

  useEffect(() => {
    setOpen(initialOpen);
    setBody('');
    setEvent('approve');
    setErrorMsg(undefined);
    pendingSeqRef.current = undefined;
  }, [prNumber]);

  // Resolve pending review once pr.actionResult arrives: clear & close on success, keep draft + show error on failure.
  useEffect(() => {
    if (pendingSeqRef.current === undefined || !lastAction) return;
    if (lastAction.seq <= pendingSeqRef.current) return;
    if ((lastAction.action !== 'review' && lastAction.action !== 'ready') || lastAction.number !== prNumber) return;
    pendingSeqRef.current = undefined;
    if (lastAction.ok) {
      // «Volver a borrador» keeps a review being written.
      if (lastAction.action === 'review') setBody('');
      setErrorMsg(undefined);
      setOpen(false);
    } else {
      setErrorMsg(lastAction.message);
    }
  }, [lastAction, prNumber]);

  const holding = submitting || backToDraftRunning;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!holding && rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!holding && e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, holding]);

  const needsBody = event === 'request_changes' || event === 'comment';
  const canSubmit = !busy && (!needsBody || body.trim().length > 0);

  const handleSend = () => {
    if (!canSubmit) return;
    setErrorMsg(undefined);
    pendingSeqRef.current = lastAction?.seq ?? 0;
    onSubmit(event, body.trim() || undefined);
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={busy && !open}
        onClick={() => {
          setErrorMsg(undefined);
          setOpen((v) => !v);
        }}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface-raised px-3.5 text-xs font-medium text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
      >
        <span>{t('prs.reviewMenu.trigger')}</span>
        <ChevronDown size={13} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]">
          <p className="label-mono">{t('prs.reviewMenu.heading')}</p>
          <div className="mt-2.5 space-y-1.5">
            {(
              [
                { id: 'approve', label: t('common.approve'), desc: t('prs.reviewMenu.approveDesc'), tone: 'text-gemini' },
                {
                  id: 'request_changes',
                  label: t('common.requestChanges'),
                  desc: t('prs.reviewMenu.requestChangesDesc'),
                  tone: 'text-danger',
                },
                {
                  id: 'comment',
                  label: t('prs.reviewMenu.commentOnly'),
                  desc: t('prs.reviewMenu.commentOnlyDesc'),
                  tone: 'text-text-2',
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.id}
                className={cx(
                  'flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-chip)] border p-2.5 transition-colors',
                  event === opt.id ? 'border-line-strong bg-surface-raised' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <input
                  type="radio"
                  name={`pr-review-${prNumber}`}
                  checked={event === opt.id}
                  onChange={() => {
                    setEvent(opt.id);
                    setErrorMsg(undefined);
                  }}
                  className="mt-0.5 accent-[var(--color-cta)]"
                />
                <div className="min-w-0">
                  <p className={cx('text-xs font-medium', opt.tone)}>{opt.label}</p>
                  <p className="text-[11px] text-text-muted">{opt.desc}</p>
                </div>
              </label>
            ))}
          </div>

          <textarea
            rows={3}
            value={body}
            onChange={(e) => {
              setBody(e.target.value);
              if (errorMsg) setErrorMsg(undefined);
            }}
            placeholder={
              event === 'approve'
                ? t('prs.reviewMenu.approvePlaceholder')
                : t('prs.reviewMenu.feedbackPlaceholder')
            }
            className="mt-3 w-full resize-none rounded-[var(--radius-chip)] border border-line bg-surface px-3 py-2 text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
          />

          {errorMsg && (
            <div className="mt-2.5 rounded-[var(--radius-chip)] border border-danger/40 bg-danger/10 px-2.5 py-2 text-[11.5px] text-danger">
              {uiText(errorMsg)}
            </div>
          )}

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setOpen(false)}
              className="h-8 rounded-full border border-line bg-surface px-3 text-xs text-text-2 hover:text-text disabled:opacity-40"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={!canSubmit}
              onClick={handleSend}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text hover:bg-white disabled:opacity-40"
            >
              {submitting ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
              <span>{submitting ? t('prs.reviewMenu.sending') : t('prs.reviewMenu.send')}</span>
            </button>
          </div>

          {onBackToDraft && (
            <div className="mt-3 border-t border-line pt-3">
              {confirmDraft ? (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 flex-1 text-[11px] text-text-muted">{t('prs.readyAction.backToDraftDesc')}</p>
                  <button
                    type="button"
                    data-pr-back-to-draft-confirm
                    disabled={busy}
                    onClick={() => {
                      setErrorMsg(undefined);
                      pendingSeqRef.current = lastAction?.seq ?? 0;
                      onBackToDraft();
                    }}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs text-text-2 hover:text-text disabled:opacity-40"
                  >
                    {backToDraftRunning && <Loader2 size={12} className="animate-spin" />}
                    <span>{t('prs.readyAction.confirm')}</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-pr-back-to-draft
                  disabled={busy || backToDraftRunning}
                  onClick={() => setConfirmDraft(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs text-text-2 hover:text-text disabled:opacity-40"
                >
                  <GitPullRequestDraft size={12} />
                  <span>{t('prs.readyAction.backToDraft')}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Solid Merge popover isolated so toggling never re-renders the whole PR screen. Off unless the repo's rules allow the merge. */
export function MergePopover({
  pr,
  hasFailedCi,
  busy,
  onSubmit,
}: {
  pr: PrSummary;
  hasFailedCi: boolean;
  busy: boolean;
  onSubmit: (method: MergeChoice, deleteBranch: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [method, setMethod] = useState<MergeChoice>('squash');
  const [deleteBranch, setDeleteBranch] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [pr.number]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const readiness = mergeReadiness(pr);
  const canMerge = readiness?.canMerge ?? false;
  const titleKey = readiness && mergeTitleKey(readiness);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-pr-merge
        disabled={busy || !canMerge}
        title={titleKey ? t(titleKey, { base: pr.baseRefName }) : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-gemini px-3.5 text-xs font-medium text-cta-text transition-opacity hover:opacity-90 disabled:opacity-40"
      >
        <GitMerge size={14} />
        <span>{t('prs.mergeMenu.trigger')}</span>
        <ChevronDown size={13} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]">
          <p className="label-mono">{t('prs.mergeMenu.heading')}</p>

          {hasFailedCi && (
            <div className="mt-2.5 flex items-start gap-2 rounded-[var(--radius-chip)] border border-warning/40 bg-warning/10 p-2.5 text-[11.5px] text-warning">
              <AlertTriangle size={15} className="mt-0.5 shrink-0" />
              <span>{t('prs.mergeMenu.failedCiWarning')}</span>
            </div>
          )}

          <div className="mt-2.5 space-y-1.5">
            {(
              [
                { id: 'squash', label: 'Squash', desc: t('prs.mergeMenu.squashDesc') },
                { id: 'merge', label: 'Merge commit', desc: t('prs.mergeMenu.mergeCommitDesc') },
                { id: 'rebase', label: 'Rebase', desc: t('prs.mergeMenu.rebaseDesc') },
              ] as const
            ).map((opt) => (
              <label
                key={opt.id}
                className={cx(
                  'flex cursor-pointer items-start gap-2.5 rounded-[var(--radius-chip)] border p-2.5 transition-colors',
                  method === opt.id ? 'border-line-strong bg-surface-raised' : 'border-line bg-surface hover:border-line-strong',
                )}
              >
                <input
                  type="radio"
                  name={`pr-merge-${pr.number}`}
                  checked={method === opt.id}
                  onChange={() => setMethod(opt.id)}
                  className="mt-0.5 accent-[var(--color-cta)]"
                />
                <div className="min-w-0">
                  <p className="text-xs font-medium text-text">{opt.label}</p>
                  <p className="text-[11px] text-text-muted">{opt.desc}</p>
                </div>
              </label>
            ))}
          </div>

          <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-[var(--radius-chip)] border border-line bg-surface px-3 py-2 text-xs text-text-2">
            <input
              type="checkbox"
              checked={deleteBranch}
              onChange={(e) => setDeleteBranch(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-cta)]"
            />
            <span>{t('prs.mergeMenu.deleteBranch')}</span>
          </label>

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-8 rounded-full border border-line bg-surface px-3 text-xs text-text-2 hover:text-text"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              disabled={busy || !canMerge}
              onClick={() => {
                onSubmit(method, deleteBranch);
                setOpen(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-gemini px-3.5 text-xs font-medium text-cta-text hover:opacity-90 disabled:opacity-40"
            >
              <GitMerge size={13} />
              <span>{t('prs.mergeMenu.confirm')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * The header's fix for what keeps the PR from merging (Fase 24): «Marcar como listo» on a draft, «Actualizar rama» when
 * behind its base. Same one-click confirmation as Merge; nothing when the PR has no such action.
 */
export function ReadinessActionPopover({
  pr,
  busy,
  busyAction,
  lastAction,
  onSubmit,
}: {
  pr: PrSummary;
  busy: boolean;
  /** The store's `prActionBusy`: spins while this action's command runs. */
  busyAction?: string;
  lastAction?: PrLastAction;
  onSubmit: (action: 'markReady' | 'updateBranch', rebase: boolean) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [rebase, setRebase] = useState(false);
  // After a send, the PR's snapshot: the button stays off until the refreshed PR differs, the command fails or 10 s pass,
  // so a quick second click never fires a second, failing gh call.
  const [hold, setHold] = useState<{ key: string; seq: number } | undefined>();
  const rootRef = useRef<HTMLDivElement>(null);
  const action = mergeReadiness(pr)?.action;
  const snapshot = prSnapshotKey(pr);

  useEffect(() => {
    if (!hold) return;
    if (holdEnds(hold, snapshot, lastAction)) {
      setHold(undefined);
      return;
    }
    const id = window.setTimeout(() => setHold(undefined), 10_000);
    return () => window.clearTimeout(id);
  }, [hold, snapshot, lastAction]);

  useEffect(() => {
    setOpen(false);
    setRebase(false);
  }, [pr.number, action]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!action) return null;
  const label = t(action === 'markReady' ? 'prs.readyAction.markReady' : 'prs.readyAction.updateBranch');
  const Icon = action === 'markReady' ? GitPullRequest : RefreshCw;
  const running = busyAction === (action === 'markReady' ? 'ready' : 'updateBranch') || hold !== undefined;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-pr-ready-action={action}
        disabled={busy || hold !== undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface-raised px-3.5 text-xs font-medium text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
      >
        {running ? <Loader2 size={13} className="animate-spin" /> : <Icon size={13} />}
        <span>{label}</span>
        <ChevronDown size={13} />
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-80 rounded-[var(--radius-card)] border border-line-strong bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]">
          <p className="label-mono">{label}</p>
          <p className="mt-2.5 text-[11px] text-text-muted">
            {t(action === 'markReady' ? 'prs.readyAction.markReadyDesc' : 'prs.readyAction.updateBranchDesc', { base: pr.baseRefName })}
          </p>

          {action === 'updateBranch' && (
            <label className="mt-3 flex cursor-pointer items-center gap-2 rounded-[var(--radius-chip)] border border-line bg-surface px-3 py-2 text-xs text-text-2">
              <input
                type="checkbox"
                checked={rebase}
                onChange={(e) => setRebase(e.target.checked)}
                className="h-4 w-4 accent-[var(--color-cta)]"
              />
              <span>{t('prs.readyAction.rebase')}</span>
            </label>
          )}

          <div className="mt-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="h-8 rounded-full border border-line bg-surface px-3 text-xs text-text-2 hover:text-text"
            >
              {t('common.cancel')}
            </button>
            <button
              type="button"
              data-pr-ready-confirm
              disabled={busy || hold !== undefined}
              onClick={() => {
                setHold({ key: snapshot, seq: lastAction?.seq ?? 0 });
                onSubmit(action, rebase);
                setOpen(false);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text hover:bg-white disabled:opacity-40"
            >
              <Icon size={12} />
              <span>{t('prs.readyAction.confirm')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Inline review thread card with collapsible diffHunk and 1-click agent handoff. */
const ReviewThreadCard = memo(function ReviewThreadCard({
  thread,
  busy,
  onAddressThread,
}: {
  thread: PrReviewComment[];
  busy: boolean;
  onAddressThread: (commentIds: number[]) => void;
}) {
  const t = useT();
  const [hunkOpen, setHunkOpen] = useState(true);
  const first = thread[0];
  const hunkLines = useMemo(() => (first?.diffHunk ? first.diffHunk.split('\n').slice(-10) : []), [first?.diffHunk]);
  const commentIds = useMemo(() => thread.map((c) => c.id), [thread]);

  if (!first) return null;

  return (
    <div className="overflow-hidden rounded-[14px] border border-line bg-surface/60">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3.5 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <FileCode2 size={14} className="shrink-0 text-blueprint" />
          <span className="truncate font-mono text-[12px] text-text" title={first.path}>
            {first.path ?? t('prs.thread.reviewComment')}
            {first.line ? `:${first.line}` : ''}
          </span>
          {first.diffHunk && (
            <button
              type="button"
              onClick={() => setHunkOpen((v) => !v)}
              className="inline-flex items-center gap-1 rounded bg-surface-raised px-1.5 py-0.5 text-[10.5px] text-text-muted hover:text-text"
            >
              {hunkOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>{t('prs.thread.context')}</span>
            </button>
          )}
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => onAddressThread(commentIds)}
          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line-strong bg-surface-raised px-2.5 text-[11px] font-medium text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
        >
          <Sparkles size={11} className="text-gold" />
          <span>{t('prs.thread.addressWithAgent')}</span>
        </button>
      </div>

      {first.diffHunk && hunkOpen && (
        <pre className="overflow-x-auto border-b border-line bg-bg-deep px-3 py-2 font-mono text-[11px] leading-relaxed">
          {hunkLines.map((line, i) => (
            <div
              key={i}
              className={cx(
                'px-1',
                line.startsWith('@@')
                  ? 'text-blueprint'
                  : line.startsWith('+')
                    ? 'bg-gemini/12 text-gemini'
                    : line.startsWith('-')
                      ? 'bg-danger/12 text-danger'
                      : 'text-text-muted',
              )}
            >
              {line || ' '}
            </div>
          ))}
        </pre>
      )}

      <div className="divide-y divide-line">
        {thread.map((comment) => (
          <div key={comment.id} className="px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              <ProfileAnchor login={comment.author}>
                <Avatar login={comment.author} size={16} />
                <span className="truncate font-medium text-text">@{comment.author}</span>
              </ProfileAnchor>
              <span className="text-text-muted" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{ago(comment.createdAt)}</span>
            </div>
            <MarkdownView content={comment.body} compact className="mt-1.5" />
          </div>
        ))}
      </div>
    </div>
  );
});

/** Single file diff card inside the Changes tab. */
const PrFileDiffCard = memo(function PrFileDiffCard({
  file,
  expanded,
  onToggle,
}: {
  file: FileDiff;
  expanded: boolean;
  onToggle: (path: string) => void;
}) {
  const t = useT();
  const badge = FILE_STATUS_BADGE[file.status];
  const lines = useMemo(() => (expanded && file.patch ? parsePatchLines(file.patch) : []), [expanded, file.patch]);

  return (
    <div id={`pr-diff-${encodeURIComponent(file.path)}`} className="overflow-hidden rounded-[14px] border border-line bg-surface/50">
      <button
        type="button"
        onClick={() => onToggle(file.path)}
        className="flex w-full items-center justify-between gap-3 bg-surface px-3.5 py-2.5 text-left transition-colors hover:bg-surface-raised"
      >
        <div className="flex min-w-0 items-center gap-2">
          {expanded ? <ChevronDown size={14} className="shrink-0 text-text-muted" /> : <ChevronRight size={14} className="shrink-0 text-text-muted" />}
          <span className={cx('inline-grid h-5 w-5 shrink-0 place-items-center rounded border font-mono text-[10.5px] font-medium', badge.cls)}>
            {badge.code}
          </span>
          <span className="truncate font-mono text-[12px] text-text" title={file.path}>
            {file.path}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2 font-mono text-[11.5px]">
          <span className="text-gemini">+{file.additions}</span>
          <span className="text-danger">−{file.deletions}</span>
        </div>
      </button>

      {expanded && (
        <div className="overflow-x-auto border-t border-line bg-bg-deep">
          {lines.length === 0 ? (
            <p className="px-4 py-3 font-mono text-xs text-text-muted">
              {t('prs.noPatch')}
            </p>
          ) : (
            <pre className="min-w-max py-1.5 font-mono text-[12px] leading-[1.6] [font-variant-ligatures:none]">
              {lines.map((l) => (
                <div
                  key={l.key}
                  className={cx(
                    'flex px-3',
                    l.kind === 'hunk' && 'mt-1.5 bg-blueprint/10 py-0.5 text-blueprint first:mt-0',
                    l.kind === 'add' && 'bg-gemini/12',
                    l.kind === 'del' && 'bg-danger/12',
                  )}
                >
                  {l.kind === 'hunk' ? (
                    <span>{l.text}</span>
                  ) : (
                    <>
                      <span className="w-9 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                        {l.oldLine ?? ''}
                      </span>
                      <span className="w-9 shrink-0 select-none pr-2 text-right text-[11px] text-text-muted/60">
                        {l.newLine ?? ''}
                      </span>
                      <span
                        className={cx(
                          'w-4 shrink-0 select-none text-center',
                          l.kind === 'add' ? 'text-gemini' : l.kind === 'del' ? 'text-danger' : 'text-text-muted/40',
                        )}
                      >
                        {l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}
                      </span>
                      <span className="text-text-2">
                        <HighlightedCode text={l.text} filePath={file.path} />
                      </span>
                    </>
                  )}
                </div>
              ))}
            </pre>
          )}
        </div>
      )}
    </div>
  );
});

export function PrsScreen() {
  const t = useT();
  const mode = useHub((s) => s.mode);
  const projectName = useHub((s) => s.projectName);
  const repoPath = useHub((s) => s.repoPath);
  const prs = useHub((s) => s.prs);
  const prStateFilter = useHub((s) => s.prStateFilter);
  const prViewerLogin = useHub((s) => s.prViewerLogin);
  const prUpdatedAt = useHub((s) => s.prUpdatedAt);
  const prPollingMs = useHub((s) => s.prPollingMs);
  const prError = useHub((s) => s.prError);
  const prLoading = useHub((s) => s.prLoading);
  const prSelectedNumber = useHub((s) => s.prSelectedNumber);
  const prDetails = useHub((s) => s.prDetails);
  const prDiffs = useHub((s) => s.prDiffs);
  const prDiffErrors = useHub((s) => s.prDiffErrors);
  const prDetailErrors = useHub((s) => s.prDetailErrors);
  const prCheckLogs = useHub((s) => s.prCheckLogs);
  const prActionBusy = useHub((s) => s.prActionBusy);
  const prLastAction = useHub((s) => s.prLastAction);
  const setPrStateFilter = useHub((s) => s.setPrStateFilter);
  const selectPr = useHub((s) => s.selectPr);
  const loadPrDiff = useHub((s) => s.loadPrDiff);
  const loadPrCheckLog = useHub((s) => s.loadPrCheckLog);
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);
  const openDoctor = useHub((s) => s.openDoctor);

  const [uiFilter, setUiFilter] = useState<UiFilter>(() => (prStateFilter === 'closed' ? 'closed' : 'open'));
  const [search, setSearch] = useState('');
  const [detailTab, setDetailTab] = useState<DetailTab>('conversation');
  const [createOpen, setCreateOpen] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [commentError, setCommentError] = useState<UiText | undefined>();
  const [fileFilter, setFileFilter] = useState('');
  const [collapsedFiles, setCollapsedFiles] = useState<Record<string, boolean>>({});
  const [copiedBranch, setCopiedBranch] = useState(false);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [copiedSha, setCopiedSha] = useState<string | undefined>();

  const requestedDetailsRef = useRef<Set<number>>(new Set());
  const requestedDiffsRef = useRef<Set<number>>(new Set());
  const lastWatchKeyRef = useRef<string | undefined>(undefined);
  const pendingCommentRef = useRef<{ prNumber: number; afterSeq: number } | undefined>(undefined);

  // Sync local filter pill if backend filter changes externally (e.g. repo switch).
  useEffect(() => {
    setUiFilter((prev) => {
      if (prStateFilter === 'closed') return 'closed';
      return prev === 'closed' ? 'open' : prev;
    });
  }, [prStateFilter]);

  // Mount / repo change lifecycle: activate live watch before listing so cached replies include pollingMs; pause watch on unmount.
  useEffect(() => {
    if (mode !== 'live') return;
    requestedDetailsRef.current.clear();
    requestedDiffsRef.current.clear();
    const state = useHub.getState();
    const watchKey = `${repoPath ?? ''}|${state.prStateFilter}|${state.prSelectedNumber ?? ''}`;
    lastWatchKeyRef.current = watchKey;
    useHub.setState({ prLoading: true });
    send({ c: 'pr.watch', active: true, state: state.prStateFilter, number: state.prSelectedNumber });
    send({ c: 'pr.list', state: state.prStateFilter });
    return () => {
      lastWatchKeyRef.current = undefined;
      send({ c: 'pr.watch', active: false });
    };
  }, [mode, repoPath, send]);

  // Keep watch updated & ensure detail is fetched once when selection changes without selectPr (e.g. auto-select).
  useEffect(() => {
    if (mode !== 'live') return;
    const watchKey = `${repoPath ?? ''}|${prStateFilter}|${prSelectedNumber ?? ''}`;
    if (lastWatchKeyRef.current !== watchKey) {
      lastWatchKeyRef.current = watchKey;
      send({ c: 'pr.watch', active: true, state: prStateFilter, number: prSelectedNumber });
    }
    if (
      prSelectedNumber !== undefined &&
      !useHub.getState().prDetails[prSelectedNumber] &&
      !requestedDetailsRef.current.has(prSelectedNumber)
    ) {
      requestedDetailsRef.current.add(prSelectedNumber);
      send({ c: 'pr.detail', number: prSelectedNumber });
    }
  }, [mode, repoPath, prStateFilter, prSelectedNumber, send]);

  // Lazy-fetch PR diff once when viewing the Cambios tab on a PR without cached diff.
  useEffect(() => {
    if (mode !== 'live' || detailTab !== 'changes' || prSelectedNumber === undefined) return;
    if (useHub.getState().prDiffs[prSelectedNumber] !== undefined) return;
    if (requestedDiffsRef.current.has(prSelectedNumber)) return;
    requestedDiffsRef.current.add(prSelectedNumber);
    loadPrDiff(prSelectedNumber);
  }, [mode, repoPath, detailTab, prSelectedNumber, loadPrDiff]);

  // Reset per-PR transient states when switching selected PR.
  useEffect(() => {
    setCommentText('');
    setCommentError(undefined);
    pendingCommentRef.current = undefined;
    setFileFilter('');
    setCollapsedFiles({});
  }, [prSelectedNumber]);

  // Clear comment draft only after pr.actionResult succeeds; keep draft and show inline error on failure.
  useEffect(() => {
    const pending = pendingCommentRef.current;
    if (!pending || !prLastAction) return;
    if (prLastAction.seq <= pending.afterSeq) return;
    if (prLastAction.action !== 'comment' || prLastAction.number !== pending.prNumber) return;
    pendingCommentRef.current = undefined;
    if (prLastAction.ok) {
      setCommentText('');
      setCommentError(undefined);
    } else {
      setCommentError(prLastAction.message);
    }
  }, [prLastAction]);

  const filteredPrs = useMemo(() => {
    const viewer = prViewerLogin?.toLowerCase();
    const q = search.trim().toLowerCase();

    return prs.filter((pr) => {
      if (uiFilter === 'mine') {
        if (!viewer || pr.author.toLowerCase() !== viewer) return false;
      } else if (uiFilter === 'review') {
        if (pr.isDraft) return false;
        const requestedMe = viewer ? pr.reviewRequests.some((r) => r.toLowerCase() === viewer) : pr.reviewRequests.length > 0;
        const awaitingReview = pr.reviewDecision === 'REVIEW_REQUIRED' && (!viewer || pr.author.toLowerCase() !== viewer);
        if (!requestedMe && !awaitingReview) return false;
      } else if (uiFilter === 'drafts') {
        if (!pr.isDraft) return false;
      }

      if (!q) return true;
      return (
        pr.title.toLowerCase().includes(q) ||
        `#${pr.number}`.includes(q) ||
        String(pr.number).includes(q) ||
        pr.headRefName.toLowerCase().includes(q) ||
        pr.baseRefName.toLowerCase().includes(q) ||
        pr.author.toLowerCase().includes(q) ||
        pr.labels.some((l) => l.name.toLowerCase().includes(q))
      );
    });
  }, [prs, prViewerLogin, uiFilter, search]);

  const selectedSummary = useMemo(
    () => (prSelectedNumber !== undefined ? prs.find((p) => p.number === prSelectedNumber) : undefined),
    [prs, prSelectedNumber],
  );

  const selectedDetail: PrDetail | undefined =
    prSelectedNumber !== undefined ? prDetails[prSelectedNumber] : undefined;

  const activePr: PrSummary | undefined = selectedDetail ?? selectedSummary;
  const activeChecks = activePr?.checks ?? EMPTY_CHECKS;
  const activeDiff = prSelectedNumber !== undefined ? prDiffs[prSelectedNumber] : undefined;
  // Stored untranslated; painted in the current language.
  const diffError = prSelectedNumber !== undefined ? prDiffErrors[prSelectedNumber] : undefined;
  const detailError = prSelectedNumber !== undefined ? prDetailErrors[prSelectedNumber] : undefined;
  const activeDiffError = diffError === undefined ? undefined : uiText(diffError);
  const activeDetailError = detailError === undefined ? undefined : uiText(detailError);
  const activeReviews = selectedDetail?.reviews ?? EMPTY_REVIEWS;
  const activeComments = selectedDetail?.comments ?? EMPTY_COMMENTS;
  const activeThreads = selectedDetail?.reviewThreads ?? EMPTY_THREADS;
  const activeCommits = selectedDetail?.commits ?? EMPTY_COMMITS;

  const ciStats = useMemo(() => summarizeChecks(activeChecks), [activeChecks]);
  const bodyChecklist = useMemo(() => parseChecklist(selectedDetail?.body), [selectedDetail?.body]);
  const checklistDone = useMemo(() => bodyChecklist.filter((c) => c.checked).length, [bodyChecklist]);

  // Collapse latest review per reviewer so reviewer chips are crisp and deduplicated.
  const latestReviews = useMemo(() => {
    const byAuthor = new Map<string, PrReviewEntry>();
    for (const r of activeReviews) {
      if (r.state === 'DISMISSED' || r.state === 'PENDING') continue;
      byAuthor.set(r.author, r);
    }
    return [...byAuthor.values()];
  }, [activeReviews]);

  const filteredDiffFiles = useMemo(() => {
    if (!activeDiff) return undefined;
    const q = fileFilter.trim().toLowerCase();
    if (!q) return activeDiff;
    return activeDiff.filter((f) => f.path.toLowerCase().includes(q));
  }, [activeDiff, fileFilter]);

  const handleFilterClick = (next: UiFilter) => {
    setUiFilter(next);
    if (next === 'closed') {
      if (prStateFilter !== 'closed') setPrStateFilter('closed');
    } else if (prStateFilter !== 'open') {
      setPrStateFilter('open');
    }
  };

  const handleManualRefresh = () => {
    if (mode !== 'live') return;
    if (prSelectedNumber !== undefined && prDetailErrors[prSelectedNumber]) {
      useHub.setState((s) => ({
        prLoading: true,
        prDetailErrors: { ...s.prDetailErrors, [prSelectedNumber]: undefined },
      }));
    } else {
      useHub.setState({ prLoading: true });
    }
    send({ c: 'pr.list', state: prStateFilter, force: true });
    if (prSelectedNumber !== undefined) {
      send({ c: 'pr.detail', number: prSelectedNumber, force: true });
      if (detailTab === 'changes') {
        loadPrDiff(prSelectedNumber);
      }
    }
  };

  const handleRetryDetail = () => {
    if (mode !== 'live' || prSelectedNumber === undefined) return;
    useHub.setState((s) => ({
      prDetailErrors: { ...s.prDetailErrors, [prSelectedNumber]: undefined },
    }));
    requestedDetailsRef.current.add(prSelectedNumber);
    send({ c: 'pr.detail', number: prSelectedNumber, force: true });
  };

  const handleRetryDiff = () => {
    if (mode !== 'live' || prSelectedNumber === undefined) return;
    requestedDiffsRef.current.add(prSelectedNumber);
    loadPrDiff(prSelectedNumber);
  };

  const handleSelectPr = useCallback(
    (num: number) => {
      requestedDetailsRef.current.add(num);
      selectPr(num);
    },
    [selectPr],
  );

  const handleTabChange = (tab: DetailTab) => {
    setDetailTab(tab);
  };

  const handleLoadLog = useCallback(
    (runId: string, checkName?: string) => {
      if (prSelectedNumber === undefined) return;
      loadPrCheckLog(prSelectedNumber, runId, checkName);
    },
    [prSelectedNumber, loadPrCheckLog],
  );

  const handleRerunCheck = useCallback(
    (runId: string, failedOnly: boolean) => {
      if (prSelectedNumber === undefined) return;
      useHub.setState({ prActionBusy: 'rerun' });
      send({ c: 'pr.rerunCheck', number: prSelectedNumber, runId, failedOnly });
    },
    [prSelectedNumber, send],
  );

  const handleFixCi = useCallback(
    (opts: { runId?: string; checkName?: string; logExcerpt?: string }) => {
      if (prSelectedNumber === undefined) return;
      useHub.setState({ prActionBusy: 'fixCi' });
      send({
        c: 'pr.fixCi',
        number: prSelectedNumber,
        runId: opts.runId,
        checkName: opts.checkName,
        logExcerpt: opts.logExcerpt,
      });
    },
    [prSelectedNumber, send],
  );

  const handleAddressReview = useCallback(
    (commentIds?: number[]) => {
      if (prSelectedNumber === undefined) return;
      useHub.setState({ prActionBusy: 'addressReview' });
      send({ c: 'pr.addressReview', number: prSelectedNumber, commentIds });
    },
    [prSelectedNumber, send],
  );

  const handleCheckoutTask = () => {
    if (!activePr) return;
    useHub.setState({ prActionBusy: 'checkout' });
    send({ c: 'pr.checkoutTask', number: activePr.number });
  };

  const handleReviewSubmit = (event: ReviewChoice, body?: string) => {
    if (!activePr) return;
    useHub.setState({ prActionBusy: 'review' });
    send({ c: 'pr.review', number: activePr.number, event, body });
  };

  const handleReadyAction = (action: 'markReady' | 'updateBranch' | 'backToDraft', rebase?: boolean) => {
    if (!activePr) return;
    useHub.setState({ prActionBusy: action === 'updateBranch' ? 'updateBranch' : 'ready' });
    send(readinessCommand(activePr.number, action, rebase));
  };

  const handleMergeSubmit = (method: MergeChoice, deleteBranch: boolean) => {
    if (!activePr) return;
    useHub.setState({ prActionBusy: 'merge' });
    send({ c: 'pr.merge', number: activePr.number, method, deleteBranch });
  };

  const handlePostComment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePr || !commentText.trim() || prActionBusy) return;
    setCommentError(undefined);
    pendingCommentRef.current = {
      prNumber: activePr.number,
      afterSeq: useHub.getState().prLastAction?.seq ?? 0,
    };
    useHub.setState({ prActionBusy: 'comment' });
    send({ c: 'pr.comment', number: activePr.number, body: commentText.trim() });
  };

  const handleCopyBranch = (branch: string) => {
    void navigator.clipboard?.writeText(branch).catch(() => undefined);
    setCopiedBranch(true);
    window.setTimeout(() => setCopiedBranch(false), 1500);
  };

  const handleToggleFile = useCallback((path: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [path]: !prev[path] }));
  }, []);

  const handleJumpToFile = (path: string) => {
    setCollapsedFiles((prev) => ({ ...prev, [path]: false }));
    const el = document.getElementById(`pr-diff-${encodeURIComponent(path)}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Simulated mode notice
  if (mode !== 'live') {
    const unavailableBody = slotParts(t, 'prs.unavailableBody', 'cmd');
    return (
      <div className="grid flex-1 place-items-center p-6">
        <Glass className="max-w-lg p-6 text-center">
          <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-surface text-text-muted">
            <GitPullRequest size={22} />
          </div>
          <h2 className="mt-4 text-lg font-medium text-text">{t('prs.unavailableTitle')}</h2>
          <p className="mt-2 text-sm text-text-2">
            {unavailableBody[0]}
            {/* i18n-ignore CLI binary name */}
            <code>gh</code>
            {unavailableBody[1]}
          </p>
        </Glass>
      </div>
    );
  }

  // Diagnostic setup / error card when no PRs could be loaded
  if (prError && prs.length === 0) {
    const guide = errorGuide(prError, t);
    return (
      <div className="grid flex-1 place-items-center p-6">
        <Glass className="w-full max-w-xl p-6">
          <div className="flex items-start gap-3">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-warning/15 text-warning">
              <AlertTriangle size={20} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="label-mono text-warning">{t('prs.setupTitle')}</p>
              <h2 className="mt-1 text-lg font-medium text-text">{guide.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-text-2">{guide.body}</p>

              {prError.message && prError.code !== 'error' && (
                <p className="mt-2 rounded-lg border border-line bg-bg-deep px-3 py-2 font-mono text-[11.5px] text-text-muted">
                  {describeMsg(prError.msg, prError.message)}
                </p>
              )}

              {guide.command && (
                <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-line bg-bg-deep px-3.5 py-2.5">
                  <div className="flex items-center gap-2 font-mono text-xs text-text">
                    <Terminal size={14} className="text-text-muted" />
                    <span>{guide.command}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(guide.command!).catch(() => undefined);
                      setCopiedCmd(true);
                      window.setTimeout(() => setCopiedCmd(false), 1600);
                    }}
                    className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs text-text-2 hover:text-text"
                  >
                    {copiedCmd ? <Check size={13} className="text-gemini" /> : <Copy size={13} />}
                    <span>{copiedCmd ? t('common.copied') : t('common.copy')}</span>
                  </button>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center gap-2.5">
                <Pill variant="cta" onClick={() => openDoctor('doctor')}>
                  <Stethoscope size={15} />
                  <span>{t('prs.openDoctor')}</span>
                </Pill>
                <Pill variant="glass" onClick={handleManualRefresh} disabled={prLoading}>
                  <RefreshCw size={15} className={cx(prLoading && 'animate-spin')} />
                  <span>{t('common.retry')}</span>
                </Pill>
              </div>
            </div>
          </div>
        </Glass>
      </div>
    );
  }

  const isFastPoll = prPollingMs === 15_000;
  const pollSeconds = prPollingMs ? Math.round(prPollingMs / 1000) : undefined;
  const conversationCount = activeComments.length + activeThreads.length + latestReviews.length;
  const changesCount = activeDiff?.length ?? activePr?.changedFiles ?? 0;
  const commitsCount = activeCommits.length;
  const hasReviewFeedback = latestReviews.length > 0 || activeThreads.length > 0;

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 gap-4">
      {/* Left column: PR list & filters */}
      <aside className="flex w-[348px] shrink-0 min-h-0 flex-col gap-3">
        {/* Top header row */}
        <div className="flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-line bg-glass p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
              <div className="flex min-w-0 items-center gap-2">
                <h1 className="text-[16px] font-medium text-text">{t('prs.title')}</h1>
                {projectName && (
                  <span className="truncate rounded-md border border-line bg-surface/80 px-1.5 py-0.5 font-mono text-[10.5px] text-text-muted">
                    {projectName}
                  </span>
                )}
              </div>
              <ViewerProfile />
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                title={t('prs.refreshTitle')}
                aria-label={t('prs.refreshAria')}
                onClick={handleManualRefresh}
                disabled={prLoading}
                className="grid h-8 w-8 place-items-center rounded-full border border-line bg-surface/70 text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-50"
              >
                <RefreshCw size={14} className={cx(prLoading && 'animate-spin')} />
              </button>
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-8 items-center gap-1 rounded-full bg-cta px-3 text-xs font-medium text-cta-text transition-colors hover:bg-white"
              >
                <GitPullRequestCreate size={13} />
                <span>{t('prs.createPr')}</span>
              </button>
            </div>
          </div>

          {/* Live status indicator + updated timestamp + count */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex min-w-0 items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-gemini/30 bg-gemini/12 px-2.5 py-0.5 font-mono text-[10.5px] text-gemini">
                <span
                  className={cx('h-1.5 w-1.5 rounded-full bg-gemini', isFastPoll && 'animate-pulse')}
                  aria-hidden
                />
                <span>{pollSeconds ? t('prs.liveEvery', { seconds: pollSeconds }) : t('prs.live')}</span>
              </span>
              {prUpdatedAt && (
                <span className="truncate text-[10.5px] text-text-muted" title={prUpdatedAt}>
                  {t('prs.updated', { when: ago(prUpdatedAt) })}
                </span>
              )}
            </div>
            <span className="shrink-0 font-mono text-text-muted">
              {t('prs.count', { n: filteredPrs.length })}
            </span>
          </div>

          {/* Filter pills row */}
          <div className="flex flex-wrap gap-1">
            {FILTER_OPTIONS.map((f) => {
              const active = uiFilter === f.id;
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => handleFilterClick(f.id)}
                  className={cx(
                    'rounded-full px-2.5 py-1 text-[11.5px] transition-colors',
                    active
                      ? 'bg-cta font-medium text-cta-text'
                      : 'border border-line bg-surface/60 text-text-2 hover:border-line-strong hover:text-text',
                  )}
                >
                  {t(f.labelKey)}
                </button>
              );
            })}
          </div>

          {/* Instant search input */}
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('prs.searchPlaceholder')}
              className="h-9 w-full rounded-[var(--radius-chip)] border border-line bg-surface/80 pl-9 pr-3 text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
            />
          </div>
        </div>

        {/* Non-blocking error strip if cached PRs still exist */}
        {prError && prs.length > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-[11.5px] text-warning">
            <span className="truncate">{describeMsg(prError.msg, prError.message)}</span>
            <button type="button" onClick={handleManualRefresh} className="shrink-0 underline">
              {t('common.retry')}
            </button>
          </div>
        )}

        {/* Scrollable PR list */}
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pr-0.5">
          {prLoading && prs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-[var(--radius-card)] border border-line bg-glass py-12 text-center">
              <Loader2 size={20} className="animate-spin text-text-muted" />
              <p className="text-xs text-text-muted">{t('prs.loadingList')}</p>
            </div>
          ) : filteredPrs.length === 0 && !search.trim() ? (
            <EmptyState
              pose="fishing"
              title={t('empty.prs')}
              hint={uiFilter === 'mine' ? t('prs.empty.mine') : uiFilter === 'review' ? t('prs.empty.review') : uiFilter === 'drafts' ? t('prs.empty.drafts') : t('prs.empty.default')}
              action={uiFilter === 'mine' || uiFilter === 'review' || uiFilter === 'drafts' ? undefined : { label: t('prs.createPr'), onClick: () => setCreateOpen(true) }}
            />
          ) : filteredPrs.length === 0 ? (
            <div className="rounded-[var(--radius-card)] border border-line bg-glass px-4 py-10 text-center">
              <p className="text-sm font-medium text-text-2">{t('prs.empty.title')}</p>
              <p className="mt-1 text-xs text-text-muted">
                {search.trim()
                  ? t('prs.empty.search')
                  : uiFilter === 'mine'
                    ? t('prs.empty.mine')
                    : uiFilter === 'review'
                      ? t('prs.empty.review')
                      : uiFilter === 'drafts'
                        ? t('prs.empty.drafts')
                        : t('prs.empty.default')}
              </p>
            </div>
          ) : (
            filteredPrs.map((pr) => (
              <PrListCard
                key={pr.number}
                pr={pr}
                selected={pr.number === prSelectedNumber}
                onSelect={handleSelectPr}
              />
            ))
          )}
        </div>
      </aside>

      {/* Right detail pane */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-card)] border border-line bg-glass">
        {!activePr ? (
          <div className="grid flex-1 place-items-center p-8 text-center">
            <div className="max-w-md">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-surface text-text-muted">
                <GitPullRequest size={22} />
              </div>
              <p className="mt-4 text-sm font-medium text-text">
                {t('prs.selectPr')}
              </p>
              <p className="mt-1.5 text-xs text-text-muted">
                {t('prs.selectPrHint')}
              </p>
            </div>
          </div>
        ) : (
          <>
            {/* Sticky header */}
            <header className="shrink-0 border-b border-line p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const state = prStateMeta(activePr);
                      const StateIcon = state.icon;
                      return (
                        <span className={cx('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-medium', state.cls)}>
                          <StateIcon size={12} />
                          {t(state.labelKey)}
                        </span>
                      );
                    })()}
                    <span className="font-mono text-xs text-text-muted">#{activePr.number}</span>
                    <MergeReadinessBadge pr={activePr} />
                  </div>

                  <h2 className="mt-2 text-[17px] font-medium leading-snug text-text">{activePr.title}</h2>

                  <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
                    <button
                      type="button"
                      title={t('prs.copyBranch')}
                      onClick={() => handleCopyBranch(activePr.headRefName)}
                      className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface/80 px-2 py-0.5 font-mono text-[11.5px] text-text-2 transition-colors hover:border-line-strong hover:text-text"
                    >
                      <GitBranch size={12} className="text-blueprint" />
                      <span className="truncate">
                        {activePr.headRefName} → {activePr.baseRefName}
                      </span>
                      {copiedBranch ? <Check size={11} className="text-gemini" /> : <Copy size={11} className="text-text-muted" />}
                    </button>

                    <span className="flex min-w-0 items-center gap-1.5">
                      <span style={{ flexShrink: 0 }}>{t('prs.by')}</span>
                      <ProfileAnchor login={activePr.author} isBot={activePr.authorIsBot}>
                        <Avatar login={activePr.author} size={28} isBot={activePr.authorIsBot} />
                        <strong className="truncate font-medium text-text-2">@{activePr.author}</strong>
                      </ProfileAnchor>
                    </span>

                    <span className="font-mono text-[11.5px]">
                      <span className="text-gemini">+{activePr.additions}</span>{' '}
                      <span className="text-danger">−{activePr.deletions}</span> ·{' '}
                      {t('prs.filesCount', { n: activePr.changedFiles })}
                    </span>

                    <span>{t('prs.updatedInline', { when: ago(activePr.updatedAt) })}</span>
                  </div>
                </div>

                {/* Action buttons bar */}
                <div className="flex shrink-0 flex-wrap items-center gap-2">
                  {activePr.linkedTaskId ? (
                    <button
                      type="button"
                      onClick={() => openTask(activePr.linkedTaskId)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-gold/60 bg-gold/15 px-3.5 text-xs font-medium text-gold transition-colors hover:bg-glass-hover"
                    >
                      <SquareArrowOutUpRight size={13} />
                      <span>{t('prs.openTask')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={Boolean(prActionBusy)}
                      onClick={handleCheckoutTask}
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line-strong bg-surface-raised px-3.5 text-xs font-medium text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
                    >
                      {prActionBusy === 'checkout' ? <Loader2 size={13} className="animate-spin" /> : <Code2 size={13} />}
                      <span>{t('prs.checkoutTask')}</span>
                    </button>
                  )}

                  {activePr.url && (
                    <a
                      href={activePr.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface/80 px-3 text-xs text-text-2 transition-colors hover:border-line-strong hover:text-text"
                    >
                      <ExternalLink size={13} />
                      {/* i18n-ignore proper name */}
                      <span>GitHub</span>
                    </a>
                  )}

                  {activePr.state === 'OPEN' && (
                    <>
                      <ReadinessActionPopover
                        pr={activePr}
                        busy={Boolean(prActionBusy)}
                        busyAction={prActionBusy}
                        lastAction={prLastAction}
                        onSubmit={handleReadyAction}
                      />
                      <ReviewPopover
                        prNumber={activePr.number}
                        busy={Boolean(prActionBusy)}
                        submitting={prActionBusy === 'review'}
                        lastAction={prLastAction}
                        onSubmit={handleReviewSubmit}
                        onBackToDraft={canBackToDraft(activePr) ? () => handleReadyAction('backToDraft') : undefined}
                        backToDraftRunning={prActionBusy === 'ready'}
                      />
                      <MergePopover
                        pr={activePr}
                        hasFailedCi={ciStats.failed > 0}
                        busy={Boolean(prActionBusy)}
                        onSubmit={handleMergeSubmit}
                      />
                    </>
                  )}
                </div>
              </div>
            </header>

            {/* Scrollable detail body */}
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              {/* Protagonist CI Pipeline always visible at top */}
              <PrCiPipeline
                prNumber={activePr.number}
                checks={activeChecks}
                checkLogs={prCheckLogs}
                actionBusy={prActionBusy}
                onLoadLog={handleLoadLog}
                onRerun={handleRerunCheck}
                onFixCi={handleFixCi}
              />

              {/* Sub-tabs bar */}
              <div className="flex flex-wrap items-center gap-1 border-b border-line pb-2">
                {(
                  [
                    { id: 'conversation', label: t('prs.tabs.conversation', { n: conversationCount }), icon: MessageSquare },
                    { id: 'changes', label: t('prs.tabs.changes', { n: changesCount }), icon: FileCode2 },
                    { id: 'commits', label: t('prs.tabs.commits', { n: commitsCount }), icon: GitCommitHorizontal },
                  ] as const
                ).map((tab) => {
                  const TabIcon = tab.icon;
                  const active = detailTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => handleTabChange(tab.id)}
                      className={cx(
                        'inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-xs transition-colors',
                        active
                          ? 'bg-cta font-medium text-cta-text'
                          : 'text-text-2 hover:bg-surface-raised hover:text-text',
                      )}
                    >
                      <TabIcon size={13} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Tab 1: Conversation and reviews */}
              {detailTab === 'conversation' && (
                <div className="space-y-4">
                  {/* PR description + optional GFM checklist progress */}
                  <div className="rounded-[14px] border border-line bg-surface/60 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <p className="label-mono">{t('prs.description')}</p>
                      {bodyChecklist.length > 0 && (
                        <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 font-mono text-[10.5px] text-text-2">
                          {t('prs.checklist', { done: checklistDone, total: bodyChecklist.length })}
                        </span>
                      )}
                    </div>

                    {!selectedDetail ? (
                      activeDetailError ? (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2.5 text-xs text-danger">
                          <span className="min-w-0 flex-1 break-words">
                            {t('prs.detailLoadFailed', { error: activeDetailError })}
                          </span>
                          <button
                            type="button"
                            onClick={handleRetryDetail}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-danger/40 bg-surface px-2.5 text-[11.5px] font-medium text-text transition-colors hover:bg-surface-raised"
                          >
                            <RefreshCw size={11} />
                            <span>{t('common.retry')}</span>
                          </button>
                        </div>
                      ) : (
                        <div className="mt-3 flex items-center gap-2 text-xs text-text-muted">
                          <Loader2 size={14} className="animate-spin" />
                          <span>{t('prs.detailLoading')}</span>
                        </div>
                      )
                    ) : selectedDetail.body?.trim() ? (
                      <>
                        {bodyChecklist.length > 0 && (
                          <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-surface-raised">
                            <div
                              className="h-full rounded-full bg-gemini transition-all"
                              style={{ width: `${Math.round((checklistDone / bodyChecklist.length) * 100)}%` }}
                            />
                          </div>
                        )}
                        <MarkdownView content={selectedDetail.body} className="mt-3" />
                      </>
                    ) : (
                      <p className="mt-2 text-xs text-text-muted">{t('prs.noDescription')}</p>
                    )}
                  </div>

                  {/* Reviewers chips + global "Atender feedback con agente" CTA */}
                  {(hasReviewFeedback || activePr.reviewRequests.length > 0) && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-line bg-surface/60 p-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="label-mono mr-1">{t('prs.reviews')}</span>
                        {latestReviews.map((rev) => {
                          const meta: { icon: typeof CheckCircle2; cls: string; labelKey: MessageKey } =
                            rev.state === 'APPROVED'
                              ? { icon: CheckCircle2, cls: 'border-gemini/30 bg-gemini/15 text-gemini', labelKey: 'prs.reviewApproved' }
                              : rev.state === 'CHANGES_REQUESTED'
                                ? { icon: XCircle, cls: 'border-danger/40 bg-danger/12 text-danger', labelKey: 'prs.reviewChangesRequested' }
                                : { icon: MessageSquareText, cls: 'border-line bg-surface text-text-2', labelKey: 'prs.reviewCommented' };
                          const Icon = meta.icon;
                          const metaLabel = t(meta.labelKey);
                          return (
                            <span
                              key={rev.id}
                              title={rev.body || `${rev.author}: ${metaLabel}`}
                              className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px]', meta.cls)}
                              style={{ minWidth: 0, maxWidth: '100%' }}
                            >
                              <Icon size={12} style={{ flexShrink: 0 }} />
                              <ProfileAnchor login={rev.author}>
                                <Avatar login={rev.author} size={16} />
                                <span className="truncate font-medium">@{rev.author}</span>
                              </ProfileAnchor>
                              <span style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>· {metaLabel}</span>
                            </span>
                          );
                        })}
                        {activePr.reviewRequests.map((req) => (
                          <span
                            key={req}
                            className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[11.5px] text-text-muted"
                            style={{ minWidth: 0, maxWidth: '100%' }}
                          >
                            <RequestedReviewer name={req} isTeam={activePr.reviewRequestTeams?.includes(req)} />
                            <span style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>· {t('prs.reviewBadge.pending')}</span>
                          </span>
                        ))}
                      </div>

                      {hasReviewFeedback && (
                        <button
                          type="button"
                          disabled={Boolean(prActionBusy)}
                          onClick={() => handleAddressReview()}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text transition-colors hover:bg-white disabled:opacity-40"
                        >
                          {prActionBusy === 'addressReview' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
                          <span>{t('prs.addressFeedback')}</span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Inline review threads */}
                  {activeThreads.length > 0 && (
                    <div className="space-y-3">
                      <p className="label-mono">{t('prs.threads', { n: activeThreads.length })}</p>
                      {activeThreads.map((thread, idx) => (
                        <ReviewThreadCard
                          key={thread[0]?.id ?? idx}
                          thread={thread}
                          busy={Boolean(prActionBusy)}
                          onAddressThread={handleAddressReview}
                        />
                      ))}
                    </div>
                  )}

                  {/* Review summary bodies (if any review included a top-level comment) */}
                  {latestReviews.some((r) => r.body?.trim()) && (
                    <div className="space-y-2.5">
                      <p className="label-mono">{t('prs.reviewNotes')}</p>
                      {latestReviews
                        .filter((r) => r.body?.trim())
                        .map((rev) => (
                          <div key={rev.id} className="rounded-[14px] border border-line bg-surface/60 px-4 py-3">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <ProfileAnchor login={rev.author}>
                                <Avatar login={rev.author} size={16} />
                                <span className="truncate font-medium text-text">@{rev.author}</span>
                              </ProfileAnchor>
                              <span className="text-text-muted" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{ago(rev.submittedAt)}</span>
                            </div>
                            <MarkdownView content={rev.body} compact className="mt-1.5" />
                          </div>
                        ))}
                    </div>
                  )}

                  {/* General PR comments */}
                  {activeComments.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="label-mono">{t('prs.comments', { n: activeComments.length })}</p>
                      {activeComments.map((c) => (
                        <div key={c.id} className="rounded-[14px] border border-line bg-surface/60 px-4 py-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <ProfileAnchor login={c.author}>
                              <Avatar login={c.author} size={16} />
                              <span className="truncate font-medium text-text">@{c.author}</span>
                            </ProfileAnchor>
                            <span className="text-text-muted" style={{ flexShrink: 0, whiteSpace: 'nowrap' }}>{ago(c.createdAt)}</span>
                          </div>
                          <MarkdownView content={c.body} compact className="mt-1.5" />
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Quick comment composer */}
                  <form onSubmit={handlePostComment} className="rounded-[14px] border border-line bg-surface/60 p-3.5">
                    <label className="label-mono block" htmlFor="pr-new-comment">
                      {t('prs.newComment')}
                    </label>
                    <textarea
                      id="pr-new-comment"
                      rows={3}
                      value={commentText}
                      onChange={(e) => {
                        setCommentText(e.target.value);
                        if (commentError) setCommentError(undefined);
                      }}
                      placeholder={t('prs.commentPlaceholder')}
                      className="mt-2 w-full resize-y rounded-[var(--radius-chip)] border border-line bg-surface px-3 py-2 text-xs leading-relaxed text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
                    />
                    {commentError && (
                      <div className="mt-2 rounded-[var(--radius-chip)] border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                        {uiText(commentError)}
                      </div>
                    )}
                    <div className="mt-2.5 flex justify-end">
                      <button
                        type="submit"
                        disabled={!commentText.trim() || Boolean(prActionBusy)}
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-cta px-4 text-xs font-medium text-cta-text transition-colors hover:bg-white disabled:opacity-40"
                      >
                        {prActionBusy === 'comment' ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
                        <span>{t('prs.postComment')}</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Tab 2: Changes (files) */}
              {detailTab === 'changes' && (
                <div className="space-y-3">
                  {activeDiff === undefined ? (
                    activeDiffError ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-danger/40 bg-danger/10 px-4 py-3 text-xs text-danger">
                        <span className="min-w-0 flex-1 break-words">
                          {t('prs.diffLoadFailed', { error: activeDiffError })}
                        </span>
                        <button
                          type="button"
                          onClick={handleRetryDiff}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-danger/40 bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-raised"
                        >
                          <RefreshCw size={12} />
                          <span>{t('common.retry')}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center gap-2 rounded-[14px] border border-line bg-surface/50 py-10 text-xs text-text-muted">
                        <Loader2 size={15} className="animate-spin" />
                        <span>{t('prs.diffLoading')}</span>
                      </div>
                    )
                  ) : activeDiff.length === 0 ? (
                    <div className="rounded-[14px] border border-line bg-surface/50 py-10 text-center text-xs text-text-muted">
                      {t('prs.noChanges')}
                    </div>
                  ) : (
                    <>
                      {activeDiffError && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
                          <span className="min-w-0 flex-1 break-words">
                            {t('prs.diffRefreshFailed', { error: activeDiffError })}
                          </span>
                          <button
                            type="button"
                            onClick={handleRetryDiff}
                            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-danger/40 bg-surface px-2.5 text-[11.5px] font-medium text-text hover:bg-surface-raised"
                          >
                            <RefreshCw size={11} />
                            <span>{t('common.retry')}</span>
                          </button>
                        </div>
                      )}
                      {/* File filter + quick jump strip */}
                      <div className="space-y-2 rounded-[14px] border border-line bg-surface/60 p-3">
                        <div className="relative">
                          <Search size={13} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-text-muted" />
                          <input
                            type="text"
                            value={fileFilter}
                            onChange={(e) => setFileFilter(e.target.value)}
                            placeholder={t('prs.filterFiles')}
                            className="h-8 w-full rounded-[var(--radius-chip)] border border-line bg-surface pl-9 pr-3 font-mono text-xs text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
                          />
                        </div>
                        <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto pt-1">
                          {(filteredDiffFiles ?? activeDiff).map((f) => {
                            const badge = FILE_STATUS_BADGE[f.status];
                            return (
                              <button
                                key={f.path}
                                type="button"
                                onClick={() => handleJumpToFile(f.path)}
                                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 font-mono text-[11px] text-text-2 transition-colors hover:border-line-strong hover:text-text"
                              >
                                <span className={cx('rounded px-1 text-[10px] font-medium', badge.cls)}>{badge.code}</span>
                                <span className="truncate">{f.path}</span>
                                <span className="text-gemini">+{f.additions}</span>
                                <span className="text-danger">−{f.deletions}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Unified file diff cards */}
                      <div className="space-y-3">
                        {(filteredDiffFiles ?? activeDiff).map((file) => (
                          <PrFileDiffCard
                            key={file.path}
                            file={file}
                            expanded={!collapsedFiles[file.path]}
                            onToggle={handleToggleFile}
                          />
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Tab 3: Commits */}
              {detailTab === 'commits' && (
                <div className="overflow-hidden rounded-[14px] border border-line bg-surface/60">
                  {!selectedDetail ? (
                    activeDetailError ? (
                      <div className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs text-danger">
                        <span className="min-w-0 flex-1 break-words">
                          {t('prs.commitsLoadFailed', { error: activeDetailError })}
                        </span>
                        <button
                          type="button"
                          onClick={handleRetryDetail}
                          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-danger/40 bg-surface px-3 text-xs font-medium text-text transition-colors hover:bg-surface-raised"
                        >
                          <RefreshCw size={12} />
                          <span>{t('common.retry')}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center gap-2 py-10 text-xs text-text-muted">
                        <Loader2 size={15} className="animate-spin" />
                        <span>{t('prs.commitsLoading')}</span>
                      </div>
                    )
                  ) : activeCommits.length === 0 ? (
                    <p className="py-10 text-center text-xs text-text-muted">{t('prs.noCommits')}</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {activeCommits.map((commit) => {
                        const shortSha = commit.oid.slice(0, 7);
                        const isCopied = copiedSha === commit.oid;
                        return (
                          <li key={commit.oid} className="flex items-center justify-between gap-3 px-4 py-3">
                            <div className="flex min-w-0 items-center gap-3">
                              <GitCommitHorizontal size={15} className="shrink-0 text-text-muted" />
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-text" title={commit.messageHeadline}>
                                  {commit.messageHeadline}
                                </p>
                                <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-text-muted">
                                  <CommitAuthor commit={commit} />
                                  <span style={{ flexShrink: 0 }}>· {ago(commit.committedDate)}</span>
                                </p>
                              </div>
                            </div>

                            <button
                              type="button"
                              title={t('prs.copySha')}
                              onClick={() => {
                                void navigator.clipboard?.writeText(commit.oid).catch(() => undefined);
                                setCopiedSha(commit.oid);
                                window.setTimeout(
                                  () => setCopiedSha((prev) => (prev === commit.oid ? undefined : prev)),
                                  1500,
                                );
                              }}
                              className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-2 font-mono text-[11px] text-text-2 transition-colors hover:border-line-strong hover:text-text"
                            >
                              <span>{shortSha}</span>
                              {isCopied ? <Check size={11} className="text-gemini" /> : <Copy size={11} className="text-text-muted" />}
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </section>

      {createOpen && <PrCreateModal open={createOpen} onClose={() => setCreateOpen(false)} />}
    </div>
  );
}
