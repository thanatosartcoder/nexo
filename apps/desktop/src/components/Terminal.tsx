import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { color } from '@hub/ui';
import { useT } from '../i18n';

const THEME = {
  background: color.bgDeep,
  foreground: color.text2,
  cursor: color.text,
  cursorAccent: color.bgDeep,
  selectionBackground: 'rgba(255, 236, 214, 0.2)',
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

/** Live CLI output (xterm.js). Appends only the chunks it hasn't written yet. */
export function Terminal({ chunks, runKey }: { chunks: string[]; runKey: string }) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm>(null);
  const written = useRef(0);

  useEffect(() => {
    const xt = new XTerm({
      theme: THEME,
      // i18n-ignore font family
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: 12,
      lineHeight: 1.35,
      convertEol: true,
      disableStdin: true,
      cursorBlink: false,
      scrollback: 5000,
    });
    const fit = new FitAddon();
    xt.loadAddon(fit);
    xt.open(host.current!);
    fit.fit();
    term.current = xt;
    written.current = 0;
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(host.current!);
    return () => {
      ro.disconnect();
      xt.dispose();
      term.current = null;
    };
  }, [runKey]);

  useEffect(() => {
    const xt = term.current;
    if (!xt) return;
    // A backlog replaces the buffer: rewrite from scratch when it shrank.
    if (chunks.length < written.current) {
      xt.reset();
      written.current = 0;
    }
    for (let i = written.current; i < chunks.length; i++) xt.write(chunks[i]!);
    written.current = chunks.length;
  }, [chunks]);

  return <div ref={host} className="h-full w-full overflow-hidden rounded-[12px] bg-bg-deep p-3" aria-label={t('common.agentOutput')} role="log" />;
}
