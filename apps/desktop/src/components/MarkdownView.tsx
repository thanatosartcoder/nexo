import { memo, useMemo, useState, type ReactNode } from 'react';
import { Check, CheckSquare, Copy, Square } from 'lucide-react';
import { parseMarkdown, type MarkdownBlock, type MarkdownInline } from '@hub/shared';
import { tokenizeCodeLine, type TokenKind } from './diffSyntax';
import { cx } from './primitives';
import { useT } from '../i18n';

const TOKEN_COLOR: Record<TokenKind, string> = {
  kw: 'text-claude',
  str: 'text-gemini',
  num: 'text-gold',
  // i18n-ignore class names
  cmt: 'text-text-muted italic',
  type: 'text-blueprint',
  var: 'text-warning',
};

const LANG_EXT: Record<string, string> = {
  ts: 'ts',
  tsx: 'ts',
  typescript: 'ts',
  js: 'js',
  jsx: 'js',
  javascript: 'js',
  php: 'php',
  rust: 'rs',
  rs: 'rs',
  python: 'py',
  py: 'py',
  sql: 'sql',
  yaml: 'yml',
  yml: 'yml',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  shell: 'sh',
  json: 'js',
};

function renderInlines(nodes: MarkdownInline[], keyPrefix: string): ReactNode {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'text': {
        // Preserve single line breaks inside paragraphs cleanly.
        if (!node.value.includes('\n')) return node.value;
        const parts = node.value.split('\n');
        return parts.map((p, pi) => (
          <span key={`${key}-l${pi}`}>
            {pi > 0 && <br />}
            {p}
          </span>
        ));
      }
      case 'code':
        return (
          <code
            key={key}
            className="rounded-md border border-line bg-bg-deep/90 px-1.5 py-0.5 font-mono text-[0.88em] text-text"
          >
            {node.value}
          </code>
        );
      case 'strong':
        return (
          <strong key={key} className="font-semibold text-text">
            {renderInlines(node.children, key)}
          </strong>
        );
      case 'em':
        return (
          <em key={key} className="italic text-text">
            {renderInlines(node.children, key)}
          </em>
        );
      case 'del':
        return (
          <del key={key} className="text-text-muted line-through">
            {renderInlines(node.children, key)}
          </del>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noreferrer"
            className="break-all text-cta underline decoration-cta/40 underline-offset-2 transition-colors hover:decoration-cta"
          >
            {renderInlines(node.children, key)}
          </a>
        );
    }
  });
}

