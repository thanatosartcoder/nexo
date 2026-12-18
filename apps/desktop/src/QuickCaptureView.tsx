import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { CornerDownLeft, Download, FolderGit2, GitBranch, Loader2, Sparkles, X } from 'lucide-react';
import { inTauri } from './state/core';
import { isTicketInput, isTicketUrl } from './state/ticketInput';
import { useHub } from './state/store';
import { Pill, cx } from './components/primitives';
import { describeMsg, useT } from './i18n';

/**
 * Floating system-wide Quick Capture window (`index.html?view=quick-capture`, Plan 4, Fase 14.1).
 * Triggered from any app via the global shortcut (default ⌘⇧N) or menu bar.
 */
export function QuickCaptureView() {
  const connected = useHub((s) => s.connected);
  const repos = useHub((s) => s.repos);
  const activeRepoPath = useHub((s) => s.repoPath);
  const projectName = useHub((s) => s.projectName);
  const branches = useHub((s) => s.branches);
  const currentBranch = useHub((s) => s.currentBranch);
  const send = useHub((s) => s.send);
  const ticketImport = useHub((s) => s.ticketImport);
  const importTicket = useHub((s) => s.importTicket);
  const clearTicketImport = useHub((s) => s.clearTicketImport);
  const tr = useT();

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [targetRepo, setTargetRepo] = useState('');
  const [baseBranch, setBaseBranch] = useState('');
  const [lastAppliedSeq, setLastAppliedSeq] = useState(0);
  const titleRef = useRef<HTMLInputElement>(null);

  const effectiveRepo = targetRepo || activeRepoPath || repos[0]?.path || '';
  const isTargetActive = !effectiveRepo || effectiveRepo === activeRepoPath;

  const hide = () => {
    if (inTauri()) {
      void invoke('quick_capture_hide').catch(() => undefined);
    } else {
      window.close();
    }
  };

  useEffect(() => {
    setTimeout(() => titleRef.current?.focus(), 30);
    if (!inTauri()) return;
    let unlisten: (() => void) | undefined;
    void listen('quick-capture:open', () => {
      setTitle('');
      setDescription('');
      setBaseBranch('');
      clearTicketImport();
      setTimeout(() => titleRef.current?.focus(), 30);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [clearTicketImport]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        hide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!ticketImport?.ticket || ticketImport.seq === lastAppliedSeq) return;
    setLastAppliedSeq(ticketImport.seq);
    const t = ticketImport.ticket;
    setTitle(`${t.key}: ${t.title}`);
    setDescription(t.description);
    if (t.suggestedBranch) setBaseBranch(t.suggestedBranch);
  }, [ticketImport, lastAppliedSeq]);

  const trimmed = title.trim();
  const isTicketRef = isTicketInput(trimmed);

  const submit = () => {
    if (!trimmed) return;
    if (isTicketRef) {
      importTicket(trimmed, 'quick-capture');
      return;
    }
    send({
      c: 'task.create',
      title: trimmed,
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(isTargetActive && baseBranch.trim() ? { baseBranch: baseBranch.trim() } : {}),
      ...(effectiveRepo ? { repoPath: effectiveRepo } : {}),
    });
    setTitle('');
    setDescription('');
    setBaseBranch('');
    clearTicketImport();
    hide();
  };

  return (
    <div className="flex h-full flex-col bg-panel-solid text-text">
      <header
        data-tauri-drag-region
        className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 select-none"
      >
        <div className="flex items-center gap-2" data-tauri-drag-region>
          <Sparkles size={15} className="text-cta" />
          <span className="text-[13.5px] font-medium text-text">{tr('quickCapture.title')}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] text-text-muted">{tr('quickCapture.escHint')}</span>
          <button
            type="button"
            onClick={hide}
            aria-label={tr('quickCapture.closeAria')}
            className="grid h-7 w-7 place-items-center rounded-full text-text-muted transition-colors hover:bg-glass-hover hover:text-text"
          >
            <X size={14} />
          </button>
        </div>
      </header>

      {connected === 'connecting' ? (
        <div className="grid flex-1 place-items-center p-6">
          <p className="label-mono">{tr('app.connectingCore')}</p>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          className="flex min-h-0 flex-1 flex-col gap-3 p-4"
        >
          <div>
            <input
              ref={titleRef}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData('text').trim();
                if (isTicketUrl(pasted)) importTicket(pasted, 'quick-capture');
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={tr('quickCapture.titlePlaceholder')}
              aria-label={tr('quickCapture.titleAria')}
              className="h-11 w-full rounded-[14px] border border-line-strong bg-surface px-3.5 text-[14px] text-text placeholder:text-text-muted focus:border-cta focus:outline-none"
            />
            {ticketImport?.error && !ticketImport.loading && (
              <p className="mt-1.5 rounded-[10px] border border-warning/40 bg-surface px-3 py-1.5 text-[12px] text-warning">
                {describeMsg(ticketImport.errorMsg, ticketImport.error)}
              </p>
            )}
            {isTicketRef && (
              <div className="mt-1.5 flex items-center justify-between rounded-[10px] border border-cta/30 bg-surface px-3 py-1.5 text-[12px] text-text-2">
                <span>{tr('quickCapture.ticketDetected')}</span>
                <button
                  type="button"
                  disabled={ticketImport?.loading}
                  onClick={() => importTicket(trimmed, 'quick-capture')}
                  className="inline-flex items-center gap-1 font-medium text-cta hover:underline"
                >
                  {ticketImport?.loading ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                  {tr('common.import')}
                </button>
              </div>
            )}
          </div>

          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                submit();
              }
            }}
            rows={5}
            placeholder={tr('quickCapture.descPlaceholder')}
            aria-label={tr('quickCapture.descAria')}
            className="min-h-0 flex-1 resize-none rounded-[14px] border border-line bg-surface p-3 text-[13px] leading-relaxed text-text placeholder:text-text-muted focus:border-line-strong focus:outline-none"
          />

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="flex items-center gap-2 rounded-[12px] border border-line bg-surface px-3 py-2 text-xs">
              <FolderGit2 size={13} className="shrink-0 text-text-muted" />
              <select
                aria-label={tr('quickCapture.repoAria')}
                value={effectiveRepo}
                onChange={(e) => {
                  setTargetRepo(e.target.value);
                  setBaseBranch('');
                }}
                className="min-w-0 flex-1 bg-transparent text-text focus:outline-none"
              >
                {repos.length > 0 ? (
                  repos.map((r) => (
                    <option key={r.path} value={r.path} className="bg-panel-solid text-text">
                      {r.name}
                      {r.profileName ? ` · ${r.profileName}` : ''}
                    </option>
                  ))
                ) : (
                  <option value={effectiveRepo} className="bg-panel-solid text-text">
                    {projectName || tr('quickCapture.activeRepo')}
                  </option>
                )}
              </select>
            </label>

            <label
              className={cx(
                'flex items-center gap-2 rounded-[12px] border border-line bg-surface px-3 py-2 text-xs',
                !isTargetActive && 'opacity-50',
              )}
              title={isTargetActive ? tr('quickCapture.baseBranchTitle') : tr('quickCapture.otherRepoBranchTitle')}
            >
              <GitBranch size={13} className="shrink-0 text-text-muted" />
              <select
                aria-label={tr('quickCapture.baseBranchAria')}
                disabled={!isTargetActive}
                value={baseBranch}
                onChange={(e) => setBaseBranch(e.target.value)}
                className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-text focus:outline-none"
              >
                <option value="" className="bg-panel-solid text-text">
                  {isTargetActive ? tr('quickCapture.currentBranch', { branch: currentBranch ?? 'HEAD' }) : tr('quickCapture.repoCurrentBranch')}
                </option>
                {isTargetActive &&
                  branches.slice(0, 40).map((b) => (
                    <option key={b} value={b} className="bg-panel-solid text-text">
                      {b}
                    </option>
                  ))}
              </select>
            </label>
          </div>

          <footer className="flex items-center justify-between pt-1">
            <span className="font-mono text-[11px] text-text-muted">{tr('quickCapture.submitHint')}</span>
            <div className="flex items-center gap-2">
              <Pill type="button" className="h-9 text-xs" onClick={hide}>
                {tr('common.cancel')}
              </Pill>
              <Pill type="submit" variant="cta" className="h-9 text-xs" disabled={!trimmed || ticketImport?.loading}>
                <CornerDownLeft size={13} />
                {isTicketRef ? tr('quickCapture.importTicket') : tr('quickCapture.createTask')}
              </Pill>
            </div>
          </footer>
        </form>
      )}
    </div>
  );
}
