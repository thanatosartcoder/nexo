import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from './db';

describe('openDb', () => {
  it('migrates once and is idempotent on reopen', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'hub-db-')), 'hub.sqlite');
    const db = openDb(file);
    db.prepare("INSERT INTO settings VALUES ('k','v')").run();
    db.close();
    const again = openDb(file);
    expect(again.prepare('SELECT value FROM settings WHERE key = ?').get('k')).toEqual({ value: 'v' });
    expect(again.prepare('SELECT COUNT(*) AS n FROM _migrations').get()).toEqual({ n: 13 });
  });

  it('loads sqlite-vec and keeps FTS in sync through triggers', () => {
    const db = openDb(':memory:');
    expect(db.hasVec).toBe(true);
    db.prepare("INSERT INTO memory_chunks (source, text, at) VALUES ('decision', 'Login con JWT en el gateway', 'x')").run();
    expect(db.prepare("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'gateway'").all()).toHaveLength(1);
    db.prepare('DELETE FROM memory_chunks').run();
    expect(db.prepare("SELECT rowid FROM memory_fts WHERE memory_fts MATCH 'gateway'").all()).toHaveLength(0);
  });
});
