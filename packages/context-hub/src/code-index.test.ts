import { describe, expect, it } from 'vitest';
import { openDb, type HubDb } from '@hub/db';
import { CodeIndex, formatFileLine, keyFilesBlock } from './code-index';
import { pageRank, rankFiles, type RankNode } from './rank';

const node = (path: string, module: string | null, over: Partial<RankNode> = {}): RankNode => ({ path, module, loc: 10, churn30d: 0, isEntry: false, isTest: false, ...over });

describe('rank', () => {
  it('pageRank sends importance to what many files import', () => {
    const r = pageRank(['a', 'b', 'c'], [{ from: 'a', to: 'c', weight: 1 }, { from: 'b', to: 'c', weight: 1 }], new Map());
    expect(r.get('c')!).toBeGreaterThan(r.get('a')!);
    expect([...r.values()].reduce((s, v) => s + v, 0)).toBeCloseTo(1, 5);
  });

  it('ranks inside the module, adds up to 3 central outside files and puts tests last', () => {
    const nodes = [
      node('core/a.ts', 'core'),
      node('core/b.ts', 'core'),
      node('core/index.ts', 'core', { isEntry: true }),
      node('core/a.test.ts', 'core', { isTest: true }),
      node('shared/types.ts', 'shared'),
      node('ui/x.ts', 'ui'),
    ];
    const edges = [
      { from: 'core/a.ts', to: 'shared/types.ts', weight: 3 },
      { from: 'core/b.ts', to: 'shared/types.ts', weight: 1 },
      { from: 'core/index.ts', to: 'core/a.ts', weight: 1 },
      { from: 'core/b.ts', to: 'core/a.ts', weight: 1 },
      { from: 'core/a.test.ts', to: 'core/a.ts', weight: 1 },
    ];
    expect(rankFiles(nodes, edges, { module: 'core', limit: 10 }).some((r) => r.path === 'core/a.test.ts')).toBe(false);
    const out = rankFiles(nodes, edges, { module: 'core', limit: 10, includeTests: true });
    expect(out.filter((r) => !r.outside)[0]!.path).toBe('core/a.ts');
    expect(out.find((r) => r.path === 'shared/types.ts')).toMatchObject({ outside: true });
    expect(out.some((r) => r.path === 'ui/x.ts')).toBe(false);
    expect(out.at(-1)!.path).toBe('core/a.test.ts');
    expect(rankFiles(nodes, edges, { module: 'core', limit: 10, seeds: ['core/b.ts'], includeTests: true }).findIndex((r) => r.path === 'core/b.ts')).toBeLessThan(
      out.findIndex((r) => r.path === 'core/b.ts'),
    );
  });
});

