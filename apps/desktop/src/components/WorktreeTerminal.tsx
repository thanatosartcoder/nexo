import { useEffect, useRef, useState } from 'react';
import { RotateCw, Terminal as TerminalIcon } from 'lucide-react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { color } from '@hub/ui';
import { subscribeShell } from '../state/shellBus';
import { useHub } from '../state/store';
import { t as tNow, useT } from '../i18n';

const THEME = {
  background: color.bgDeep,
  foreground: color.text,
  cursor: color.cta,
  cursorAccent: color.bgDeep,
  selectionBackground: 'rgba(255, 236, 214, 0.22)',
  black: color.bgDeep,
  red: color.danger,
  green: color.gemini,
  yellow: color.warning,
  blue: color.blueprint,
  magenta: color.claude,
  cyan: '#8FC3B6',
  white: color.text,
  brightBlack: color.textMuted,
  brightWhite: '#FFFFFF',
};

/**
 * Interactive PTY terminal bound to a task's worktree (Plan 4, Fase 12.2).
 * Only imported inside lazy TaskDrawer so vendor-xterm stays deferred from startup.
 */
export function WorktreeTerminal({ taskId }: { taskId: string }) {
  const t = useT();
  const send = useHub((s) => s.send);
  const hostRef = useRef<HTMLDivElement>(null);
  const [meta, setMeta] = useState<{ cwd?: string; shell?: string; closed?: boolean }>({});
  const [restartKey, setRestartKey] = useState(0);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    setMeta({});

    const term = new XTerm({
      theme: THEME,
      // i18n-ignore font family
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 12,
      lineHeight: 1.35,
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    fit.fit();
    term.focus();

    const unsub = subscribeShell(taskId, (e) => {
      if (e.t === 'shell.opened') {
        setMeta({ cwd: e.cwd, shell: e.shell, closed: false });
      } else if (e.t === 'shell.output') {
        term.write(e.data);
      } else if (e.t === 'shell.closed') {
        setMeta((prev) => ({ ...prev, closed: true }));
        term.writeln(`\r\n\x1b[90m${tNow('terminal.sessionEnded')}\x1b[0m`);
      }
    });

    const dataSub = term.onData((data) => {
      send({ c: 'shell.input', taskId, data });
    });

    let lastCols = term.cols;
    let lastRows = term.rows;
    send({ c: 'shell.open', taskId, cols: lastCols, rows: lastRows });

    const ro = new ResizeObserver(() => {
      try {
        fit.fit();
        if (term.cols !== lastCols || term.rows !== lastRows) {
          lastCols = term.cols;
          lastRows = term.rows;
          send({ c: 'shell.resize', taskId, cols: lastCols, rows: lastRows });
        }
      } catch {
        // ignore layout race
      }
    });
    ro.observe(host);

    return () => {
      ro.disconnect();
      dataSub.dispose();
      unsub();
      send({ c: 'shell.close', taskId });
      term.dispose();
    };
  }, [taskId, send, restartKey]);

  const shortCwd = meta.cwd?.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~');

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-[12px] border border-line bg-bg-deep">
      <div className="flex items-center justify-between gap-2 border-b border-line/70 bg-surface/50 px-3 py-1.5 font-mono text-[10.5px] text-text-muted">
        <span className="flex min-w-0 items-center gap-1.5">
          <TerminalIcon size={11} className="shrink-0 text-gemini" />
          <span className="shrink-0 text-text-2">{meta.shell ?? 'shell'}</span>
          {shortCwd && (
            <span className="truncate" title={meta.cwd}>
              · {shortCwd}
            </span>
          )}
        </span>
        {meta.closed && (
          <button
            type="button"
            onClick={() => setRestartKey((n) => n + 1)}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line px-2 py-0.5 text-[10px] text-text hover:bg-glass-hover"
          >
            <RotateCw size={10} /> {t('terminal.restart')}
          </button>
        )}
      </div>
      <div
        ref={hostRef}
        className="min-h-0 flex-1 p-2"
        aria-label={t('terminal.worktreeLabel')}
      />
    </div>
  );
}
