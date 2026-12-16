import type { FileDiff } from '@hub/shared';

export interface DiffLine {
  kind: 'hunk' | 'add' | 'del' | 'ctx';
  oldLine?: number;
  newLine?: number;
  text: string;
  /** Stable key for inline review comments. */
  key: string;
}

export interface SplitRow {
  hunk?: string;
  left?: DiffLine;
  right?: DiffLine;
}

const HUNK_RE = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/;

/** Parses a git unified diff patch into numbered lines ready for Unified or Split rendering. */
export function parsePatchLines(patch: string): DiffLine[] {
  const raw = patch.split('\n');
  const start = raw.findIndex((l) => l.startsWith('@@'));
  const slice = start >= 0 ? raw.slice(start) : raw;
  const out: DiffLine[] = [];
  let oldLn = 0;
  let newLn = 0;

  for (let i = 0; i < slice.length; i++) {
    const l = slice[i]!;
    if (l.startsWith('@@')) {
      const m = HUNK_RE.exec(l);
      if (m) {
        oldLn = Number(m[1]);
        newLn = Number(m[2]);
      }
      out.push({ kind: 'hunk', text: l, key: `h:${i}` });
      continue;
    }
    if (l.startsWith('\\ No newline')) continue;
    if (l.startsWith('+')) {
      out.push({ kind: 'add', newLine: newLn, text: l.slice(1), key: `a:${newLn}:${i}` });
      newLn++;
    } else if (l.startsWith('-')) {
      out.push({ kind: 'del', oldLine: oldLn, text: l.slice(1), key: `d:${oldLn}:${i}` });
      oldLn++;
    } else {
      const text = l.startsWith(' ') ? l.slice(1) : l;
      out.push({ kind: 'ctx', oldLine: oldLn, newLine: newLn, text, key: `c:${oldLn}:${newLn}:${i}` });
      oldLn++;
      newLn++;
    }
  }
  return out;
}

/** Pairs consecutive deletion and addition blocks side by side for Split diff view. */
export function toSplitRows(lines: DiffLine[]): SplitRow[] {
  const rows: SplitRow[] = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i]!;
    if (cur.kind === 'hunk') {
      rows.push({ hunk: cur.text });
      i++;
      continue;
    }
    if (cur.kind === 'ctx') {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i]!.kind === 'del') dels.push(lines[i++]!);
    while (i < lines.length && lines[i]!.kind === 'add') adds.push(lines[i++]!);
    const count = Math.max(dels.length, adds.length);
    for (let j = 0; j < count; j++) {
      rows.push({ left: dels[j], right: adds[j] });
    }
  }
  return rows;
}

export type TokenKind = 'kw' | 'str' | 'num' | 'cmt' | 'type' | 'var';
export interface CodeToken {
  text: string;
  kind?: TokenKind;
}

const KW_TS = new Set([
  'import', 'export', 'from', 'default', 'function', 'return', 'const', 'let', 'var', 'if', 'else', 'for', 'while',
  'switch', 'case', 'break', 'continue', 'async', 'await', 'try', 'catch', 'finally', 'throw', 'new', 'class',
  'extends', 'implements', 'interface', 'type', 'enum', 'readonly', 'private', 'public', 'protected', 'static',
  'true', 'false', 'null', 'undefined', 'typeof', 'instanceof', 'void', 'in', 'of', 'as', 'satisfies',
]);
const KW_PHP = new Set([
  'php', 'namespace', 'use', 'class', 'interface', 'trait', 'enum', 'extends', 'implements', 'function', 'fn',
  'public', 'private', 'protected', 'static', 'readonly', 'final', 'abstract', 'return', 'if', 'else', 'elseif',
  'foreach', 'for', 'while', 'switch', 'case', 'match', 'break', 'continue', 'try', 'catch', 'finally', 'throw',
  'new', 'true', 'false', 'null', 'array', 'self', 'parent', 'const', 'echo', 'yield',
]);
const KW_RUST = new Set([
  'use', 'mod', 'pub', 'fn', 'let', 'mut', 'const', 'static', 'struct', 'enum', 'trait', 'impl', 'for', 'in',
  'while', 'loop', 'if', 'else', 'match', 'return', 'break', 'continue', 'async', 'await', 'move', 'ref',
  'where', 'type', 'true', 'false', 'self', 'Self', 'crate', 'super', 'unsafe', 'extern',
]);
const KW_PY = new Set([
  'import', 'from', 'as', 'def', 'class', 'return', 'if', 'elif', 'else', 'for', 'in', 'while', 'try', 'except',
  'finally', 'raise', 'with', 'async', 'await', 'lambda', 'yield', 'pass', 'break', 'continue', 'True', 'False',
  'None', 'and', 'or', 'not', 'is',
]);
const KW_SQL = new Set([
  'SELECT', 'FROM', 'WHERE', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'ON', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
  'DELETE', 'CREATE', 'TABLE', 'ALTER', 'DROP', 'INDEX', 'AND', 'OR', 'NOT', 'NULL', 'AS', 'ORDER', 'BY', 'GROUP',
  'LIMIT', 'PRIMARY', 'KEY', 'FOREIGN', 'REFERENCES', 'DEFAULT', 'BEGIN', 'COMMIT', 'ROLLBACK',
]);

