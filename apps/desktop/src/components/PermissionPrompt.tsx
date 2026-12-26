import { ShieldAlert, Terminal } from 'lucide-react';
import { useHub } from '../state/store';
import { describeMsg, useT } from '../i18n';

/**
 * Live interactive command approval dialog (Plan 4, Fase 11.1).
 * Uses solid bg-panel-solid + menu-in (no backdrop-blur over WebGL, per docs/PERFORMANCE.md).
 */
export function PermissionPrompt() {
  const t = useT();
  const pending = useHub((s) => s.pendingPermissions);
  const send = useHub((s) => s.send);
  const openTask = useHub((s) => s.openTask);

  const req = pending[0];
  if (!req) return null;

  const respond = (decision: 'once' | 'always' | 'deny') => {
    send({ c: 'permission.respond', requestId: req.id, decision });
  };

  return (
    <aside
      role="alertdialog"
      aria-label={t('permission.ariaLabel')}
      className="fixed bottom-6 right-6 z-50 w-[440px] max-w-[calc(100vw-32px)] rounded-[var(--radius-card)] border border-warning/50 bg-panel-solid p-4 shadow-2xl animate-[menu-in_.11s_ease-out]"
    >
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl border border-warning/40 bg-warning/15 text-warning">
          <ShieldAlert size={16} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="label-mono !text-warning">{t('permission.heading')}</span>
            {pending.length > 1 && (
              <span className="rounded-full bg-warning/15 px-2 py-0.5 font-mono text-[10px] text-warning">
                {t('permission.waiting', { n: pending.length - 1 })}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => openTask(req.taskId)}
            className="mt-0.5 block max-w-full truncate text-left text-[13.5px] font-medium text-text hover:underline"
          >
            {req.taskTitle}
          </button>
          <p className="mt-1 text-[12px] text-text-muted">{describeMsg(req.reasonMsg, req.reason)}</p>
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 rounded-[10px] border border-line bg-bg-deep px-3 py-2 font-mono text-[12px] text-text">
        <Terminal size={13} className="shrink-0 text-text-muted" />
        <code className="min-w-0 flex-1 break-all">{req.command}</code>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => respond('deny')}
          className="h-9 rounded-full border border-danger/40 px-3.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10"
        >
          {t('permission.deny')}
        </button>
        <button
          type="button"
          onClick={() => respond('once')}
          className="h-9 rounded-full border border-line-strong bg-surface px-3.5 text-xs font-medium text-text transition-colors hover:bg-surface-raised"
        >
          {t('permission.once')}
        </button>
        {req.canAlwaysAllow && req.suggestedPrefix && (
          <button
            type="button"
            onClick={() => respond('always')}
            title={t('permission.alwaysTitle', { prefix: req.suggestedPrefix })}
            className="h-9 rounded-full bg-cta px-3.5 text-xs font-medium text-cta-text transition-opacity hover:opacity-90"
          >
            {t('permission.always', { prefix: req.suggestedPrefix })}
          </button>
        )}
      </div>
    </aside>
  );
}