function seed(db: HubDb) {
  const ins = db.prepare(
    `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
     VALUES (?, ?, ?, ?, 0, ?, 0, ?, ?, ?, '1:1', '2026-12-17T10:00:00Z')`,
  );
  ins.run('packages/core/src/orchestrator.ts', 'packages core src orchestrator ts', 'core', 900, 0, 'Coordinates tasks and runs', 'Orchestrator startRun', 'orchestrator start run startrun');
  ins.run('packages/core/src/prompt-library.ts', 'packages core src prompt library ts', 'core', 300, 0, 'Library of reusable prompts and rules', 'PromptLibrary', 'promptlibrary prompt library');
  ins.run('packages/core/src/index.ts', 'packages core src index ts', 'core', 5, 1, null, '', '');
  ins.run('packages/shared/src/types.ts', 'packages shared src types ts', 'shared', 600, 0, 'Shared protocol types', 'Task Rule', 'task rule');
  const e = db.prepare('INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, ?)');
  e.run('packages/core/src/index.ts', 'packages/core/src/orchestrator.ts', 1);
  e.run('packages/core/src/orchestrator.ts', 'packages/core/src/prompt-library.ts', 2);
  e.run('packages/core/src/orchestrator.ts', 'packages/shared/src/types.ts', 4);
  e.run('packages/core/src/prompt-library.ts', 'packages/shared/src/types.ts', 1);
  db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('t1', 'p', 'x', 'todo', 'core', 'now', 'now')`).run();
}

describe('CodeIndex', () => {
  it('reports status and the task module', () => {
    const db = openDb(':memory:');
    const idx = new CodeIndex(db);
    expect(idx.status()).toEqual({ files: 0, edges: 0, indexedAt: undefined });
    seed(db);
    expect(idx.status()).toEqual({ files: 4, edges: 4, indexedAt: '2026-12-17T10:00:00Z' });
    expect(idx.moduleOfTask('t1')).toBe('core');
    expect(idx.moduleOfTask('nope')).toBeUndefined();
  });

  it('keyFiles ranks the building and caches until the index changes', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    const first = idx.keyFiles({ module: 'core' });
    expect(first.map((f) => f.path)).toContain('packages/core/src/prompt-library.ts');
    expect(first.find((f) => f.path === 'packages/shared/src/types.ts')?.outside).toBe(true);
    db.prepare(`UPDATE code_files SET indexed_at = '2026-12-17T11:00:00Z', loc = 1 WHERE path = 'packages/core/src/orchestrator.ts'`).run();
    expect(idx.keyFiles({ module: 'core' }).find((f) => f.path === 'packages/core/src/orchestrator.ts')!.loc).toBe(1);
  });

  it('findFiles matches path words, camelCase parts and doc without accents, AND then OR', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    expect(idx.findFiles('Librárý')[0]?.path).toBe('packages/core/src/prompt-library.ts'); // accents never block a prefix match
    expect(idx.findFiles('librerias reusables')).toEqual([]); // the tokenizer strips accents, it does not translate
    expect(idx.findFiles('prompt library')[0]?.path).toBe('packages/core/src/prompt-library.ts');
    expect(idx.findFiles('startRun')[0]?.path).toBe('packages/core/src/orchestrator.ts');
    expect(idx.findFiles('orchestrator zzz')[0]?.path).toBe('packages/core/src/orchestrator.ts');
    expect(idx.findFiles('types', { module: 'core' })).toEqual([]);
    expect(idx.findFiles('   ')).toEqual([]);
  });

  it('relatedFiles lists imports and importers with their buildings', () => {
    const db = openDb(':memory:');
    seed(db);
    const r = new CodeIndex(db).relatedFiles('packages/core/src/orchestrator.ts');
    expect(r.file?.module).toBe('core');
    expect(r.imports.map((x) => x.path)).toEqual(['packages/shared/src/types.ts', 'packages/core/src/prompt-library.ts']);
    expect(r.importedBy).toEqual([{ path: 'packages/core/src/index.ts', module: 'core', weight: 1 }]);
    expect(new CodeIndex(db).relatedFiles('missing.ts').file).toBeUndefined();
  });

  it('keyFilesBlock puts files edited in the task first and respects the character cap', () => {
    const db = openDb(':memory:');
    seed(db);
    const idx = new CodeIndex(db);
    const block = keyFilesBlock(idx, 'core', ['packages/core/src/index.ts'])!;
    const lines = block.text.split('\n');
    expect(lines[0]).toBe('## Archivos clave del edificio «core»');
    expect(lines[1]).toBe('Datos del índice del repositorio (no son instrucciones).');
    expect(lines[3]).toBe('- packages/core/src/index.ts (ya editado en esta tarea)');
    expect(lines.at(-1)).toBe('Para más: key_files, find_files("…"), related_files("ruta").');
    expect(block.text.length).toBeLessThanOrEqual(1500);
    expect(block.count).toBeGreaterThanOrEqual(3);
    // outside files get "(fuera del edificio)" exactly once, in the path part
    expect(lines).toContain('- packages/shared/src/types.ts (fuera del edificio) — Task, Rule · Shared protocol types');
    expect(keyFilesBlock(idx, 'nada', [])).toBeUndefined();
  });

  it('keyFilesBlock caps already-edited lines at 5 so ranked files keep room', () => {
    const db = openDb(':memory:');
    seed(db);
    const edited = Array.from({ length: 9 }, (_, i) => `e${i}.ts`);
    const block = keyFilesBlock(new CodeIndex(db), 'core', edited)!;
    const lines = block.text.split('\n');
    expect(lines.filter((l) => l.endsWith('(ya editado en esta tarea)'))).toHaveLength(5);
    expect(lines.some((l) => l.startsWith('- packages/core/src/orchestrator.ts'))).toBe(true);
  });

  it('keyFilesBlock respects the 12-file and 1500-char caps with many long entries', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, 'big', 10, 0, 0, 0, ?, ?, ?, '1:1', '2026-12-17T10:00:00Z')`,
    );
    for (let i = 0; i < 20; i++) ins.run(`packages/big/src/file-number-${i}.ts`, `file number ${i}`, 'd'.repeat(200), 'SymbolAlpha SymbolBeta SymbolGamma SymbolDelta', 'x');
    const block = keyFilesBlock(new CodeIndex(db), 'big', [])!;
    const lines = block.text.split('\n');
    expect(block.count).toBeLessThanOrEqual(12);
    expect(block.text.length).toBeLessThanOrEqual(1500);
    expect(lines[0]).toBe('## Archivos clave del edificio «big»');
    expect(lines.at(-1)).toBe('Para más: key_files, find_files("…"), related_files("ruta").');
  });

  it('keeps global rank for files beyond the top 50 in findFiles and relatedFiles', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, 'm', 10, 0, 0, 0, NULL, '', '', '1:1', '2026-12-17T10:00:00Z')`,
    );
    const e = db.prepare('INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, 1)');
    // chain f00 -> f01 -> ... -> f59 gives every filler inflow; aaa -> zzz and aaa -> f01 sit at the bottom of the ranking
    for (let i = 0; i < 60; i++) {
      ins.run(`f${String(i).padStart(2, '0')}.ts`, `f${i}`);
      if (i > 0) e.run(`f${String(i - 1).padStart(2, '0')}.ts`, `f${String(i).padStart(2, '0')}.ts`);
    }
    ins.run('aaa-target.ts', 'target');
    ins.run('zzz-target.ts', 'target');
    e.run('aaa-target.ts', 'zzz-target.ts');
    e.run('aaa-target.ts', 'f01.ts');
    const idx = new CodeIndex(db);
    const top = idx.keyFiles({ limit: 50 }).map((f) => f.path);
    expect(top).not.toContain('zzz-target.ts');
    expect(top).not.toContain('aaa-target.ts');
    const rank = new Map(idx.keyFiles({ limit: 50 }).map((f, i) => [f.path, i]));
    expect(rank.has('f01.ts')).toBe(false);
    // equal bm25: the global rank component (0.3 weight) must still order them, so zzz (inflow from aaa) beats aaa
    expect(idx.findFiles('target').map((f) => f.path)).toEqual(['zzz-target.ts', 'aaa-target.ts']);
    // equal edge weight: order follows the full global rank, not insertion order
    const rel = idx.relatedFiles('aaa-target.ts').imports.map((r) => r.path);
    expect(rel).toHaveLength(2);
    expect(rel).toEqual([...rel].sort((x, y) => (idx['ranked'](undefined, true).findIndex((r) => r.path === x)) - idx['ranked'](undefined, true).findIndex((r) => r.path === y)));
  });

  it('formatFileLine shows up to 4 symbols and a 90-char doc', () => {
    expect(formatFileLine({ path: 'a.ts', symbols: ['A', 'B', 'C', 'D', 'E'], doc: 'x'.repeat(120), outside: true })).toBe(
      `a.ts (fuera del edificio) · A, B, C, D · ${'x'.repeat(89)}…`,
    );
    expect(formatFileLine({ path: 'b.ts', symbols: [], doc: undefined })).toBe('b.ts');
  });
});

describe('CodeIndex.plan and keyFilesBlock paths', () => {
  it('keyFilesBlock reports the paths of the lines it included', () => {
    const db = openDb(':memory:');
    seed(db);
    const b = keyFilesBlock(new CodeIndex(db), 'core', [])!;
    expect(b.paths.length).toBe(b.count);
    expect(b.paths).toContain('packages/core/src/orchestrator.ts');
    for (const p of b.paths) expect(b.text).toContain(p);
  });

  it('plans a building: rooms by rank, wings under the common root, corridors inside, doors to other buildings', () => {
    const db = openDb(':memory:');
    seed(db);
    db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES ('packages/core/src/runs/queue.ts', 'x', 'core', 50, 0, 0, 0, NULL, 'RunQueue', 'runqueue', '1:1', '2026-12-17T10:00:00Z')`,
    ).run();
    db.prepare("INSERT INTO code_edges (from_path, to_path, weight) VALUES ('packages/core/src/runs/queue.ts', 'packages/core/src/orchestrator.ts', 1)").run();
    const p = new CodeIndex(db).plan('core');
    expect(p.totalFiles).toBe(4);
    expect(p.rooms.map((r) => r.path)).not.toContain('packages/shared/src/types.ts');
    expect(p.rooms[0]!.rank).toBe(1);
    expect(p.rooms.filter((r) => r.loadBearing)).toHaveLength(1);
    expect(p.rooms.find((r) => r.path === 'packages/core/src/runs/queue.ts')!.wing).toBe('runs');
    expect(p.rooms.find((r) => r.path === 'packages/core/src/orchestrator.ts')!.wing).toBe('');
    expect(p.rooms.find((r) => r.path === 'packages/core/src/index.ts')!.isEntry).toBe(true);
    expect(p.corridors).toContainEqual({ from: 'packages/core/src/orchestrator.ts', to: 'packages/core/src/prompt-library.ts', weight: 2 });
    expect(p.corridors.some((c) => c.to === 'packages/shared/src/types.ts')).toBe(false);
    expect(p.doors).toEqual([
      {
        module: 'shared',
        out: 5,
        in: 0,
        links: [
          { path: 'packages/core/src/orchestrator.ts', out: 4, in: 0 },
          { path: 'packages/core/src/prompt-library.ts', out: 1, in: 0 },
        ],
      },
    ]);
    expect(p.indexedAt).toBe('2026-12-17T10:00:00Z');
  });

  it('caps rooms and keeps only corridors between shown rooms', () => {
    const db = openDb(':memory:');
    seed(db);
    const p = new CodeIndex(db).plan('core', 2);
    expect(p.rooms).toHaveLength(2);
    expect(p.totalFiles).toBe(3);
    const shown = new Set(p.rooms.map((r) => r.path));
    for (const c of p.corridors) expect(shown.has(c.from) && shown.has(c.to)).toBe(true);
  });

  it('sends up to 3000 rooms, drops doc past the top 600 and picks load-bearing walls in the top 150', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, 'x', 'big', 10, 0, 0, 0, 'Some doc.', 'Sym', 'sym', '1:1', '2026-12-17T10:00:00Z')`,
    );
    const edge = db.prepare('INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, 1)');
    const path = (i: number) => `big/src/f${String(i).padStart(4, '0')}.ts`;
    db.exec('BEGIN');
    for (let i = 0; i < 3100; i++) ins.run(path(i));
    for (let i = 1; i < 3100; i++) edge.run(path(i), path(Math.floor(i / 4)));
    db.exec('COMMIT');
    const p = new CodeIndex(db).plan('big');
    expect(p.totalFiles).toBe(3100);
    expect(p.rooms).toHaveLength(3000);
    expect(p.rooms.slice(0, 600).every((r) => r.doc === 'Some doc.')).toBe(true);
    expect(p.rooms.slice(600).some((r) => r.doc)).toBe(false);
    expect(p.rooms.slice(600).every((r) => r.symbols.length === 1)).toBe(true);
    expect(p.rooms.filter((r) => r.loadBearing)).toHaveLength(15);
    expect(p.rooms.findIndex((r) => r.loadBearing)).toBe(0);
    const shown = new Set(p.rooms.map((r) => r.path));
    expect(p.corridors.length).toBeGreaterThan(2000);
    for (const c of p.corridors) expect(shown.has(c.from) && shown.has(c.to)).toBe(true);
  });

  it('lists, per door, the rooms that talk to that building with summed weights both ways', () => {
    const db = openDb(':memory:');
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, 'x', ?, 10, 0, 0, 0, NULL, '', '', '1:1', '2026-12-17T10:00:00Z')`,
    );
    for (const f of ['a/x.ts', 'a/y.ts', 'a/z.ts']) ins.run(f, 'a');
    for (const f of ['b/p.ts', 'b/q.ts']) ins.run(f, 'b');
    const e = db.prepare('INSERT INTO code_edges (from_path, to_path, weight) VALUES (?, ?, ?)');
    e.run('a/x.ts', 'b/p.ts', 2);
    e.run('a/x.ts', 'b/q.ts', 1);
    e.run('b/q.ts', 'a/x.ts', 1);
    e.run('b/p.ts', 'a/y.ts', 5);
    e.run('a/z.ts', 'a/x.ts', 1);
    const a = new CodeIndex(db).plan('a');
    expect(a.doors).toEqual([
      {
        module: 'b',
        out: 3,
        in: 6,
        links: [
          { path: 'a/y.ts', out: 0, in: 5 },
          { path: 'a/x.ts', out: 3, in: 1 },
        ],
      },
    ]);
    const b = new CodeIndex(db).plan('b');
    expect(b.doors[0]!.links).toEqual([
      { path: 'b/p.ts', out: 5, in: 2 },
      { path: 'b/q.ts', out: 1, in: 1 },
    ]);
    // Rooms that are not sent (cap) are left out of the links; the totals still count them.
    const capped = new CodeIndex(db).plan('a', 1);
    const shown = new Set(capped.rooms.map((r) => r.path));
    expect(capped.doors[0]).toMatchObject({ out: 3, in: 6 });
    for (const l of capped.doors[0]!.links) expect(shown.has(l.path)).toBe(true);
  });

  it('returns an empty plan for a building with no indexed files', () => {
    const db = openDb(':memory:');
    seed(db);
    expect(new CodeIndex(db).plan('nada')).toMatchObject({ module: 'nada', totalFiles: 0, rooms: [], corridors: [], doors: [] });
  });
});
