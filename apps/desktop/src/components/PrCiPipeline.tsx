import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  MinusCircle,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Terminal,
  XCircle,
} from 'lucide-react';
import type { PrCheckRun } from '@hub/shared';
import { useT, type MessageKey } from '../i18n';
import { uiText, type UiText } from '../state/uiText';
import { cx } from './primitives';

export interface PrCheckLogEntry {
  log: string;
  truncated: boolean;
  loading?: boolean;
  error?: UiText;
}

export interface PrCiPipelineProps {
  prNumber: number;
  checks: PrCheckRun[];
  checkLogs: Record<string, PrCheckLogEntry>;
  actionBusy?: string;
  onLoadLog: (runId: string, checkName?: string) => void;
  onRerun: (runId: string, failedOnly: boolean) => void;
  onFixCi: (opts: { runId?: string; checkName?: string; logExcerpt?: string }) => void;
}

export type CheckBucket = 'failed' | 'running' | 'passed' | 'skipped';

const ERROR_LINE_RE = /error|fail|exception|✖|✗|fatal|assertion/i;
const WARN_LINE_RE = /warn/i;

export function classifyCheck(check: PrCheckRun): CheckBucket {
  if (check.status === 'in_progress' || check.status === 'queued') return 'running';
  if (check.conclusion === 'failure' || check.conclusion === 'timed_out' || check.conclusion === 'action_required') {
    return 'failed';
  }
  if (check.conclusion === 'success') return 'passed';
  return 'skipped';
}

export function summarizeChecks(checks: PrCheckRun[]): {
  total: number;
  passed: number;
  failed: number;
  running: number;
  skipped: number;
} {
  let passed = 0;
  let failed = 0;
  let running = 0;
  let skipped = 0;
  for (const c of checks) {
    const bucket = classifyCheck(c);
    if (bucket === 'passed') passed++;
    else if (bucket === 'failed') failed++;
    else if (bucket === 'running') running++;
    else skipped++;
  }
  return { total: checks.length, passed, failed, running, skipped };
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe < 60) return `${safe}s`;
  const mins = Math.floor(safe / 60);
  const remSec = safe % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

function statusKey(check: PrCheckRun): MessageKey {
  if (check.status === 'in_progress') return 'prs.ci.status.inProgress';
  if (check.status === 'queued') return 'prs.ci.status.queued';
  switch (check.conclusion) {
    case 'success':
      return 'prs.ci.status.success';
    case 'failure':
      return 'prs.ci.status.failure';
    case 'timed_out':
      return 'prs.ci.status.timedOut';
    case 'action_required':
      return 'prs.ci.status.actionRequired';
    case 'skipped':
      return 'prs.ci.status.skipped';
    case 'cancelled':
      return 'prs.ci.status.cancelled';
    case 'neutral':
      return 'prs.ci.status.neutral';
    default:
      return 'prs.ci.status.pending';
  }
}

function segmentClass(bucket: CheckBucket): string {
  switch (bucket) {
    case 'passed':
      return 'bg-gemini';
    case 'failed':
      return 'bg-danger';
    case 'running':
      return 'bg-warning animate-pulse';
    case 'skipped':
      return 'bg-text-muted/40';
  }
}

const BUCKET_ORDER: Record<CheckBucket, number> = {
  failed: 0,
  running: 1,
  passed: 2,
  skipped: 3,
};

