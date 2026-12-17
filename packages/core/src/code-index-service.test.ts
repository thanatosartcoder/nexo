import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import type { CodeIndexStatus } from '@hub/shared';
import { CodeIndexService } from './code-index-service';
import { gitRepo } from './test-helpers';

function setup() {
  const repo = gitRepo();
  writeFileSync(join(repo, 'src', 'pagos', 'index.ts'), "/** Payments entry. */\nimport { total } from './calc';\nimport { fmt } from '../reportes';\nexport function pay() {}\n");
  writeFileSync(join(repo, 'src', 'pagos', 'calc.ts'), 'export const total = 1;\n');
  writeFileSync(join(repo, 'src', 'reportes', 'index.ts'), '// Report helpers\nexport const fmt = 2;\n');
  const db = openDb(':memory:');
  const statuses: CodeIndexStatus[] = [];
  const svc = new CodeIndexService(db, repo, (s) => statuses.push(s));
  const files = ['src/pagos/index.ts', 'src/pagos/calc.ts', 'src/reportes/index.ts', 'CONTEXT.md'];
  const input = {
    files,
    churn: new Map([['src/pagos/calc.ts', 3]]),
    roots: ['src/pagos', 'src/reportes'],
    moduleFor: (p: string) => (p.startsWith('src/pagos') ? 'pagos' : p.startsWith('src/reportes') ? 'reportes' : undefined),
  };
  return { repo, db, svc, statuses, input };
}

describe('CodeIndexService', () => {
  it('indexes code files with module, symbols, doc, entry flag and file-level edges', async () => {
    const { db, svc, statuses, input } = setup();
    expect(await svc.sync(input)).toEqual({ written: 3, removed: 0 });
    const row = db.prepare('SELECT module, is_entry, doc, symbols FROM code_files WHERE path = ?').get('src/pagos/index.ts');
    expect(row).toEqual({ module: 'pagos', is_entry: 1, doc: 'Payments entry.', symbols: 'pay' });
    expect(db.prepare('SELECT churn30d FROM code_files WHERE path = ?').get('src/pagos/calc.ts')).toEqual({ churn30d: 3 });
    expect(db.prepare('SELECT from_path, to_path, weight FROM code_edges ORDER BY to_path').all()).toEqual([
      { from_path: 'src/pagos/index.ts', to_path: 'src/pagos/calc.ts', weight: 1 },
      { from_path: 'src/pagos/index.ts', to_path: 'src/reportes/index.ts', weight: 1 },
    ]);
    expect(statuses.map((s) => s.state)).toEqual(['indexing', 'idle']);
    expect(svc.status()).toMatchObject({ files: 3, edges: 2, state: 'idle', control: false });
  });

  it('rewrites only changed files and removes deleted ones in one pass', async () => {
    const { repo, db, svc, input } = setup();
    await svc.sync(input);
    await new Promise((r) => setTimeout(r, 5));
    writeFileSync(join(repo, 'src', 'pagos', 'calc.ts'), 'export const total = 1;\nexport const tax = 2;\n');
    rmSync(join(repo, 'src', 'reportes', 'index.ts'));
    const res = await svc.sync({ ...input, files: input.files.filter((f) => f !== 'src/reportes/index.ts') });
    expect(res).toEqual({ written: 1, removed: 1 });
    expect(db.prepare('SELECT symbols FROM code_files WHERE path = ?').get('src/pagos/calc.ts')).toEqual({ symbols: 'total tax' });
    expect(db.prepare('SELECT COUNT(*) AS n FROM code_edges WHERE to_path = ?').get('src/reportes/index.ts')).toEqual({ n: 0 });
  });

  it('builds the key-files block for a task unless control mode is on', async () => {
    const { db, svc, input } = setup();
    await svc.sync(input);
    db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('t1', 'p', 'x', 'todo', 'pagos', 'now', 'now')`).run();
    expect(svc.blockFor('pagos', 't1')?.text).toContain('## Archivos clave del edificio «pagos»');
    expect(svc.blockFor(undefined, 't1')).toBeUndefined();
    svc.setControl(true);
    expect(svc.control()).toBe(true);
    expect(svc.blockFor('pagos', 't1')).toBeUndefined();
  });

  it('reports an error state instead of throwing', async () => {
    const { svc, statuses, input } = setup();
    const bad = { ...input, moduleFor: () => { throw new Error('boom'); } };
    await expect(svc.sync(bad)).resolves.toEqual({ written: 0, removed: 0 });
    expect(statuses.at(-1)).toMatchObject({ state: 'error', error: 'boom' });
  });
});
