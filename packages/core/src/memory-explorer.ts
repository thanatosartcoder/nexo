import { existsSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileMatchesPaths } from '@hub/city';
import type { ContextStore, Memory } from '@hub/context-hub';
import type { HubDb } from '@hub/db';
import { memorySectionsMarkdown, type DocCandidate, type MemoryEntry, type MemorySection, type MemorySectionKind, type MemorySource } from '@hub/shared';

export interface MemoryFilter {
  source?: MemorySource;
  module?: string;
  /** Optional repo-relative folder/file prefixes (Plan 3, sub-module memory filtering). */
  paths?: string[];
  days?: number;
}

type Row = Record<string, any>;

function moduleFromFiles(files: string[], moduleFor: (path: string) => string | undefined): string | undefined {
  for (const f of files) {
    const m = moduleFor(f);
    if (m) return m;
  }
  return undefined;
}

function parseNoteText(text: string): { title: string; body: string; module?: string } {
  const nl = text.indexOf('\n');
  const first = (nl >= 0 ? text.slice(0, nl) : text).trim();
  const body = nl >= 0 ? text.slice(nl + 1).trim() : '';
  const modMatch = /\s+\[modulo:([^\]]+)\]$/.exec(first);
  const module = modMatch?.[1]?.trim();
  const title = modMatch ? first.slice(0, modMatch.index).trim() : first || 'Nota';
  return { title, body, ...(module ? { module } : {}) };
}

