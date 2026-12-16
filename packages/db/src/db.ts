import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import * as sqliteVec from 'sqlite-vec';
import { MIGRATIONS, VEC_TABLE } from './schema';

export type HubDb = DatabaseSync & { hasVec: boolean };

/**
 * Opens (and migrates) the local SQLite database. Uses Node's built-in
 * node:sqlite (FTS5 included) plus the sqlite-vec extension when it loads.
 */
export function openDb(path: string): HubDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { allowExtension: true }) as HubDb;
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;');

  db.hasVec = false;
  try {
    db.loadExtension(sqliteVec.getLoadablePath());
    db.hasVec = true;
  } catch {
    // Semantic search degrades to FTS5 only (ADR-0004).
  }

  migrate(db);
  if (db.hasVec) db.exec(VEC_TABLE);
  return db;
}

function migrate(db: DatabaseSync): void {
  db.exec('CREATE TABLE IF NOT EXISTS _migrations (version INTEGER PRIMARY KEY, at TEXT NOT NULL)');
  const row = db.prepare('SELECT MAX(version) AS v FROM _migrations').get() as { v: number | null };
  const current = row.v ?? 0;
  MIGRATIONS.forEach((sql, i) => {
    const version = i + 1;
    if (version <= current) return;
    db.exec('BEGIN');
    try {
      db.exec(sql);
      db.prepare('INSERT INTO _migrations (version, at) VALUES (?, ?)').run(version, new Date().toISOString());
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  });
}

export function now(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
