import { parseChecklist } from './checklist';

/** Safe inline AST node produced by `parseInlineMarkdown` (zero raw HTML). */
export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'em'; children: MarkdownInline[] }
  | { type: 'del'; children: MarkdownInline[] }
  | { type: 'link'; href: string; children: MarkdownInline[] };

export interface MarkdownListItem {
  inlines: MarkdownInline[];
  /** Set for GFM task list items (`- [ ]` / `- [x]`), matching `toggleChecklistItem` index. */
  checked?: boolean;
  checklistIndex?: number;
  indent: number;
}

export type MarkdownAlign = 'left' | 'center' | 'right';

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; inlines: MarkdownInline[] }
  | { type: 'paragraph'; inlines: MarkdownInline[] }
  | { type: 'code'; lang?: string; code: string }
  | { type: 'hr' }
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | { type: 'list'; ordered: boolean; items: MarkdownListItem[] }
  | { type: 'table'; align: MarkdownAlign[]; headers: MarkdownInline[][]; rows: MarkdownInline[][][] };

const SAFE_URL_RE = /^https?:\/\/[^\s<>]+$/i;

/** Validates external links strictly to http(s) to prevent javascript:/data: XSS. */
export function safeMarkdownUrl(raw: string): string | undefined {
  const clean = raw.trim();
  return SAFE_URL_RE.test(clean) ? clean : undefined;
}

/**
 * Parses inline Markdown: `code`, `[label](url)`, bare `https://...` autolinks,
 * `**strong**`, `*em*`, `~~del~~`. Bounded recursion depth prevents pathological inputs.
 */
