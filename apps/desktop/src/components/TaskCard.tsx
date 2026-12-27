import { CheckSquare, GitBranch, GitCompare } from 'lucide-react';
import { checklistProgress, type Task, type TaskStatus } from '@hub/shared';
import { color, levelColor, providerColor } from '@hub/ui';
import { useHub } from '../state/store';
import { useBuildingTones } from '../city/buildingTones';
import { Pill, ProviderBadge, cx } from './primitives';
import { useT, type MessageKey } from '../i18n';

const STATUS: Record<TaskStatus, { labelKey: MessageKey; fg: string; bg: string }> = {
  todo: { labelKey: 'common.status.todo', fg: 'var(--color-text-2)', bg: 'rgb(var(--glass-rgb) / 0.08)' },
  running: { labelKey: 'common.status.running', fg: color.gemini, bg: 'rgb(125 179 142 / 0.14)' },
  review: { labelKey: 'common.status.review', fg: color.warning, bg: 'rgb(227 178 94 / 0.14)' },
  done: { labelKey: 'common.status.done', fg: 'var(--color-text-2)', bg: 'rgb(var(--glass-rgb) / 0.06)' },
};

export function StatusBadge({ status }: { status: TaskStatus }) {
  const t = useT();
  const s = STATUS[status];
  return (
    <span className="shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 font-mono text-[11px]" style={{ color: s.fg, background: s.bg }}>
      {t(s.labelKey)}
    </span>
  );
}

/** Tiny isometric building drawn in SVG, like the Realitiez list thumbnails. */
export function IsoThumb({ height, tint }: { height: number; tint?: string }) {
  const tn = useBuildingTones();
  const h = 10 + Math.min(height, 8) * 4.5;
  const top = 46 - h;
  const left = tint ? shade(tint, 0.82) : tn.left;
  const right = tint ? shade(tint, 0.62) : tn.right;
  const roof = tint ?? tn.building;
  return (
    <svg width="48" height="56" viewBox="0 0 48 56" aria-hidden>
      <ellipse cx="24" cy="50" rx="18" ry="4" fill="rgb(0 0 0 / 0.35)" />
      <path d={`M6 ${top + 8} L24 ${top + 17} L24 ${50 - 2} L6 ${50 - 11} Z`} fill={left} />
      <path d={`M42 ${top + 8} L24 ${top + 17} L24 ${50 - 2} L42 ${50 - 11} Z`} fill={right} />
      <path d={`M6 ${top + 8} L24 ${top - 1} L42 ${top + 8} L24 ${top + 17} Z`} fill={roof} />
      <g fill="rgb(0 0 0 / 0.28)">
        {windows(top).map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}

/** Window parallelograms on the left face, which slopes down at 0.5 px per px. */
function windows(top: number): string[] {
  const out: string[] = [];
  for (let row = 0; ; row++) {
    for (const x of [9, 14, 19]) {
      const y = top + 8 + (x - 6) * 0.5 + 4 + row * 6.5;
      const bottom = 50 - 11 + (x - 6) * 0.5 - 2;
      if (y + 4.5 > bottom) return out;
      out.push(`M${x} ${y}L${x + 3} ${y + 1.5}L${x + 3} ${y + 4.5}L${x} ${y + 3}Z`);
    }
  }
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * k));
  return `rgb(${ch.join(' ')})`;
}

export function TaskCard({
  task,
  selected,
  expanded,
  onSelect,
  onOpen,
  ctaLabel,
}: {
  task: Task;
  selected: boolean;
  expanded?: boolean;
  onSelect: () => void;
  onOpen?: () => void;
  ctaLabel?: string;
}) {
  const t = useT();
  const building = useHub((s) => s.buildings.find((b) => b.module === task.module));
  const waitingApproval = useHub((s) => s.workflows.some((w) => w.taskId === task.id && w.status === 'waiting_approval'));
  const live = useHub((s) => s.mode === 'live');
  const openDiff = useHub((s) => s.openDiff);
  const canDiff = live && (task.status === 'review' || task.status === 'running' || task.tokens > 0);
  const checklist = checklistProgress(task.description);
  const tint = task.status === 'running' ? providerColor[task.model.provider] : undefined;
  return (
    <article
      className={cx(
        'relative overflow-hidden rounded-[var(--radius-card)] border transition-colors',
        // i18n-ignore scanner false positive: class names in a ternary, no text
        selected ? 'border-cta/70 bg-glass-hover' : 'border-line bg-glass hover:bg-glass-hover',
      )}
    >
      <span className="absolute inset-y-3 left-0 w-[3px] rounded-r" style={{ background: levelColor(task.level) }} aria-hidden />
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={selected}
        className="flex w-full items-start gap-3 p-3 pl-4 text-left"
      >
        <IsoThumb height={(building?.baseHeight ?? 2) + (building?.floorsEarned ?? 0) * 0.5} tint={tint} />
        <div className="min-w-0 flex-1 pt-0.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-[14px] font-medium leading-snug text-text">{task.title}</h3>
            <StatusBadge status={task.status} />
          </div>
          {task.description && (
            <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-text-muted">{task.description}</p>
          )}
          <p className="label-mono mt-1.5 flex items-center gap-1.5">
            <ProviderBadge provider={task.model.provider} size={16} />
            <span className="truncate">
              {task.module} · {task.model.label}
            </span>
            {waitingApproval ? (
              <span className="ml-auto shrink-0 text-warning">{t('tasks.card.waitingApproval')}</span>
            ) : (
              task.queuedAt && <span className="ml-auto shrink-0 text-gold">{t('tasks.card.waitingQuota')}</span>
            )}
          </p>
          <p className="mt-1 flex items-center gap-2 font-mono text-[11px] text-text-muted">
            <span>
              {t('tasks.card.level', { level: task.level })} · {task.tokens ? t('tasks.card.tokens', { n: (task.tokens / 1000).toFixed(1) }) : t('tasks.card.notStarted')}
            </span>
            {checklist.total > 0 && (
              <span
                className={cx(
                  'inline-flex shrink-0 items-center gap-1',
                  checklist.done === checklist.total ? 'text-gemini' : 'text-text-2',
                )}
                title={t('tasks.card.subtasksDone', { done: checklist.done, total: checklist.total })}
              >
                <CheckSquare size={11} />
                {checklist.done}/{checklist.total}
              </span>
            )}
            {task.baseBranch && (
              <span className="inline-flex min-w-0 items-center gap-1 truncate text-blueprint" title={t('tasks.card.baseBranchTitle', { branch: task.baseBranch })}>
                <GitBranch size={11} className="shrink-0" />
                <span className="truncate">{task.baseBranch}</span>
              </span>
            )}
          </p>
        </div>
      </button>
      {canDiff && (
        <div className="flex justify-end px-3 pb-2.5 pt-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              openDiff(task.id);
            }}
            className="inline-flex h-7 items-center gap-1.5 rounded-full border border-blueprint/45 bg-blueprint/12 px-2.5 text-[11px] font-medium text-blueprint transition-colors hover:bg-blueprint/22"
          >
            <GitCompare size={12} /> {t('common.changes')}
          </button>
        </div>
      )}
      {expanded && onOpen && (
        <div className="px-3 pb-3">
          <Pill variant="cta" className="w-full" onClick={onOpen}>
            {ctaLabel ?? t('tasks.card.openPipeline')}
          </Pill>
        </div>
      )}
    </article>
  );
}
