import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Minimize2 } from 'lucide-react';
import { useT } from '../i18n';
import { useHub } from '../state/store';
import { AgentOutput, OutputToggle, type OutputProps } from './AgentOutput';

/**
 * The agent output at near full window size, for reading long runs. Same chunks and view as
 * the drawer's console. Esc or the button closes it; focus goes back to whatever opened it.
 */
export function ConsoleOverlay({
  title,
  subtitle,
  output,
  onRawChange,
  onClose,
}: {
  title: string;
  subtitle?: string;
  output: OutputProps;
  onRawChange: (raw: boolean) => void;
  onClose: () => void;
}) {
  const t = useT();
  const closeRef = useRef<HTMLButtonElement>(null);
  const diffOpen = useHub((s) => Boolean(s.diffTaskId));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // This layer would cover the changes view.
  useEffect(() => {
    if (diffOpen) onCloseRef.current();
  }, [diffOpen]);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A file preview goes above and closes first.
      if (e.key === 'Escape' && !useHub.getState().filePreview) {
        // The drawer and the map listen for Esc too: this layer takes it first and alone.
        e.stopImmediatePropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('tasks.drawer.consoleExpanded', { title })}
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg-deep/75 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-[1400px] flex-col gap-3 rounded-[18px] border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium text-text">{title}</div>
            {subtitle && <div className="truncate font-mono text-[11px] text-text-muted">{subtitle}</div>}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <OutputToggle raw={output.raw} onChange={onRawChange} />
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              aria-label={t('tasks.drawer.collapseConsole')}
              title={t('tasks.drawer.collapseConsole')}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line text-text-2 hover:text-text"
            >
              <Minimize2 size={14} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1">
          <AgentOutput {...output} fontSize={13.5} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
