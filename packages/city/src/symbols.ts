import { extname } from 'node:path';

const MAX_SYMBOLS = 30;
const MAX_DOC = 200;
const JS_EXT = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.vue', '.svelte', '.astro']);

const JS_DECL = /^export\s+(?:default\s+)?(?:declare\s+)?(?:async\s+)?(?:abstract\s+)?(?:function\*?|class|interface|type|enum|const|let|var)\s+([A-Za-z_$][\w$]*)/;
const JS_DECLARATOR = /^,\s*([A-Za-z_$][\w$]*)\s*=/;

/** Extra declarators of `export const a = 1, b = 2`: only commas at bracket depth 0, before any arrow. */
function extraDeclarators(line: string): string[] {
  const out: string[] = [];
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') depth--;
    else if (c === '=' && line[i + 1] === '>') break;
    else if (c === ',' && depth === 0) {
      const m = JS_DECLARATOR.exec(line.slice(i));
      if (m) out.push(m[1]!);
    }
  }
  return out;
}
const JS_REEXPORT = /^export\s*\{([^}]*)\}/;
const JS_COMPONENT = /^(?:function\s+([A-Z][\w$]*)\s*\(|(?:const|let)\s+([A-Z][\w$]*)\s*=\s*(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>)/;
const PY_DECL = /^(?:async\s+)?(?:def|class)\s+([A-Za-z]\w*)/;
const PHP_TYPE = /^(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/;
const PHP_FN = /^(?:public\s+(?:static\s+)?)?function\s+&?([A-Za-z_]\w*)/;

/** Names a file defines (exports, top-level classes/functions), in order of appearance. */
export function symbolsOf(file: string, text: string): string[] {
  const ext = extname(file).toLowerCase();
  const out: string[] = [];
  const add = (n: string | undefined) => {
    if (n && !out.includes(n) && out.length < MAX_SYMBOLS) out.push(n);
  };
  for (const raw of text.split('\n')) {
    if (out.length >= MAX_SYMBOLS) break;
    if (JS_EXT.has(ext)) {
      const line = raw.trimEnd();
      const decl = JS_DECL.exec(line);
      if (decl) {
        if (decl[1] !== 'extends' && decl[1] !== 'implements') add(decl[1]);
        if (/^export\s+(?:const|let|var)\s/.test(line)) for (const n of extraDeclarators(line)) add(n);
        continue;
      }
      const re = JS_REEXPORT.exec(line);
      if (re) {
        for (const part of re[1]!.split(',')) add(part.trim().replace(/^type\s+/, '').split(/\s+as\s+/).pop()?.trim() || undefined);
        continue;
      }
      const comp = JS_COMPONENT.exec(line);
      if (comp) add(comp[1] ?? comp[2]);
    } else if (ext === '.py') {
      const m = PY_DECL.exec(raw);
      if (m && !m[1]!.startsWith('_')) add(m[1]);
    } else if (ext === '.php') {
      const line = raw.trim();
      const t = PHP_TYPE.exec(line);
      if (t) {
        add(t[1]);
        continue;
      }
      const f = PHP_FN.exec(line);
      if (f) add(f[1]);
    }
  }
  return out;
}

const LICENSE = /copyright|license|licence|spdx/i;
const clip = (s: string) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, MAX_DOC) : undefined;
};

/** First descriptive comment / docstring of a file (licenses and shebangs skipped). */
export function docOf(file: string, text: string): string | undefined {
  const ext = extname(file).toLowerCase();
  const lines = text.split('\n');
  let i = 0;
  if (lines[0]?.startsWith('#!')) i++;
  if (ext === '.php' && lines[i]?.trim().startsWith('<?php')) i++;
  while (i < lines.length) {
    const l = lines[i]!.trim();
    if (!l || /^(['"])use [a-z ]+\1;?$/.test(l)) {
      i++;
      continue;
    }
    let body: string | undefined;
    if (l.startsWith('/*')) {
      const buf: string[] = [];
      for (; i < lines.length; i++) {
        buf.push(lines[i]!);
        if (lines[i]!.includes('*/')) break;
      }
      i++;
      body = buf.join(' ').replace(/^\s*\/\*+!?/, '').replace(/\*+\/\s*$/, '').replace(/(^|\s)\*(?=\s|$)/g, ' ');
    } else if (l.startsWith('//') || (l.startsWith('#') && (ext === '.py' || ext === '.sh' || ext === '.rb'))) {
      const mark = l.startsWith('//') ? '//' : '#';
      const buf: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(mark)) buf.push(lines[i++]!.trim().slice(mark.length));
      body = buf.join(' ');
    } else if (ext === '.py' && /^[rubf]*("""|''')/i.test(l)) {
      const q = l.includes('"""') ? '"""' : "'''";
      const start = l.indexOf(q) + 3;
      const end = l.indexOf(q, start);
      if (end >= 0) body = l.slice(start, end);
      else {
        const buf = [l.slice(start)];
        for (i++; i < lines.length && !lines[i]!.includes(q); i++) buf.push(lines[i]!);
        if (i < lines.length) buf.push(lines[i]!.slice(0, lines[i]!.indexOf(q)));
        body = buf.join(' ');
      }
      i++;
    } else {
      return undefined; // code before any comment
    }
    if (body !== undefined && !LICENSE.test(body)) return clip(body);
  }
  return undefined;
}

/** Lowercase search terms: path separators and punctuation split, camelCase words added after the whole word. */
export function splitTerms(s: string): string {
  const out: string[] = [];
  for (const word of s.normalize('NFD').replace(/\p{M}/gu, '').split(/[^A-Za-z0-9]+/).filter(Boolean)) {
    out.push(word.toLowerCase());
    const parts = word.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
    if (parts.length > 1) out.push(...parts.map((p) => p.toLowerCase()));
  }
  return out.join(' ');
}