function parseDocText(ref: string, text: string): { title: string; body: string } {
  const nl = text.indexOf('\n');
  const first = (nl >= 0 ? text.slice(0, nl) : text).trim();
  const body = nl >= 0 ? text.slice(nl + 1).trim() : '';
  const cleanTitle = first.replace(/^#+\s*/, '').trim() || ref;
  return { title: cleanTitle, body };
}

/** English headings of the flat handoff body (the UI words them from `sections`). */
const SECTION_HEADING: Record<MemorySectionKind, string> = {
  goal: 'Goal',
  done: 'Done',
  pending: 'Pending',
  decisions: 'Decisions',
  risks: 'Risks',
};

function handoffSections(payload: { goal?: string; done?: string[]; pending?: string[]; decisions?: string[]; risks?: string }): MemorySection[] {
  const bullets = (xs: string[]) => xs.map((x) => `- ${x}`).join('\n');
  const out: MemorySection[] = [];
  if (payload.goal) out.push({ kind: 'goal', text: payload.goal });
  if (payload.done?.length) out.push({ kind: 'done', text: bullets(payload.done) });
  if (payload.pending?.length) out.push({ kind: 'pending', text: bullets(payload.pending) });
  if (payload.decisions?.length) out.push({ kind: 'decisions', text: bullets(payload.decisions) });
  if (payload.risks) out.push({ kind: 'risks', text: payload.risks });
  return out;
}

function loadAllEntries(
  db: HubDb,
  store: ContextStore,
  moduleFor: (path: string) => string | undefined,
): MemoryEntry[] {
  const taskModules = new Map<string, string>();
  const taskTitles = new Map<string, string>();
  for (const t of db.prepare('SELECT id, title, module FROM tasks').all() as Row[]) {
    if (t.module) taskModules.set(t.id, t.module);
    if (t.title) taskTitles.set(t.id, t.title);
  }

  const out: MemoryEntry[] = [];

  for (const r of db.prepare('SELECT * FROM decisions ORDER BY at DESC').all() as Row[]) {
    const files: string[] = JSON.parse(r.files ?? '[]');
    const mod = (r.task_id ? taskModules.get(r.task_id) : undefined) ?? moduleFromFiles(files, moduleFor);
    out.push({
      id: `decision:${r.id}`,
      source: 'decision',
      ref: r.id,
      title: r.title,
      body: r.rationale,
      at: r.at,
      ...(mod ? { module: mod } : {}),
      ...(r.task_id ? { taskId: r.task_id } : {}),
      ...(r.author_model ? { authorModel: r.author_model } : {}),
      ...(files.length ? { files } : {}),
      editable: true,
    });
  }

  for (const r of db.prepare('SELECT * FROM handoffs ORDER BY at DESC, rowid DESC').all() as Row[]) {
    let payload: { goal?: string; done?: string[]; pending?: string[]; files?: string[]; decisions?: string[]; risks?: string } = {};
    try {
      payload = JSON.parse(r.payload);
    } catch {
      // Keep empty payload.
    }
    const files = Array.isArray(payload.files) ? payload.files : [];
    const mod = (r.task_id ? taskModules.get(r.task_id) : undefined) ?? moduleFromFiles(files, moduleFor);
    const sections = handoffSections(payload);
    const title = taskTitles.get(r.task_id) ?? payload.goal;
    out.push({
      id: `handoff:${r.id}`,
      source: 'handoff',
      ref: r.id,
      title: title ?? `Handoff ${r.task_id}`,
      body: memorySectionsMarkdown(sections, (k) => SECTION_HEADING[k as MemorySectionKind]) || String(r.payload),
      ...(sections.length ? { sections } : {}),
      ...(title === undefined ? { untitledId: String(r.task_id) } : {}),
      at: r.at,
      ...(mod ? { module: mod } : {}),
      ...(r.task_id ? { taskId: r.task_id } : {}),
      ...(r.from_model ? { authorModel: r.from_model } : {}),
      ...(files.length ? { files } : {}),
      editable: false,
    });
  }

  for (const r of db.prepare("SELECT id, ref, text, at FROM memory_chunks WHERE source = 'note' ORDER BY at DESC, id DESC").all() as Row[]) {
    const ref = String(r.ref ?? r.id);
    const parsed = parseNoteText(String(r.text ?? ''));
    out.push({
      id: `note:${ref}`,
      source: 'note',
      ref,
      title: parsed.title,
      body: parsed.body,
      at: r.at,
      ...(parsed.module ? { module: parsed.module } : {}),
      editable: true,
    });
  }

  for (const r of db.prepare("SELECT id, ref, text, at FROM memory_chunks WHERE source = 'doc' ORDER BY ref ASC").all() as Row[]) {
    const ref = String(r.ref ?? r.id);
    const filePath = ref.split('#')[0]!;
    const parsed = parseDocText(ref, String(r.text ?? ''));
    const mod = moduleFor(filePath);
    out.push({
      id: `doc:${ref}`,
      source: 'doc',
      ref,
      title: parsed.title,
      body: parsed.body,
      at: r.at,
      ...(mod ? { module: mod } : {}),
      files: [filePath],
      editable: false,
    });
  }

  const ctxText = store.readMasterContext();
  if (ctxText.trim()) {
    const chunk = db.prepare("SELECT at FROM memory_chunks WHERE source = 'context' AND ref = 'CONTEXT.md' ORDER BY id DESC LIMIT 1").get() as { at: string } | undefined;
    out.push({
      id: 'context:CONTEXT.md',
      source: 'context',
      ref: 'CONTEXT.md',
      title: 'CONTEXT.md',
      body: ctxText,
      at: chunk?.at ?? new Date().toISOString(),
      editable: true,
    });
  }

  return out;
}

function matchesFilter(entry: MemoryEntry, filter: MemoryFilter): boolean {
  if (filter.source && entry.source !== filter.source) return false;
  if (filter.paths?.length) {
    const fileHit = Boolean(entry.files?.some((f) => fileMatchesPaths(f, filter.paths!)));
    const noteFallback = !entry.files?.length && Boolean(filter.module && entry.module === filter.module);
    if (!fileHit && !noteFallback) return false;
  } else if (filter.module && entry.module !== filter.module) {
    return false;
  }
  if (filter.days && filter.days > 0) {
    const cutoff = Date.now() - filter.days * 86_400_000;
    const t = Date.parse(entry.at);
    if (Number.isFinite(t) && t < cutoff) return false;
  }
  return true;
}

export function listMemoryEntries(
  db: HubDb,
  store: ContextStore,
  moduleFor: (path: string) => string | undefined,
  filter: MemoryFilter = {},
): MemoryEntry[] {
  return loadAllEntries(db, store, moduleFor)
    .filter((e) => matchesFilter(e, filter))
    .sort((a, b) => b.at.localeCompare(a.at));
}

export async function searchMemoryEntries(
  db: HubDb,
  store: ContextStore,
  memory: Memory,
  moduleFor: (path: string) => string | undefined,
  query: string,
  filter: MemoryFilter = {},
): Promise<MemoryEntry[]> {
  const clean = query.trim();
  if (!clean) return listMemoryEntries(db, store, moduleFor, filter);
  const all = loadAllEntries(db, store, moduleFor);
  const byKey = new Map(all.map((e) => [`${e.source}:${e.ref}`, e]));
  const hits = await memory.search(clean, 30);
  const matched: MemoryEntry[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    const key = `${h.source}:${h.ref ?? h.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = byKey.get(key);
    if (!entry || !matchesFilter(entry, filter)) continue;
    matched.push({ ...entry, score: h.score });
  }
  // Also include direct substring matches on CONTEXT.md if CONTEXT.md wasn't indexed yet.
  const ctx = byKey.get('context:CONTEXT.md');
  if (ctx && !seen.has('context:CONTEXT.md') && matchesFilter(ctx, filter) && ctx.body.toLowerCase().includes(clean.toLowerCase())) {
    matched.push(ctx);
  }
  return matched;
}

// ── Document import (Fase 8.2) ───────────────────────────────────────────────

export interface MarkdownSection {
  anchor: string;
  heading: string;
  content: string;
}

function slugAnchor(text: string): string {
  const s = text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return s || 'seccion';
}

/** Splits a Markdown file into sections by `##` headings (Fase 8.2). */
export function splitMarkdownSections(filePath: string, text: string): MarkdownSection[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const rawSections: { heading: string; lines: string[] }[] = [];
  let docTitle = filePath.split('/').at(-1) ?? filePath;
  let current: { heading: string; lines: string[] } | undefined;

  for (const line of lines) {
    const h1 = /^#\s+(.+)$/.exec(line);
    if (h1 && !current && rawSections.length === 0) {
      docTitle = h1[1]!.trim();
    }
    const h2 = /^##\s+(.+)$/.exec(line);
    if (h2) {
      if (current && current.lines.join('\n').trim()) rawSections.push(current);
      current = { heading: h2[1]!.trim(), lines: [] };
      continue;
    }
    if (!current) current = { heading: docTitle, lines: [] };
    current.lines.push(line);
  }
  if (current && current.lines.join('\n').trim()) rawSections.push(current);

  const used = new Set<string>();
  const out: MarkdownSection[] = [];
  for (const sec of rawSections) {
    const body = sec.lines.join('\n').trim();
    // Skip an intro block that only contains the `# Title` line when `##` sections follow.
    if (rawSections.length > 1 && sec === rawSections[0] && body.replace(/^#\s+.+$/m, '').trim() === '') continue;
    const base = slugAnchor(sec.heading);
    let anchor = base;
    let n = 2;
    while (used.has(anchor)) anchor = `${base}-${n++}`;
    used.add(anchor);
    out.push({ anchor, heading: sec.heading, content: body });
  }
  return out;
}

const DOC_CANDIDATE = /^(?:readme(?:\.[^/]+)?|claude\.md|agents\.md|docs\/.+\.md|(?:.+\/)?adr-[^/]+\.md)$/i;

export function listDocCandidates(repoPath: string, files: string[], db: HubDb): DocCandidate[] {
  const importedFiles = new Set<string>();
  for (const r of db.prepare("SELECT ref FROM memory_chunks WHERE source = 'doc'").all() as { ref: string | null }[]) {
    if (r.ref) importedFiles.add(r.ref.split('#')[0]!);
  }
  const out: DocCandidate[] = [];
  for (const rel of files) {
    if (!DOC_CANDIDATE.test(rel)) continue;
    const abs = join(repoPath, rel);
    if (!existsSync(abs)) continue;
    try {
      const s = statSync(abs);
      if (!s.isFile() || s.size > 512 * 1024) continue;
      const content = readFileSync(abs, 'utf8');
      const sections = splitMarkdownSections(rel, content).length;
      if (sections === 0) continue;
      out.push({
        path: rel,
        sizeKb: Math.max(1, Math.round(s.size / 1024)),
        sections,
        imported: importedFiles.has(rel),
      });
    } catch {
      // Ignore unreadable files.
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

/** Imports selected Markdown docs into `memory_chunks` as `source: 'doc'` (local embeddings only). */
export async function importDocuments(repoPath: string, memory: Memory, paths: string[]): Promise<{ files: number; chunks: number }> {
  const root = resolve(repoPath);
  let filesImported = 0;
  let chunks = 0;
  for (const raw of [...new Set(paths)]) {
    const rel = raw.replace(/^\.\//, '').replaceAll('\\', '/');
    const abs = resolve(root, rel);
    if (!abs.startsWith(root + sep) || !existsSync(abs)) continue;
    const text = readFileSync(abs, 'utf8');
    const sections = splitMarkdownSections(rel, text);
    // Re-importing replaces previous chunks of the same file.
    memory.removeByPrefix('doc', rel);
    for (const sec of sections) {
      await memory.index('doc', `${rel}#${sec.anchor}`, `${sec.heading} (${rel})\n${sec.content}`);
      chunks++;
    }
    filesImported++;
  }
  return { files: filesImported, chunks };
}
