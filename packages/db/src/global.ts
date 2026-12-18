import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export type GlobalDb = DatabaseSync;

/**
 * Versioned migrations for ~/.hub-ia/global.sqlite (Plan 2, Fase 9.4, ADR-0022).
 * Shared across all open repositories in the Workspace: open repos list,
 * quotas, quota history, model prices and shared router/UI settings.
 */
export const GLOBAL_MIGRATIONS: string[] = [
  /* 1 — Fase 9.4 shared workspace tables */ `
  CREATE TABLE workspace_repos (
    path TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    added_at TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE quota_windows (
    provider TEXT NOT NULL, model TEXT NOT NULL, window TEXT NOT NULL,
    used_pct REAL, resets_at TEXT, source TEXT, updated_at TEXT,
    PRIMARY KEY (provider, model, window)
  );

  CREATE TABLE quota_samples (
    provider TEXT NOT NULL, window TEXT NOT NULL, used_pct REAL NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX quota_samples_idx ON quota_samples(provider, window, at);

  CREATE TABLE model_prices (
    model TEXT PRIMARY KEY, input_per_mtok REAL, output_per_mtok REAL, updated_at TEXT
  );
  INSERT OR IGNORE INTO model_prices (model, input_per_mtok, output_per_mtok, updated_at) VALUES
    ('gemini-4-carbon', 4.00, 20.00, '2026-12-14'),
    ('gemini-4-neon', 3.00, 15.00, '2026-12-14'),
    ('gemini-4-hydrogen', 1.50, 7.50, '2026-12-14');

  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
  `,
  /* 2 — Plan 4 Fase 13.2: workspace profiles grouping repositories with shared commands & favorite flows */ `
  CREATE TABLE workspace_profiles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    color TEXT,
    repos_json TEXT NOT NULL DEFAULT '[]',
    allowed_commands_json TEXT NOT NULL DEFAULT '[]',
    favorite_flows_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL
  );
  `,
  /* 3 — Plan 5 Fase 16: reusable rules and prompts library with scope inheritance */ `
  CREATE TABLE rules (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('global', 'profile', 'repo')),
    scope_id TEXT NOT NULL DEFAULT '',
    auto_apply INTEGER NOT NULL DEFAULT 0,
    roles_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    updated_at TEXT NOT NULL,
    UNIQUE (scope, scope_id, slug)
  );
  CREATE INDEX rules_scope_idx ON rules(scope, scope_id);

  CREATE TABLE prompts (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('global', 'profile', 'repo')),
    scope_id TEXT NOT NULL DEFAULT '',
    rule_slugs_json TEXT NOT NULL DEFAULT '[]',
    tags_json TEXT NOT NULL DEFAULT '[]',
    usage_count INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    UNIQUE (scope, scope_id, slug)
  );
  CREATE INDEX prompts_scope_idx ON prompts(scope, scope_id);
  `,
];

/** Opens (and migrates) the global Hub IA SQLite database (~/.hub-ia/global.sqlite). */
export function openGlobalDb(path: string): GlobalDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');
  migrateGlobal(db);
  return db;
}

function migrateGlobal(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS _global_migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM _global_migrations').get() as { v: number | null };
  const current = row.v ?? 0;
  GLOBAL_MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (version <= current) return;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _global_migrations (version, at) VALUES (?, ?)').run(version, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  });
}
