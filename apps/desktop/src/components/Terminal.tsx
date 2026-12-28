import { useEffect, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useT } from '../i18n';
import { useHub } from '../state/store';
import { xtermTheme } from './xtermTheme';
import { createMarkdownAnsi } from './agentAnsi';

/** Live CLI output (xterm.js). Appends only the chunks it hasn't written yet, with the agent's markdown styled. */
export function Terminal({ chunks, runKey, fontSize = 12 }: { chunks: string[]; runKey: string; fontSize?: number }) {
  const t = useT();
  const themeId = useHub((s) => s.theme);
  const themeRef = useRef(themeId);
  themeRef.current = themeId;
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<XTerm>(null);
  const written = useRef(0);
  const format = useRef(createMarkdownAnsi());

  useEffect(() => {
    const xt = new XTerm({
      theme: xtermTheme(themeRef.current),
      // i18n-ignore font family
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize,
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
    format.current = createMarkdownAnsi();
    const ro = new ResizeObserver(() => fit.fit());
    ro.observe(host.current!);
    return () => {
      ro.disconnect();
      xt.dispose();
      term.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fontSize is fixed per mount
  }, [runKey]);

  useEffect(() => {
    if (term.current) term.current.options.theme = xtermTheme(themeId);
  }, [themeId]);

  useEffect(() => {
    const xt = term.current;
    if (!xt) return;
    // A backlog replaces the buffer: rewrite from scratch when it shrank.
    if (chunks.length < written.current) {
      xt.reset();
      written.current = 0;
      format.current = createMarkdownAnsi();
    }
    for (let i = written.current; i < chunks.length; i++) xt.write(format.current(chunks[i]!));
    written.current = chunks.length;
  }, [chunks]);

  return <div ref={host} className="h-full w-full overflow-hidden rounded-[12px] bg-bg-deep p-3" aria-label={t('common.agentOutput')} role="log" />;
}
