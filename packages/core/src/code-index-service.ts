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

  async sync(input: CodeIndexInput): Promise<{ written: number; removed: number }> {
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
    const seen = new Set<string>();
    for (const path of code) {
      const facts = await fileFacts(this.repoPath, path, true);
      if (!facts) continue;
      seen.add(path);
      const module = input.moduleFor(path) ?? null;
      const churn = input.churn.get(path) ?? 0;
      const old = stored.get(path);
      if (old && old.stamp === facts.stamp && old.module === module && old.churn30d === churn) continue;
      changed.push({ path, facts, module, churn });
    }
    const removed = [...stored.keys()].filter((p) => !seen.has(p));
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
        dropEdgesFrom.run(c.path);
        for (const spec of c.facts.imports) {
          const target = resolveImportFile(c.path, spec, ctx);
          if (target && target !== c.path) addEdge.run(c.path, target);
        }
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
    return { written: changed.length, removed: removed.length };
  }

  /** Key-files block for a run, or undefined (no module, control mode, empty building, or any read error). */
  blockFor(module: string | undefined, taskId: string): { text: string; count: number } | undefined {
    if (!module || this.control()) return undefined;
    try {
      const edited = (this.db.prepare('SELECT path FROM task_files WHERE task_id = ? ORDER BY at').all(taskId) as { path: string }[]).map((r) => r.path);
      return keyFilesBlock(this.index, module, edited);
    } catch (err) {
      console.warn(`[code-index] ${err instanceof Error ? err.message : String(err)}`);
      return undefined;
    }
  }
}