function keywordsFor(filePath: string): { words: Set<string>; caseInsensitive?: boolean; hashComment?: boolean; dashComment?: boolean } {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.php') || lower.endsWith('.phtml')) return { words: KW_PHP, hashComment: true };
  if (lower.endsWith('.rs')) return { words: KW_RUST };
  if (lower.endsWith('.py')) return { words: KW_PY, hashComment: true };
  if (lower.endsWith('.sql')) return { words: KW_SQL, caseInsensitive: true, dashComment: true };
  if (lower.endsWith('.yml') || lower.endsWith('.yaml') || lower.endsWith('.sh')) return { words: KW_PY, hashComment: true };
  return { words: KW_TS };
}

const TOKEN_RE =
  /(\/\/.*$|\/\*.*?\*\/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`|\$[A-Za-z_]\w*|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/gm;

/** Lightweight single-pass syntax highlighter (lives inside the lazy DiffView chunk). */
export function tokenizeCodeLine(line: string, filePath: string): CodeToken[] {
  if (!line) return [{ text: ' ' }];
  const cfg = keywordsFor(filePath);
  const trimmed = line.trimStart();
  if (
    (cfg.hashComment && trimmed.startsWith('#')) ||
    (cfg.dashComment && trimmed.startsWith('--')) ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  ) {
    return [{ text: line, kind: 'cmt' }];
  }

  const out: CodeToken[] = [];
  let last = 0;
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(line); m; m = TOKEN_RE.exec(line)) {
    if (m.index > last) out.push({ text: line.slice(last, m.index) });
    const tok = m[0];
    let kind: TokenKind | undefined;
    if (tok.startsWith('//') || tok.startsWith('/*')) kind = 'cmt';
    else if (tok.startsWith("'") || tok.startsWith('"') || tok.startsWith('`')) kind = 'str';
    else if (tok.startsWith('$')) kind = 'var';
    else if (/^\d/.test(tok)) kind = 'num';
    else if (cfg.words.has(cfg.caseInsensitive ? tok.toUpperCase() : tok)) kind = 'kw';
    else if (/^[A-Z][A-Za-z0-9_]*$/.test(tok)) kind = 'type';
    out.push({ text: tok, kind });
    last = m.index + tok.length;
  }
  if (last < line.length) out.push({ text: line.slice(last) });
  return out.length ? out : [{ text: line }];
}

export interface FileTreeNode {
  name: string;
  path: string;
  file?: FileDiff;
  children: FileTreeNode[];
}

/** Builds a compact VS Code-style collapsible folder tree from a flat list of FileDiffs. */
export function buildFileTree(files: FileDiff[]): FileTreeNode[] {
  const root: FileTreeNode = { name: '', path: '', children: [] };

  for (const f of files) {
    const parts = f.path.split('/').filter(Boolean);
    let cur = root;
    let acc = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]!;
      acc = acc ? `${acc}/${part}` : part;
      const isLeaf = i === parts.length - 1;
      let next = cur.children.find((c) => c.name === part && Boolean(c.file) === isLeaf);
      if (!next) {
        next = { name: part, path: acc, ...(isLeaf ? { file: f } : {}), children: [] };
        cur.children.push(next);
      }
      cur = next;
    }
  }

  // Compact single-folder chains (e.g. apps -> desktop -> src becomes "apps/desktop/src") and sort dirs first.
  const compact = (nodes: FileTreeNode[]): FileTreeNode[] =>
    nodes
      .map((node) => {
        if (node.file) return node;
        let cur = node;
        while (!cur.file && cur.children.length === 1 && !cur.children[0]!.file) {
          const only = cur.children[0]!;
          cur = { name: `${cur.name}/${only.name}`, path: only.path, children: only.children };
        }
        return { ...cur, children: compact(cur.children) };
      })
      .sort((a, b) => {
        if (Boolean(a.file) !== Boolean(b.file)) return a.file ? 1 : -1;
        return a.name.localeCompare(b.name);
      });

  return compact(root.children);
}