function CodeBlock({ code, lang }: { code: string; lang?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const ext = lang ? LANG_EXT[lang.toLowerCase()] : undefined;
  const lines = useMemo(() => code.split('\n'), [code]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="overflow-hidden rounded-[12px] border border-line bg-bg-deep/95">
      <div className="flex items-center justify-between border-b border-line px-3 py-1.5">
        <span className="font-mono text-[10.5px] uppercase tracking-wider text-text-muted">{lang || t('markdown.code')}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-[10.5px] text-text-muted transition-colors hover:bg-glass-hover hover:text-text"
        >
          {copied ? <Check size={11} className="text-gemini" /> : <Copy size={11} />}
          {copied ? t('common.copied') : t('common.copy')}
        </button>
      </div>
      <pre className="max-h-80 overflow-auto p-3 font-mono text-[11.5px] leading-relaxed text-text-2">
        <code>
          {lines.map((line, idx) => (
            <div key={idx}>
              {ext
                ? tokenizeCodeLine(line, `block.${ext}`).map((tok, ti) => (
                    <span key={ti} className={tok.kind ? TOKEN_COLOR[tok.kind] : undefined}>
                      {tok.text}
                    </span>
                  ))
                : line || ' '}
            </div>
          ))}
        </code>
      </pre>
    </div>
  );
}

function renderBlocks(
  blocks: MarkdownBlock[],
  keyPrefix: string,
  compact: boolean,
  onToggleChecklist?: (index: number) => void,
): ReactNode {
  return blocks.map((block, idx) => {
    const key = `${keyPrefix}-b${idx}`;
    switch (block.type) {
      case 'heading': {
        const cls =
          block.level === 1
            ? compact
              ? 'text-[15px] font-semibold text-text'
              : 'text-[17px] font-semibold text-text'
            : block.level === 2
              ? compact
                ? 'text-[13.5px] font-semibold text-text'
                : 'text-[15px] font-semibold text-text'
              : 'text-[13px] font-semibold text-text';
        return (
          <p key={key} role="heading" aria-level={block.level} className={cx(cls, idx > 0 && 'pt-1')}>
            {renderInlines(block.inlines, key)}
          </p>
        );
      }
      case 'paragraph':
        return (
          <p key={key} className="break-words leading-relaxed text-text-2">
            {renderInlines(block.inlines, key)}
          </p>
        );
      case 'code':
        return <CodeBlock key={key} code={block.code} lang={block.lang} />;
      case 'hr':
        return <hr key={key} className="border-t border-line" />;
      case 'blockquote':
        return (
          <blockquote key={key} className="space-y-1.5 border-l-2 border-cta/50 pl-3 text-text-muted">
            {renderBlocks(block.blocks, key, compact, onToggleChecklist)}
          </blockquote>
        );
      case 'list': {
        const Tag = block.ordered ? 'ol' : 'ul';
        return (
          <Tag
            key={key}
            className={cx(
              'space-y-1.5',
              // i18n-ignore class names
              block.ordered && 'list-decimal pl-5',
            )}
          >
            {block.items.map((item, ii) => {
              const ik = `${key}-i${ii}`;
              const padStyle = item.indent > 0 ? { paddingLeft: `${Math.min(item.indent, 4) * 14}px` } : undefined;
              if (item.checked !== undefined) {
                const clickable = Boolean(onToggleChecklist && item.checklistIndex !== undefined);
                return (
                  <li key={ik} style={padStyle} className="flex items-start gap-2">
                    {clickable ? (
                      <button
                        type="button"
                        onClick={() => onToggleChecklist?.(item.checklistIndex!)}
                        aria-pressed={item.checked}
                        className="mt-0.5 shrink-0 text-text-muted transition-colors hover:text-text"
                      >
                        {item.checked ? <CheckSquare size={14} className="text-gemini" /> : <Square size={14} />}
                      </button>
                    ) : (
                      <span className="mt-0.5 shrink-0 text-text-muted">
                        {item.checked ? <CheckSquare size={14} className="text-gemini" /> : <Square size={14} />}
                      </span>
                    )}
                    <span className={cx('min-w-0 flex-1 leading-relaxed', item.checked ? 'text-text-muted line-through' : 'text-text-2')}>
                      {renderInlines(item.inlines, ik)}
                    </span>
                  </li>
                );
              }
              if (block.ordered) {
                return (
                  <li key={ik} className="leading-relaxed text-text-2">
                    {renderInlines(item.inlines, ik)}
                  </li>
                );
              }
              return (
                <li key={ik} style={padStyle} className="flex items-start gap-2 leading-relaxed text-text-2">
                  <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-text-muted" aria-hidden />
                  <span className="min-w-0 flex-1">{renderInlines(item.inlines, ik)}</span>
                </li>
              );
            })}
          </Tag>
        );
      }
      case 'table':
        return (
          <div key={key} className="overflow-x-auto rounded-[12px] border border-line">
            <table className="w-full border-collapse text-left text-[12px]">
              <thead className="bg-surface/80">
                <tr className="border-b border-line">
                  {block.headers.map((h, hi) => (
                    <th
                      key={`${key}-h${hi}`}
                      className={cx(
                        'px-3 py-2 font-medium text-text',
                        block.align[hi] === 'center' && 'text-center',
                        block.align[hi] === 'right' && 'text-right',
                      )}
                    >
                      {renderInlines(h, `${key}-h${hi}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {block.rows.map((row, ri) => (
                  <tr key={`${key}-r${ri}`} className="hover:bg-surface/40">
                    {row.map((cell, ci) => (
                      <td
                        key={`${key}-r${ri}-c${ci}`}
                        className={cx(
                          'px-3 py-1.5 text-text-2',
                          block.align[ci] === 'center' && 'text-center',
                          block.align[ci] === 'right' && 'text-right',
                        )}
                      >
                        {renderInlines(cell, `${key}-r${ri}-c${ci}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

export interface MarkdownViewProps {
  content?: string;
  compact?: boolean;
  className?: string;
  /** Optional handler to toggle GFM `- [ ]` / `- [x]` checkboxes directly inline. */
  onToggleChecklist?: (index: number) => void;
}

/**
 * Pure React, zero-dependency, XSS-safe GitHub-Flavored Markdown renderer for Nexo.
 * Supports headings, bold/italic/strikethrough, inline code, syntax-highlighted code
 * blocks with Copy button, interactive GFM checklists, tables, blockquotes and safe links.
 */
export const MarkdownView = memo(function MarkdownView({
  content,
  compact = false,
  className,
  onToggleChecklist,
}: MarkdownViewProps) {
  const blocks = useMemo(() => parseMarkdown(content), [content]);
  if (blocks.length === 0) return null;
  return (
    <div className={cx(compact ? 'space-y-2 text-[12.5px]' : 'space-y-2.5 text-[13px]', className)}>
      {renderBlocks(blocks, 'md', compact, onToggleChecklist)}
    </div>
  );
});
