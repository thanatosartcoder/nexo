import { basename } from 'node:path';
import { fileFacts, isCode, isTestFile, packageNames, psr4Prefixes, resolveImportFile, splitTerms } from '@hub/city';
import { CodeIndex, keyFilesBlock } from '@hub/context-hub';
import { now, type HubDb } from '@hub/db';
import type { CodeIndexStatus } from '@hub/shared';

export interface CodeIndexInput {
  files: string[];
  churn: Map<string, number>;
  /** Module roots of the top-level city (for workspace package names). */
  roots: string[];
  moduleFor: (path: string) => string | undefined;
}

const CONTROL_KEY = 'codeGraph.control';
const ENTRY = /^(index|main|app|mod|__init__|server|cli)\.[a-z]+$/i;

/**
 * Write side of the code index (Plan 5, Fase 17): after every top-level city pass,
 * stores only new/changed/deleted files and their outgoing import edges in one transaction.
 */
export class CodeIndexService {
  readonly index: CodeIndex;
  private state: CodeIndexStatus['state'] = 'idle';
  private error?: string;

  constructor(
    private readonly db: HubDb,
    private readonly repoPath: string,
    private readonly emit: (s: CodeIndexStatus) => void,
  ) {
    this.index = new CodeIndex(db);
  }

  control(): boolean {
    return (this.db.prepare('SELECT value FROM settings WHERE key = ?').get(CONTROL_KEY) as { value: string } | undefined)?.value === '1';
  }

  setControl(enabled: boolean): void {
    this.db
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(CONTROL_KEY, enabled ? '1' : '0');
    this.emit(this.status());
  }

  status(): CodeIndexStatus {
    return { ...this.index.status(), state: this.state, ...(this.error ? { error: this.error } : {}), control: this.control() };
  }

  private inflight?: Promise<{ written: number; removed: number }>;
  private queued?: { input: CodeIndexInput; promise: Promise<{ written: number; removed: number }> };

  /** Overlapping calls coalesce: at most one follow-up run is queued and the latest input wins. */
  sync(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
    if (!this.inflight) {
      const run = this.run(input).finally(() => {
        this.inflight = undefined;
      });
      this.inflight = run;
      return run;
    }
    if (this.queued) {
      this.queued.input = input;
      return this.queued.promise;
    }
    const q = { input, promise: undefined as unknown as Promise<{ written: number; removed: number }> };
    q.promise = this.inflight.then(() => {
      this.queued = undefined;
      return this.sync(q.input);
    });
    this.queued = q;
    return q.promise;
  }

  private async run(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
    this.state = 'indexing';
    this.error = undefined;
    this.emit(this.status());
    try {
      const res = await this.write(input);
      this.state = 'idle';
      return res;
    } catch (err) {
      this.state = 'error';
      this.error = err instanceof Error ? err.message : String(err);
      console.warn(`[code-index] ${this.error}`);
      return { written: 0, removed: 0 };
    } finally {
      this.emit(this.status());
    }
  }

  private async write(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
    const code = input.files.filter(isCode);
    const fileSet = new Set(input.files);
    const stored = new Map(
      (this.db.prepare('SELECT path, stamp, module, churn30d FROM code_files').all() as { path: string; stamp: string; module: string | null; churn30d: number }[]).map(
        (r) => [r.path, r],
      ),
    );
    const ctx = { files: fileSet, packages: packageNames(this.repoPath, input.roots), psr4: psr4Prefixes(this.repoPath) };
    const changed: { path: string; facts: NonNullable<Awaited<ReturnType<typeof fileFacts>>>; module: string | null; churn: number }[] = [];
    const seen = new Map<string, NonNullable<Awaited<ReturnType<typeof fileFacts>>>>();
    for (const path of code) {
      const facts = await fileFacts(this.repoPath, path, true);
      if (!facts) continue;
      seen.set(path, facts);
      const module = input.moduleFor(path) ?? null;
      const churn = input.churn.get(path) ?? 0;
      const old = stored.get(path);
      if (old && old.stamp === facts.stamp && old.module === module && old.churn30d === churn) continue;
      changed.push({ path, facts, module, churn });
    }
    const removed = [...stored.keys()].filter((p) => !seen.has(p));
    // Edge targets depend on the set of indexed files, so any add/remove re-resolves every edge.
    const pathsChanged = !stored.size || removed.length > 0 || [...seen.keys()].some((p) => !stored.has(p));
    if (!changed.length && !removed.length) return { written: 0, removed: 0 };

    const at = now();
    const upsert = this.db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET path_terms = excluded.path_terms, module = excluded.module, loc = excluded.loc,
         churn30d = excluded.churn30d, is_entry = excluded.is_entry, is_test = excluded.is_test, doc = excluded.doc,
         symbols = excluded.symbols, symbol_terms = excluded.symbol_terms, stamp = excluded.stamp, indexed_at = excluded.indexed_at`,
    );
    const dropEdgesFrom = this.db.prepare('DELETE FROM code_edges WHERE from_path = ?');
    const dropEdgesTo = this.db.prepare('DELETE FROM code_edges WHERE to_path = ?');
    const dropFile = this.db.prepare('DELETE FROM code_files WHERE path = ?');
    const addEdge = this.db.prepare(
      'INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, 1) ON CONFLICT(from_path, to_path) DO UPDATE SET weight = weight + 1',
    );
    this.db.exec('BEGIN');
    try {
      for (const p of removed) {
        dropEdgesFrom.run(p);
        dropEdgesTo.run(p);
        dropFile.run(p);
      }
      if (pathsChanged) this.db.exec('DELETE FROM code_edges');
      const link = (from: string, imports: string[]) => {
        for (const spec of imports) {
          const target = resolveImportFile(from, spec, ctx);
          if (target && target !== from) addEdge.run(from, target);
        }
      };
      for (const c of changed) {
        const symbols = c.facts.symbols.join(' ');
        upsert.run(
          c.path,
          splitTerms(c.path),
          c.module,
          c.facts.loc,
          c.churn,
          ENTRY.test(basename(c.path)) ? 1 : 0,
          isTestFile(c.path) ? 1 : 0,
          c.facts.doc ?? null,
          symbols,
          splitTerms(symbols),
          c.facts.stamp,
          at,
        );
        if (!pathsChanged) {
          dropEdgesFrom.run(c.path);
          link(c.path, c.facts.imports);
        }
      }
      if (pathsChanged) for (const [path, facts] of seen) link(path, facts.imports);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { written: changed.length, removed: removed.length };
  }

  /**
   * Key-files block for a run plus whether the run is eligible for the with/without-graph comparison:
   * the task has a building with indexed code files and the block was injected (or control mode withheld it).
   */
  blockFor(module: string | undefined, taskId: string): { block?: { text: string; count: number; paths: string[] }; eligible: boolean } {
    if (!module) return { eligible: false };
    try {
      if (!this.db.prepare('SELECT 1 FROM code_files WHERE module = ? LIMIT 1').get(module)) return { eligible: false };
      if (this.control()) return { eligible: true };
      const edited = (this.db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
      const block = keyFilesBlock(this.index, module, edited);
      return { block, eligible: !!block };
    } catch (err) {
      console.warn(`[code-index] ${err instanceof Error ? err.message : String(err)}`);
      return { eligible: false };
    }
  }
}
