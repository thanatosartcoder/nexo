import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from './db';
import { openGlobalDb } from './global';

describe('openDb', () => {
  it('migrates once and is idempotent on reopen', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hub-db-')), 'hub.sqlite');
    const db = openDb(file);
    db.prepare("INSERT INTO settings VALUES ('k','v')").run();
    db.close();
    const again = openDb(file);
    expect(again.prepare('SELECT value FROM settings WHERE key = ?').get('k')).toEqual({ value: 'v' });
    expect(again.prepare('SELECT COUNT(*) AS n FROM _migrations').get()).toEqual({ n: 17 });
  });

  it('v17 adds workflow_runs.note_msg', () => {
    const db = openDb(':memory:');
    const cols = (db.prepare("SELECT name FROM pragma_table_info('workflow_runs')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('note_msg');
  });

  it('v16 adds run_metrics.graph_paths', () => {
    const db = openDb(':memory:');
    const cols = (db.prepare("SELECT name FROM pragma_table_info('run_metrics')").all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('graph_paths');
  });

  it('migrates hub.sqlite v15 with the code index, its FTS triggers and run_metrics', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, 'core', 10, 0, 0, 0, ?, ?, ?, '1:1', '2026-12-17T00:00:00Z')`,
    );
    ins.run('packages/core/src/prompt-library.ts', 'packages core src prompt library ts', 'Library of reusable prompts', 'PromptLibrary', 'PromptLibrary prompt library');
    const hit = () =>
      db.prepare(`SELECT f.path FROM code_fts JOIN code_files f ON f.id = code_fts.rowid WHERE code_fts MATCH ?`).all('"librar"*') as { path: string }[];
    expect(hit().map((r) => r.path)).toEqual(['packages/core/src/prompt-library.ts']);
    db.prepare(`UPDATE code_files SET symbol_terms = 'Other other', path_terms = 'x', doc = NULL WHERE path = ?`).run('packages/core/src/prompt-library.ts');
    expect(hit()).toEqual([]);
    db.prepare('DELETE FROM code_files').run();
    expect((db.prepare(`SELECT COUNT(*) AS n FROM code_fts WHERE code_fts MATCH '"other"*'`).get() as { n: number }).n).toBe(0);
    db.prepare(`INSERT INTO code_edges (from_path, to_path, weight) VALUES ('a.ts', 'b.ts', 2)`).run();
    db.prepare(`INSERT INTO run_metrics (run_id, task_id, module, graph_injected, graph_files, at) VALUES ('r1', 't1', 'core', 1, 12, 'now')`).run();
    expect(db.prepare('SELECT explore_total, tool_total FROM run_metrics').get()).toEqual({ explore_total: 0, tool_total: 0 });
  });

  it('loads sqlite-vec and keeps FTS in sync through triggers', () => {
    const db = openDb(':memory:');
    expect(db.hasVec).toBe(true);
    db.prepare("INSERT INTO memory_chunks (source, text, at) VALUES ('decision', 'Login con JWT en el gateway', 'x')").run();
    expect(db.prepare("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'gateway'").all()).toHaveLength(1);
    db.prepare('DELETE FROM memory_chunks').run();
    expect(db.prepare("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'gateway'").all()).toHaveLength(0);
  });

  it('migrates global.sqlite v3 with rules and prompts unique per (scope, scope_id, slug)', () => {
    const db = openGlobalDb(':memory:');
    try {
      db.prepare(
        `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('r1', 'estilo-php', 'Estilo PHP', 'Usa strict_types.', 'global', '', 1, '[]', '[]', '2026-12-17T00:00:00Z');
      // Same slug allowed in a different scope (repo override)
      db.prepare(
        `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('r2', 'estilo-php', 'Estilo PHP Repo', 'PSR-12.', 'repo', '/tmp/app', 1, '[]', '[]', '2026-12-17T00:00:00Z');
      // Duplicate (scope, scope_id, slug) rejected
      expect(() =>
        db
          .prepare(
            `INSERT INTO rules (id, slug, title, body, scope, scope_id, auto_apply, roles_json, tags_json, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run('r3', 'estilo-php', 'Dup', 'Dup', 'global', '', 0, '[]', '[]', '2026-12-17T00:00:00Z'),
      ).toThrow();
      db.prepare(
        `INSERT INTO prompts (id, slug, title, body, scope, scope_id, rule_slugs_json, tags_json, usage_count, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run('p1', 'revisar-pr', 'Revisar PR', 'Revisa {{rama}}', 'global', '', '["estilo-php"]', '[]', 0, '2026-12-17T00:00:00Z');
      const row = db.prepare('SELECT slug, rule_slugs_json FROM prompts WHERE id = ?').get('p1') as { slug: string; rule_slugs_json: string };
      expect(row.slug).toBe('revisar-pr');
      expect(row.rule_slugs_json).toBe('["estilo-php"]');
    } finally {
      db.close();
    }
  });

  it('migrates hub.sqlite v14 adding tasks.rule_slugs column', () => {
    const db = openDb(':memory:');
    try {
      const cols = db.prepare('PRAGMA table_info(tasks)').all() as { name: string }[];
      expect(cols.some((c) => c.name === 'rule_slugs')).toBe(true);
    } finally {
      db.close();
    }
  });
});
