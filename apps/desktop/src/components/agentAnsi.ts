/**
 * Turns the markdown agents write into ANSI styling for xterm, as chunks arrive: headings in the accent colour,
 * **bold**, `inline code`, bullets and fenced code blocks. Lines that already carry escape codes (status and tool
 * lines from core) pass through untouched. Stateful across chunks for fences and partial lines.
 */

const ESC = '\x1b[';
const RESET = `${ESC}0m`;
const BOLD = `${ESC}1m`;
const DIM = `${ESC}2m`;
const ITALIC = `${ESC}3m`;
const ACCENT = `${ESC}35m`;
const CODE = `${ESC}36m`;
const MUTED = `${ESC}90m`;

function inline(text: string): string {
  // Code spans first, so ** inside them stays literal.
  return text
    .split(/(`[^`\n]+`)/)
    .map((part, i) => {
      if (i % 2 === 1) return `${CODE}${part.slice(1, -1)}${RESET}`;
      return part.replace(/\*\*([^*\n]+?)\*\*/g, `${BOLD}$1${RESET}`);
    })
    .join('');
}

export function createMarkdownAnsi(): (chunk: string) => string {
  let inFence = false;
  /** Whether the next character starts a new line (a chunk may end mid-line). */
  let atLineStart = true;

  const line = (raw: string, isLineStart: boolean): string => {
    if (raw.includes('\x1b')) return raw;
    if (/^\s*```/.test(raw) && isLineStart) {
      inFence = !inFence;
      return `${DIM}${raw.trim()}${RESET}`;
    }
    if (inFence) return isLineStart ? `${MUTED}│${RESET} ${raw}` : raw;
    if (!isLineStart) return inline(raw);
    const heading = /^(#{1,6})\s+(.*)$/.exec(raw);
    if (heading) return `${BOLD}${ACCENT}${heading[2]}${RESET}`;
    if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(raw)) return `${MUTED}${'─'.repeat(24)}${RESET}`;
    const quote = /^>\s?(.*)$/.exec(raw);
    if (quote) return `${MUTED}│${RESET} ${ITALIC}${inline(quote[1]!)}${RESET}`;
    const bullet = /^(\s*)[-*+]\s+(.*)$/.exec(raw);
    if (bullet) return `${bullet[1]}${MUTED}•${RESET} ${inline(bullet[2]!)}`;
    return inline(raw);
  };

  return (chunk: string) => {
    const parts = chunk.split('\n');
    let out = '';
    parts.forEach((part, i) => {
      const start = i === 0 ? atLineStart : true;
      if (part) out += line(part, start);
      if (i < parts.length - 1) out += '\n';
    });
    atLineStart = chunk.endsWith('\n') || (chunk === '' && atLineStart);
    return out;
  };
}