export function parseInlineMarkdown(input: string, depth = 0): MarkdownInline[] {
  if (!input) return [];
  if (depth > 4) return [{ type: 'text', value: input }];

  const out: MarkdownInline[] = [];
  const pushText = (value: string) => {
    if (!value) return;
    const prev = out.at(-1);
    if (prev && prev.type === 'text') prev.value += value;
    else out.push({ type: 'text', value });
  };

  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i]!;

    // Backslash escape for Markdown punctuation
    if (ch === '\\' && i + 1 < n && /[\\`*_{}[\]()#+\-.!~|]/.test(input[i + 1]!)) {
      pushText(input[i + 1]!);
      i += 2;
      continue;
    }

    // Inline code: `...`
    if (ch === '`') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) {
        out.push({ type: 'code', value: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket > i + 1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          const label = input.slice(i + 1, closeBracket);
          const rawUrl = input.slice(closeBracket + 2, closeParen).trim();
          const safe = safeMarkdownUrl(rawUrl);
          if (safe) {
            out.push({ type: 'link', href: safe, children: parseInlineMarkdown(label, depth + 1) });
          } else {
            pushText(label);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bare HTTP(S) autolink
    if ((ch === 'h' || ch === 'H') && /^https?:\/\//i.test(input.slice(i, i + 8))) {
      const m = /^https?:\/\/[^\s<>()[\]]+(?:\([^\s<>()[\]]*\)[^\s<>()[\]]*)*/i.exec(input.slice(i));
      if (m) {
        let raw = m[0]!;
        let trimmed = '';
        while (/[.,;:!?]$/.test(raw)) {
          trimmed = raw.slice(-1) + trimmed;
          raw = raw.slice(0, -1);
        }
        const safe = safeMarkdownUrl(raw);
        if (safe) {
          out.push({ type: 'link', href: safe, children: [{ type: 'text', value: raw }] });
          if (trimmed) pushText(trimmed);
          i += m[0]!.length;
          continue;
        }
      }
    }

    // Strong: **...** or __...__
    if ((ch === '*' && input[i + 1] === '*') || (ch === '_' && input[i + 1] === '_')) {
      const delim = input.slice(i, i + 2);
      const end = input.indexOf(delim, i + 2);
      if (end > i + 2 && input[i + 2] !== ' ') {
        out.push({ type: 'strong', children: parseInlineMarkdown(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // Strikethrough: ~~...~~
    if (ch === '~' && input[i + 1] === '~') {
      const end = input.indexOf('~~', i + 2);
      if (end > i + 2) {
        out.push({ type: 'del', children: parseInlineMarkdown(input.slice(i + 2, end), depth + 1) });
        i = end + 2;
        continue;
      }
    }

    // Emphasis: *...* or _..._ (avoid splitting snake_case identifiers on '_')
    if (ch === '*' || (ch === '_' && (i === 0 || !/[A-Za-z0-9]/.test(input[i - 1]!)))) {
      const end = input.indexOf(ch, i + 1);
      const afterOk = ch === '*' || end + 1 >= n || !/[A-Za-z0-9]/.test(input[end + 1]!);
      if (end > i + 1 && input[i + 1] !== ' ' && input[end - 1] !== ' ' && afterOk) {
        out.push({ type: 'em', children: parseInlineMarkdown(input.slice(i + 1, end), depth + 1) });
        i = end + 1;
        continue;
      }
    }

    pushText(ch);
    i++;
  }

  return out;
}

const FENCE_RE = /^(\s*)(`{3,}|~{3,})\s*([^\s`~]*)\s*$/;
const HEADING_RE = /^\s*(#{1,4})\s+(.+?)\s*#*\s*$/;
const HR_RE = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const QUOTE_RE = /^\s*>\s?(.*)$/;
const UL_RE = /^(\s*)[-*+]\s+(.*)$/;
const OL_RE = /^(\s*)\d+[.)]\s+(.*)$/;
const TASK_PREFIX_RE = /^\[([ xX])\]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;

function splitTableRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((c) => c.trim());
}

function parseTableAlign(line: string): MarkdownAlign[] {
  return splitTableRow(line).map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) return 'center';
    if (right) return 'right';
    return 'left';
  });
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx] ?? '';
  if (!line.trim()) return true;
  if (FENCE_RE.test(line) || HEADING_RE.test(line) || HR_RE.test(line) || QUOTE_RE.test(line)) return true;
  if (UL_RE.test(line) || OL_RE.test(line)) return true;
  if (line.includes('|') && idx + 1 < lines.length && TABLE_SEP_RE.test(lines[idx + 1]!)) return true;
  return false;
}

function parseBlockLines(lines: string[], checklistByLine: Map<number, number>, lineOffset = 0): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }

    // 1. Fenced code block
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const markerChar = fence[2]![0]!;
      const markerLen = fence[2]!.length;
      const lang = fence[3]?.trim() || undefined;
      const codeLines: string[] = [];
      i++;
      while (i < lines.length) {
        const closeLine = lines[i]!;
        const trimmed = closeLine.trim();
        if (trimmed.length >= markerLen && [...trimmed].every((c) => c === markerChar)) {
          i++;
          break;
        }
        codeLines.push(closeLine);
        i++;
      }
      blocks.push({ type: 'code', ...(lang ? { lang } : {}), code: codeLines.join('\n') });
      continue;
    }

    // 2. Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' });
      i++;
      continue;
    }

    // 3. Heading
    const heading = HEADING_RE.exec(line);
    if (heading) {
      const level = Math.min(4, Math.max(1, heading[1]!.length)) as 1 | 2 | 3 | 4;
      blocks.push({ type: 'heading', level, inlines: parseInlineMarkdown(heading[2]!) });
      i++;
      continue;
    }

    // 4. Blockquote
    if (QUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = QUOTE_RE.exec(lines[i]!);
        if (!qm) break;
        quoteLines.push(qm[1]!);
        i++;
      }
      blocks.push({ type: 'blockquote', blocks: parseBlockLines(quoteLines, new Map(), 0) });
      continue;
    }

    // 5. GFM Table
    if (line.includes('|') && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]!)) {
      const headerCells = splitTableRow(line);
      const align = parseTableAlign(lines[i + 1]!);
      i += 2;
      const rows: MarkdownInline[][][] = [];
      while (i < lines.length && lines[i]!.trim() && lines[i]!.includes('|')) {
        const cells = splitTableRow(lines[i]!);
        rows.push(headerCells.map((_, colIdx) => parseInlineMarkdown(cells[colIdx] ?? '')));
        i++;
      }
      blocks.push({
        type: 'table',
        align,
        headers: headerCells.map((h) => parseInlineMarkdown(h)),
        rows,
      });
      continue;
    }

    // 6. Ordered or unordered list (with GFM task checkboxes)
    const ulMatch = UL_RE.exec(line);
    const olMatch = !ulMatch ? OL_RE.exec(line) : null;
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const items: MarkdownListItem[] = [];
      while (i < lines.length) {
        const cur = lines[i]!;
        const m = ordered ? OL_RE.exec(cur) : UL_RE.exec(cur);
        if (!m) break;
        const indent = Math.floor(m[1]!.length / 2);
        let body = m[2]!;
        let checked: boolean | undefined;
        let checklistIndex: number | undefined;
        if (!ordered) {
          const tm = TASK_PREFIX_RE.exec(body);
          if (tm) {
            checked = tm[1]!.toLowerCase() === 'x';
            body = tm[2]!;
            checklistIndex = checklistByLine.get(lineOffset + i);
          }
        }
        items.push({
          inlines: parseInlineMarkdown(body),
          ...(checked !== undefined ? { checked, checklistIndex } : {}),
          indent,
        });
        i++;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // 7. Paragraph (collect consecutive plain lines)
    const paraLines: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlockStarter(lines, i)) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    blocks.push({ type: 'paragraph', inlines: parseInlineMarkdown(paraLines.join('\n')) });
  }

  return blocks;
}

/** Parses Markdown text into a safe, pure AST ready for React rendering. */
export function parseMarkdown(source?: string): MarkdownBlock[] {
  if (!source || !source.trim()) return [];
  const checklistByLine = new Map<number, number>();
  for (const item of parseChecklist(source)) {
    checklistByLine.set(item.lineIndex, item.index);
  }
  const lines = source.split(/\r?\n/);
  return parseBlockLines(lines, checklistByLine, 0);
}

/** Joins handoff sections into Markdown: `Heading: text` for goal and risks, the heading over its bullets for lists. */
export function memorySectionsMarkdown(sections: readonly { kind: string; text: string }[], heading: (kind: string) => string): string {
  return sections.map((x) => `${heading(x.kind)}:${x.kind === 'goal' || x.kind === 'risks' ? ' ' : '\n'}${x.text}`).join('\n\n');
}
