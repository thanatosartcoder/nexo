import { useEffect, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Code2, GitCompare, X } from 'lucide-react';
import { previewKind } from '@hub/shared';
import { useT } from '../i18n';
import { openWorktreeFile } from '../state/openWorktree';
import { useHub } from '../state/store';
import { MarkdownView } from './MarkdownView';

const decode = (base64: string) => new TextDecoder().decode(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)));

/** What the preview shows for a file already read. */
export function PreviewBody({ file, data }: { file: string; data?: string | null }) {
  const t = useT();
  const kind = previewKind(file);
  const text = useMemo(() => (data && kind?.kind === 'markdown' ? decode(data) : ''), [data, kind?.kind]);
  if (data === undefined) return <p className="text-sm text-text-muted">{t('preview.loading')}</p>;
  if (data === null || !kind) return <p className="text-sm text-text-muted">{t('preview.missing')}</p>;
  if (kind.kind === 'image') return <img src={`data:${kind.mime};base64,${data}`} alt={file} className="mx-auto max-w-full" />;
  if (!text.trim()) return <p className="text-sm text-text-muted">{t('preview.empty')}</p>;
  return (
    <div className="mx-auto break-words text-text" style={{ maxWidth: 820, zoom: 1.15 }}>
      <MarkdownView content={text} />
    </div>
  );
}

/** A Markdown file or image of a task, large, as it is now in the task's folder. */
export function FilePreview() {
  const t = useT();
  const preview = useHub((s) => s.filePreview);
  const repoPath = useHub((s) => s.repoPath);
  const close = useHub((s) => s.closePreview);
  const openDiff = useHub((s) => s.openDiff);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // The layers below listen for Esc too: this one takes it alone.
      e.stopImmediatePropagation();
      close();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      opener?.focus?.();
    };
  }, [close]);

  if (!preview) return null;
  const { taskId, file, changed, data } = preview;
  const button = 'inline-flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[12px] text-text-2 hover:text-text';
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('preview.title', { file })}
      className="fixed inset-0 z-50 flex items-center justify-center bg-bg-deep/75 p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="flex h-full w-full max-w-[1400px] flex-col gap-3 rounded-[18px] border border-line bg-surface p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate font-mono text-[12px] text-text" title={file}>{file}</span>
          <div className="flex shrink-0 items-center gap-2">
            {changed && (
              <button
                type="button"
                className={button}
                onClick={() => {
                  close();
                  openDiff(taskId, file);
                }}
              >
                <GitCompare size={13} /> {t('common.changes')}
              </button>
            )}
            {repoPath && data !== null && (
              <button type="button" className={button} onClick={() => void openWorktreeFile(`${repoPath}/.hub/worktrees/${taskId}`, file)}>
                <Code2 size={13} /> {t('common.openEditor')}
              </button>
            )}
            <button ref={closeRef} type="button" onClick={close} aria-label={t('common.close')} title={t('common.close')} className="grid h-8 w-8 shrink-0 place-items-center rounded-full border border-line text-text-2 hover:text-text">
              <X size={14} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-auto rounded-[12px] bg-bg-deep p-6">
          <PreviewBody file={file} data={data} />
        </div>
      </div>
    </div>,
    document.body,
  );
}