/** Compact segmented CI bar used on PR list cards (up to 16 crisp segments + N/M counter). */
export const MiniCiBar = memo(function MiniCiBar({ checks }: { checks: PrCheckRun[] }) {
  const t = useT();
  const stats = useMemo(() => summarizeChecks(checks), [checks]);
  const visible = useMemo(() => {
    if (checks.length <= 16) return checks;
    const sorted = [...checks].sort((a, b) => BUCKET_ORDER[classifyCheck(a)] - BUCKET_ORDER[classifyCheck(b)]);
    return sorted.slice(0, 16);
  }, [checks]);

  if (checks.length === 0) {
    return (
      <div className="flex items-center gap-2 text-[10.5px] text-text-muted">
        <div className="h-1 flex-1 rounded-full bg-surface-raised" />
        <span className="font-mono">{t('prs.ci.none')}</span>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-1 items-center gap-0.5" aria-label={t('prs.ci.miniAria', { passed: stats.passed, total: stats.total })}>
        {visible.map((c) => {
          const bucket = classifyCheck(c);
          return (
            <span
              key={c.id}
              title={`${c.name}: ${t(statusKey(c))}`}
              className={cx('h-1.5 min-w-0 flex-1 rounded-full transition-colors', segmentClass(bucket))}
            />
          );
        })}
      </div>
      <span
        className={cx(
          'shrink-0 font-mono text-[10.5px]',
          stats.failed > 0
            ? 'text-danger'
            : stats.running > 0
              ? 'text-warning'
              : stats.passed === stats.total
                ? 'text-gemini'
                : 'text-text-muted',
        )}
      >
        {stats.passed}/{stats.total}
      </span>
    </div>
  );
});

interface CheckRowProps {
  check: PrCheckRun;
  logEntry?: PrCheckLogEntry;
  expanded: boolean;
  actionBusy?: string;
  onToggleExpand: (check: PrCheckRun) => void;
  onLoadLog: (runId: string, checkName?: string) => void;
  onRerun: (runId: string, failedOnly: boolean) => void;
  onFixCi: (opts: { runId?: string; checkName?: string; logExcerpt?: string }) => void;
}

/**
 * Single GitHub-style CI check row.
 * Live 1s elapsed timer is strictly isolated inside this memoized leaf so ticking
 * an in-progress check never re-renders sibling rows or the parent PR screen.
 */
const CheckRow = memo(function CheckRow({
  check,
  logEntry,
  expanded,
  actionBusy,
  onToggleExpand,
  onLoadLog,
  onRerun,
  onFixCi,
}: CheckRowProps) {
  const t = useT();
  const bucket = classifyCheck(check);
  const isLiveRunning = check.status === 'in_progress' && Boolean(check.startedAt);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!isLiveRunning) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isLiveRunning, check.startedAt]);

  const durationText = useMemo(() => {
    if (!check.startedAt) return undefined;
    const startMs = Date.parse(check.startedAt);
    if (!Number.isFinite(startMs)) return undefined;
    if (check.completedAt) {
      const endMs = Date.parse(check.completedAt);
      if (Number.isFinite(endMs)) return formatDuration((endMs - startMs) / 1000);
    }
    if (check.status === 'in_progress') {
      return formatDuration((nowMs - startMs) / 1000);
    }
    return undefined;
  }, [check.startedAt, check.completedAt, check.status, nowMs]);

  const canExpand = Boolean(check.runId);
  const logLines = useMemo(() => {
    if (!expanded || !logEntry?.log) return [];
    return logEntry.log.replace(/\r\n/g, '\n').split('\n');
  }, [expanded, logEntry?.log]);

  const handleCopyLog = () => {
    if (!logEntry?.log) return;
    void navigator.clipboard?.writeText(logEntry.log).catch(() => undefined);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div>
      <div
        role={canExpand ? 'button' : undefined}
        tabIndex={canExpand ? 0 : undefined}
        aria-expanded={canExpand ? expanded : undefined}
        onClick={canExpand ? () => onToggleExpand(check) : undefined}
        onKeyDown={
          canExpand
            ? (e) => {
                if (e.target !== e.currentTarget) return;
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onToggleExpand(check);
                }
              }
            : undefined
        }
        className={cx(
          'flex items-center gap-3 px-4 py-2.5 transition-colors',
          // i18n-ignore scanner false positive: className, no text
          canExpand && 'cursor-pointer hover:bg-glass-hover',
          bucket === 'failed' && 'border-l-2 border-l-danger bg-danger/10',
          bucket === 'running' && 'border-l-2 border-l-warning bg-warning/10',
        )}
      >
        {/* Left vivid status indicator */}
        <div className="flex h-6 w-6 shrink-0 items-center justify-center">
          {bucket === 'running' ? (
            <span className="grid h-6 w-6 place-items-center rounded-full bg-warning/15 animate-pulse">
              <Loader2 size={14} className="text-warning animate-spin" />
            </span>
          ) : bucket === 'passed' ? (
            <CheckCircle2 size={16} className="text-gemini" />
          ) : bucket === 'failed' ? (
            <XCircle size={16} className="text-danger" />
          ) : (
            <MinusCircle size={16} className="text-text-muted" />
          )}
        </div>

        {/* Center check identity + workflow + status */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-[13px] font-medium text-text" title={check.name}>
              {check.name}
            </span>
            {check.workflowName && (
              <span className="truncate rounded bg-surface px-1.5 py-0.5 font-mono text-[10.5px] text-text-muted">
                {check.workflowName}
              </span>
            )}
            <span
              className={cx(
                'text-[11.5px]',
                bucket === 'failed'
                  ? 'text-danger'
                  : bucket === 'running'
                    ? 'text-warning'
                    : bucket === 'passed'
                      ? 'text-gemini'
                      : 'text-text-muted',
              )}
            >
              {t(statusKey(check))}
            </span>
          </div>
        </div>

        {/* Right duration + compact actions */}
        <div className="flex shrink-0 items-center gap-1.5">
          {durationText && (
            <span
              className={cx(
                'rounded-md px-1.5 py-0.5 font-mono text-[11px]',
                bucket === 'running' ? 'bg-warning/15 text-warning' : 'bg-surface/80 text-text-muted',
              )}
            >
              {durationText}
            </span>
          )}

          {check.runId && (
            <button
              type="button"
              disabled={Boolean(actionBusy)}
              title={t('prs.ci.rerunTitle')}
              onClick={(e) => {
                e.stopPropagation();
                onRerun(check.runId!, false);
              }}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface/70 px-2 text-[11.5px] text-text-2 transition-colors hover:border-line-strong hover:bg-surface-raised hover:text-text disabled:opacity-40"
            >
              <RotateCw size={12} className={cx(actionBusy === 'rerun' && 'animate-spin')} />
              <span>{t('prs.ci.rerun')}</span>
            </button>
          )}

          {check.detailsUrl && (
            <a
              href={check.detailsUrl}
              target="_blank"
              rel="noreferrer"
              title={t('prs.ci.detailsTitle')}
              onClick={(e) => e.stopPropagation()}
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface/70 text-text-muted transition-colors hover:border-line-strong hover:bg-surface-raised hover:text-text"
            >
              <ExternalLink size={12} />
            </a>
          )}

          {canExpand && (
            <button
              type="button"
              aria-expanded={expanded}
              onClick={(e) => {
                e.stopPropagation();
                onToggleExpand(check);
              }}
              className={cx(
                'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11.5px] transition-colors',
                bucket === 'failed'
                  ? 'border-danger/40 bg-danger/10 text-danger hover:border-danger/50'
                  : 'border-line bg-surface/70 text-text-2 hover:border-line-strong hover:bg-surface-raised hover:text-text',
              )}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>{t('prs.ci.viewLog')}</span>
            </button>
          )}
        </div>
      </div>

      {/* Expandable inline terminal log viewer */}
      {expanded && check.runId && (
        <div className="px-4 pb-3 pt-1">
          <div className="overflow-hidden rounded-xl border border-line bg-bg-deep">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface/60 px-3 py-1.5">
              <div className="flex items-center gap-2 text-[11px] text-text-muted">
                <Terminal size={12} className="text-text-2" />
                {/* i18n-ignore GitHub Actions term and run id, same in both languages */}
                <span className="font-mono">Run #{check.runId}</span>
                {logEntry?.truncated && (
                  <span className="rounded bg-warning/15 px-1.5 py-0.5 font-mono text-[10px] text-warning">
                    {t('prs.ci.truncated')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={!logEntry?.log}
                  onClick={handleCopyLog}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-40"
                >
                  {copied ? <Check size={12} className="text-gemini" /> : <Copy size={12} />}
                  <span>{copied ? t('common.copied') : t('prs.ci.copyLog')}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() => onRerun(check.runId!, false)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] text-text-2 transition-colors hover:border-line-strong hover:text-text disabled:opacity-40"
                >
                  <RotateCw size={12} />
                  <span>{t('prs.ci.rerun')}</span>
                </button>
                <button
                  type="button"
                  disabled={Boolean(actionBusy)}
                  onClick={() =>
                    onFixCi({
                      runId: check.runId,
                      checkName: check.name,
                      logExcerpt: logEntry?.log || undefined,
                    })
                  }
                  className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-cta px-2.5 text-[11px] font-medium text-cta-text transition-colors hover:bg-white disabled:opacity-40"
                >
                  <Sparkles size={12} />
                  <span>{t('prs.ci.sendFailure')}</span>
                </button>
              </div>
            </div>

            <div className="max-h-72 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed">
              {logEntry?.loading ? (
                <div className="flex items-center gap-2 py-4 text-text-muted">
                  <Loader2 size={14} className="animate-spin text-warning" />
                  <span>{t('prs.ci.loadingLog')}</span>
                </div>
              ) : logEntry?.error ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2.5 text-danger">
                  <span className="min-w-0 flex-1 break-words font-sans text-xs">
                    {t('prs.ci.logLoadFailed', { error: uiText(logEntry.error) })}
                  </span>
                  <button
                    type="button"
                    onClick={() => onLoadLog(check.runId!, check.name)}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-danger/40 bg-surface px-2.5 font-sans text-[11.5px] font-medium text-text transition-colors hover:bg-surface-raised"
                  >
                    <RotateCw size={11} />
                    <span>{t('common.retry')}</span>
                  </button>
                </div>
              ) : logLines.length === 0 ? (
                <p className="py-3 text-text-muted">{t('prs.ci.noLog')}</p>
              ) : (
                logLines.map((line, idx) => {
                  const isErr = ERROR_LINE_RE.test(line);
                  const isWarn = !isErr && WARN_LINE_RE.test(line);
                  return (
                    <div
                      key={idx}
                      className={cx(
                        'whitespace-pre-wrap break-words rounded px-1.5 py-0.5',
                        isErr
                          ? 'bg-danger/10 text-danger'
                          : isWarn
                            ? 'text-warning'
                            : 'text-text-2',
                      )}
                    >
                      {line || ' '}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export function PrCiPipeline({
  prNumber,
  checks,
  checkLogs,
  actionBusy,
  onLoadLog,
  onRerun,
  onFixCi,
}: PrCiPipelineProps) {
  const t = useT();
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  // Reset expanded rows when switching to a different PR.
  useEffect(() => {
    setExpandedIds({});
  }, [prNumber]);

  const stats = useMemo(() => summarizeChecks(checks), [checks]);
  const sortedChecks = useMemo(
    () => [...checks].sort((a, b) => BUCKET_ORDER[classifyCheck(a)] - BUCKET_ORDER[classifyCheck(b)]),
    [checks],
  );

  const firstFailed = useMemo(() => sortedChecks.find((c) => classifyCheck(c) === 'failed'), [sortedChecks]);
  const firstFailedRunId = useMemo(
    () => sortedChecks.find((c) => classifyCheck(c) === 'failed' && Boolean(c.runId))?.runId,
    [sortedChecks],
  );

  const summaryTitle = useMemo(() => {
    if (stats.total === 0) return t('prs.ci.noChecks');
    const failedN = t('prs.ci.failedN', { n: stats.failed });
    const passedN = t('prs.ci.passedN', { n: stats.passed });
    if (stats.failed > 0 && stats.running > 0) {
      return [failedN, t('prs.ci.runningN', { n: stats.running }), passedN].join(' · ');
    }
    if (stats.failed > 0) {
      const parts = [failedN];
      if (stats.passed > 0) parts.push(passedN);
      if (stats.skipped > 0) parts.push(t('prs.ci.skippedN', { n: stats.skipped }));
      return parts.join(' · ');
    }
    if (stats.running > 0) {
      return t('prs.ci.inProgressSummary', { done: stats.passed + stats.skipped, total: stats.total });
    }
    if (stats.passed > 0) {
      return t('prs.ci.allPassed', { passed: stats.passed, total: stats.total });
    }
    return t('prs.ci.onlySkipped', { n: stats.skipped });
  }, [stats, t]);

  const handleToggleExpand = useCallback(
    (check: PrCheckRun) => {
      if (!check.runId) return;
      const willExpand = !expandedIds[check.id];
      setExpandedIds((prev) => ({ ...prev, [check.id]: willExpand }));
      if (willExpand) {
        const key = `${prNumber}:${check.runId}`;
        const existing = checkLogs[key];
        if (!existing || (!existing.loading && (!existing.log || Boolean(existing.error)))) {
          onLoadLog(check.runId, check.name);
        }
      }
    },
    [expandedIds, prNumber, checkLogs, onLoadLog],
  );

  const handleHeaderFixCi = () => {
    const runId = firstFailed?.runId ?? firstFailedRunId;
    const loadedLog = runId ? checkLogs[`${prNumber}:${runId}`]?.log : undefined;
    onFixCi({
      runId,
      checkName: firstFailed?.name,
      logExcerpt: loadedLog || undefined,
    });
  };

  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-line bg-surface/60">
      {/* Segmented animated progress bar across top of CI card */}
      {sortedChecks.length > 0 && (
        <div className="flex min-w-0 gap-0.5 bg-bg-deep/70 px-3 py-2" aria-label={t('prs.ci.progressAria')}>
          {sortedChecks.map((c) => {
            const bucket = classifyCheck(c);
            return (
              <div
                key={c.id}
                title={`${c.name}: ${t(statusKey(c))}`}
                className={cx('h-1.5 flex-1 rounded-full transition-colors', segmentClass(bucket))}
              />
            );
          })}
        </div>
      )}

      {/* Pipeline summary header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {stats.total === 0 ? (
            <ShieldCheck size={18} className="shrink-0 text-text-muted" />
          ) : stats.failed > 0 ? (
            <XCircle size={18} className="shrink-0 text-danger" />
          ) : stats.running > 0 ? (
            <Loader2 size={18} className="shrink-0 animate-spin text-warning" />
          ) : (
            <CheckCircle2 size={18} className="shrink-0 text-gemini" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13.5px] font-medium text-text">{summaryTitle}</h3>
              {stats.total > 0 && (
                <span className="font-mono text-[11px] text-text-muted">
                  {t('prs.ci.counters', { passed: stats.passed, failed: stats.failed, running: stats.running })}
                  {stats.skipped > 0 ? ` · ${t('prs.ci.skippedN', { n: stats.skipped })}` : ''}
                </span>
              )}
            </div>
          </div>
        </div>

        {stats.failed > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {firstFailedRunId && (
              <button
                type="button"
                disabled={Boolean(actionBusy)}
                onClick={() => onRerun(firstFailedRunId, true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-line-strong bg-surface-raised px-3 text-xs text-text transition-colors hover:bg-glass-hover disabled:opacity-40"
              >
                <RotateCw size={13} className={cx(actionBusy === 'rerun' && 'animate-spin')} />
                <span>{t('prs.ci.rerunFailed')}</span>
              </button>
            )}
            <button
              type="button"
              disabled={Boolean(actionBusy)}
              onClick={handleHeaderFixCi}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text transition-colors hover:bg-white disabled:opacity-40"
            >
              {actionBusy === 'fixCi' ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
              <span>{t('prs.ci.fixWithAgent')}</span>
            </button>
          </div>
        )}
      </div>

      {/* Line-by-line GitHub-style check rows */}
      {sortedChecks.length > 0 && (
        <div className="divide-y divide-line border-t border-line">
          {sortedChecks.map((check) => {
            const logKey = check.runId ? `${prNumber}:${check.runId}` : undefined;
            return (
              <CheckRow
                key={check.id}
                check={check}
                logEntry={logKey ? checkLogs[logKey] : undefined}
                expanded={Boolean(expandedIds[check.id])}
                actionBusy={actionBusy}
                onToggleExpand={handleToggleExpand}
                onLoadLog={onLoadLog}
                onRerun={onRerun}
                onFixCi={onFixCi}
              />
            );
          })}
        </div>
      )}
    </section>
  );
}
