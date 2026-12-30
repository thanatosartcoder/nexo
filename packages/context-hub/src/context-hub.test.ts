import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { openDb } from '@hub/db';
import { HashEmbedder } from './embedder';
import { Memory, ftsQuery } from './memory';
import { CodeIndex } from './code-index';
import { createContextHubServer, type RunContext } from './server';
import { ContextStore, buildHandoffPrompt } from './store';
import { syncInstructionFiles } from './sync';

function setup() {
  const repo = mkdtempSync(join(tmpdir(), 'hub-ctx-'));
  const db = openDb(':memory:');
  const memory = new Memory(db, new HashEmbedder());
  const store = new ContextStore(db, memory, repo);
  return { repo, db, memory, store };
}

describe('Memory (hybrid search)', () => {
  it('escapes free text into a safe FTS query', () => {
    expect(ftsQuery('¿cómo "manejamos" auth?')).toBe('"manejamos" OR "auth"');
    expect(ftsQuery('?! a')).toBeUndefined();
    expect(ftsQuery('informes en excel para el jefe')).toBe('"informes" OR "excel" OR "jefe"');
  });

  it('finds by keyword and ranks the best match first', async () => {
    const { memory } = setup();
    await memory.index('decision', 'd1', 'Login con JWT firmado en el gateway');
    await memory.index('decision', 'd2', 'Exportar reportes a CSV con streaming');
    await memory.index('note', null, 'El gateway valida el token JWT en cada request');
    const hits = await memory.search('jwt gateway', 3);
    expect(hits[0]?.text).toMatch(/JWT/);
    expect(hits.map((h) => h.ref)).not.toContain('d2');
  });

  it('re-indexing the same ref replaces the old text', async () => {
    const { memory, db } = setup();
    await memory.index('context', 'CONTEXT.md#1', 'versión vieja');
    await memory.index('context', 'CONTEXT.md#1', 'versión nueva');
    expect(db.prepare('SELECT COUNT(*) AS n FROM memory_chunks').get()).toEqual({ n: 1 });
    expect((await memory.search('nueva'))[0]?.text).toBe('versión nueva');
  });

  it('works keyword-only without an embedder', async () => {
    const db = openDb(':memory:');
    const memory = new Memory(db);
    await memory.index('note', null, 'pagos con stripe');
    expect(await memory.search('stripe')).toHaveLength(1);
  });
});

describe('Memory with a slow embedder', () => {
  it('never blocks: indexes and searches by keyword, then backfills vectors', async () => {
    const db = openDb(':memory:');
    if (!db.hasVec) return;
    const real = new HashEmbedder();
    let release!: () => void;
    const ready = new Promise<void>((r) => (release = r));
    // Simulates a model still downloading: embed() waits until released.
    const slow = { dim: real.dim, embed: async (t: string[]) => (await ready, real.embed(t)) };
    const memory = new Memory(db, slow, 50);

    const t0 = Date.now();
    await memory.index('decision', 'd1', 'Usamos JWT firmado en el gateway');
    expect((await memory.search('JWT gateway')).map((h) => h.ref)).toEqual(['d1']);
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(db.prepare('SELECT COUNT(*) AS n FROM memory_vec').get()).toEqual({ n: 0 });

    release();
    await memory.backfill();
    expect(db.prepare('SELECT COUNT(*) AS n FROM memory_vec').get()).toEqual({ n: 1 });
  });
});

describe('ContextStore', () => {
  it('returns the latest handoff and builds a bootstrap prompt from it', async () => {
    const { store } = setup();
    await store.writeHandoff({ taskId: 't1', goal: 'Exportar CSV', done: ['endpoint'], pending: ['tests'], files: ['a.ts'], decisions: [] }, 'claude-sonnet-5-5');
    await store.writeHandoff({ taskId: 't1', goal: 'Exportar CSV', done: ['endpoint', 'tests'], pending: ['docs'], files: ['a.ts'], decisions: [] }, 'claude-sonnet-5-5');
    const h = store.getHandoff('t1')!;
    expect(h.payload.pending).toEqual(['docs']);
    const prompt = buildHandoffPrompt(h, '# Contexto', 'usa pnpm');
    expect(prompt).toContain('Pending:\n- docs');
    expect(prompt).toContain('usa pnpm');
  });

  it('project context includes CONTEXT.md, decisions and topic memory', async () => {
    const { store, repo } = setup();
    writeFileSync(join(repo, 'CONTEXT.md'), 'Monorepo pnpm. Usar zod.');
    await store.saveDecision({ title: 'Fechas en UTC', rationale: 'Siempre ISO 8601 en UTC' });
    const ctx = await store.getProjectContext('fechas');
    expect(ctx).toContain('Monorepo pnpm');
    expect(ctx).toContain('**Fechas en UTC**');
    expect(ctx).toContain('Memory related to "fechas"');
  });
});

describe('MCP server', () => {
  let client: Client;

  beforeEach(async () => {
    const { store, memory } = setup();
    const server = createContextHubServer(store, memory, { taskId: 'task-env', model: 'gemini-4-neon' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    client = new Client({ name: 'test', version: '0' });
    await client.connect(b);
  });

  const call = async (name: string, args: Record<string, unknown>) => {
    const r = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: r.content[0]?.text ?? '', isError: r.isError };
  };

  it('exposes the six tools of SPEC §6.1', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ['get_handoff', 'get_project_context', 'list_files_touched', 'save_decision', 'search_memory', 'write_handoff'].sort(),
    );
  });

  it('write_handoff then get_handoff, using the taskId from the run env', async () => {
    await call('write_handoff', { goal: 'CSV', done: ['a'], pending: ['b'], files: [], decisions: [] });
    const r = await call('get_handoff', {});
    expect(r.text).toContain('Handoff for task task-env (from gemini-4-neon)');
    expect(r.text).toContain('Pending:\n- b');
  });

  it('write_handoff accepts risks as a list', async () => {
    await call('write_handoff', { goal: 'g', done: [], pending: [], files: [], decisions: [], risks: ['sin tests', 'sin tsc'] });
    expect((await call('get_handoff', {})).text).toContain('Risks: sin tests; sin tsc');
  });

  it('save_decision is searchable through search_memory', async () => {
    await call('save_decision', { title: 'Usar Redis para colas', rationale: 'BullMQ ya está en el stack' });
    expect((await call('search_memory', { query: 'colas redis' })).text).toContain('Usar Redis para colas');
  });
});

describe('syncInstructionFiles', () => {
  it('generates, refreshes, and never clobbers manual or foreign files', () => {
    const repo = mkdtempSync(join(tmpdir(), 'hub-sync-'));
    writeFileSync(join(repo, 'CONTEXT.md'), 'v1');
    writeFileSync(join(repo, 'AGENTS.md'), 'mío');
    expect(syncInstructionFiles(repo).map((r) => r.status)).toEqual(['written', 'written', 'foreign']);

    writeFileSync(join(repo, 'CONTEXT.md'), 'v2');
    const gemini = join(repo, 'GEMINI.md');
    writeFileSync(gemini, readFileSync(gemini, 'utf8') + 'nota a mano\n');
    const r = syncInstructionFiles(repo);
    expect(r.map((x) => x.status)).toEqual(['written', 'edited', 'foreign']);
    expect(r[1]?.body).toContain('nota a mano');
    expect(readFileSync(join(repo, 'CLAUDE.md'), 'utf8')).toMatch(/hash:[0-9a-f]{12} -->\nv2\n$/);
    expect(syncInstructionFiles(repo)[0]?.status).toBe('unchanged');
  });

  it('writes an English Nexo header and still recognises files with the old Spanish header', () => {
    const repo = mkdtempSync(join(tmpdir(), 'hub-sync-'));
    writeFileSync(join(repo, 'CONTEXT.md'), 'v2\n');
    const sha = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 12);
    const old = (body: string, h = sha(body)) => `<!-- generado por Hub IA desde CONTEXT.md · no editar · hash:${h} -->\n${body}`; // i18n-ignore: legacy header
    writeFileSync(join(repo, 'CLAUDE.md'), old('v1\n')); // untouched old file: ours, refreshed
    writeFileSync(join(repo, 'GEMINI.md'), old('v1\nnota a mano\n', sha('v1\n'))); // old header, edited by hand
    const r = syncInstructionFiles(repo);
    expect(r.map((x) => x.status)).toEqual(['written', 'edited', 'written']);
    expect(r[1]?.body).toBe('v1\nnota a mano\n');
    const claude = readFileSync(join(repo, 'CLAUDE.md'), 'utf8');
    expect(claude).toBe(`<!-- generated by Nexo from CONTEXT.md · do not edit · hash:${sha('v2\n')} -->\nv2\n`);
    expect(syncInstructionFiles(repo).map((x) => x.status)).toEqual(['unchanged', 'edited', 'unchanged']);
  });
});


describe('MCP code graph tools', () => {
  async function connect(withTaskModule: boolean) {
    const { store, memory, db } = setup();
    const ins = db.prepare(
      `INSERT INTO code_files (path, path_terms, module, loc, churn30d, is_entry, is_test, doc, symbols, symbol_terms, stamp, indexed_at)
       VALUES (?, ?, ?, 10, 0, 0, 0, ?, ?, ?, '1:1', 'now')`,
    );
    ins.run('src/pagos/calc.ts', 'src pagos calc ts', 'pagos', 'Totals for payments', 'total', 'total');
    ins.run('src/pagos/index.ts', 'src pagos index ts', 'pagos', null, 'pay', 'pay');
    ins.run('src/reportes/index.ts', 'src reportes index ts', 'reportes', null, 'fmt', 'fmt');
    db.prepare(`INSERT INTO code_edges (from_path, to_path, weight) VALUES ('src/pagos/index.ts', 'src/pagos/calc.ts', 1)`).run();
    if (withTaskModule) db.prepare(`INSERT INTO tasks (id, project_id, title, status, module, created_at, updated_at) VALUES ('task-env', 'p', 'x', 'todo', 'pagos', 'now', 'now')`).run();
    const server = createContextHubServer(store, memory, { taskId: 'task-env' }, new CodeIndex(db));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(b);
    return async (name: string, args: Record<string, unknown> = {}) =>
      ((await c.callTool({ name, arguments: args })) as { content: { text: string }[] }).content[0]!.text;
  }

  it('key_files defaults to the building of the task', async () => {
    const call = await connect(true);
    const out = await call('key_files');
    expect(out.split('\n')[0]).toBe('Key files of "pagos":');
    expect(out).toContain('src/pagos/calc.ts · total · Totals for payments');
    expect(out).not.toContain('src/reportes');
  });

  it('key_files without a task building ranks the whole repo', async () => {
    const call = await connect(false);
    expect((await call('key_files')).split('\n')[0]).toBe('Key files of the repository:');
  });

  it('find_files and related_files answer in compact lines', async () => {
    const call = await connect(true);
    expect(await call('find_files', { query: 'payments' })).toContain('src/pagos/calc.ts');
    expect(await call('find_files', { query: 'zzz' })).toBe('No results for "zzz".');
    const rel = await call('related_files', { path: 'src/pagos/index.ts' });
    expect(rel).toContain('Imports:\n- src/pagos/calc.ts (pagos)');
    expect(rel).toContain('Imported by:\n- (none)');
    expect(await call('related_files', { path: 'x.ts' })).toBe('"x.ts" is not in the code index.');
  });

  it('says the index is not ready when it is empty', async () => {
    const { store, memory, db } = setup();
    const server = createContextHubServer(store, memory, {}, new CodeIndex(db));
    const [a, b] = InMemoryTransport.createLinkedPair();
    await server.connect(a);
    const c = new Client({ name: 'test', version: '0' });
    await c.connect(b);
    const r = (await c.callTool({ name: 'find_files', arguments: { query: 'x' } })) as { content: { text: string }[] };
    expect(r.content[0]!.text).toBe('Code index not available yet; use grep/glob.');
  });
});

async function connect(ctx: RunContext) {
  const { store, memory, db } = setup();
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createContextHubServer(store, memory, ctx).connect(a);
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(b);
  return { client, db };
}

describe('write_publish_draft', () => {
  it('offers write_publish_draft only to a publish step and stores the draft', async () => {
    const plain = await connect({ taskId: 't1' });
    expect((await plain.client.listTools()).tools.map((t) => t.name)).not.toContain('write_publish_draft');
    const { client, db } = await connect({ taskId: 't1', publish: true });
    const args = { title: 'Add owner', body: 'Why', commitMessage: 'feat: add owner', branch: 'feature/APP-1-owner' };
    await client.callTool({ name: 'write_publish_draft', arguments: args });
    expect(db.prepare('SELECT title, branch FROM publish_drafts WHERE task_id = ?').get('t1')).toEqual({ title: 'Add owner', branch: 'feature/APP-1-owner' });
    const bad = await client.callTool({ name: 'write_publish_draft', arguments: { ...args, branch: 'a b' } });
    expect(bad.isError).toBe(true);
  });
});

describe('write_browser_report (Fase 27)', () => {
  const root = mkdtempSync(join(tmpdir(), 'hub-shots-'));
  const dir = join(root, 'run');
  const elsewhere = join(root, 'other');
  mkdirSync(join(dir, 'nested.png'), { recursive: true });
  mkdirSync(elsewhere);
  writeFileSync(join(dir, 'page-1.png'), 'x');
  writeFileSync(join(dir, 'nested.png', 'deep.png'), 'x');
  writeFileSync(join(dir, 'notes.txt'), 'x');
  writeFileSync(join(elsewhere, 'page-1.png'), 'x');
  writeFileSync(join(root, 'outside.png'), 'x');
  symlinkSync(join(root, 'outside.png'), join(dir, 'link.png'));
  symlinkSync(dir, join(root, 'alias'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  async function run() {
    const c = await connect({ runId: 'r1', browserDir: dir });
    c.db.prepare("INSERT INTO browser_reports (run_id, url, at) VALUES ('r1', 'http://a.test/', 'now')").run();
    return c;
  }
  const report = (client: Client, checks: unknown[]) => client.callTool({ name: 'write_browser_report', arguments: { summary: 'Done', checks } });
  const shot = (screenshot: string) => [{ criterion: 'c', result: 'pass', screenshot }];
  const saved = (db: Awaited<ReturnType<typeof run>>['db']) =>
    JSON.parse((db.prepare("SELECT checks FROM browser_reports WHERE run_id = 'r1'").get() as { checks: string | null }).checks ?? 'null');

  it('exists only in browser steps of a run', async () => {
    const names = async (ctx: RunContext) => (await (await connect(ctx)).client.listTools()).tools.map((t) => t.name);
    expect(await names({ runId: 'r1' })).not.toContain('write_browser_report');
    expect(await names({ browserDir: dir })).not.toContain('write_browser_report');
    expect(await names({ runId: 'r1', browserDir: dir })).toContain('write_browser_report');
  });

  it('saves the checks and keeps only the name of a screenshot of this run', async () => {
    const { client, db } = await run();
    for (const path of ['page-1.png', './page-1.png', join(dir, 'page-1.png'), join(root, 'alias', 'page-1.png')]) {
      const res = await report(client, shot(path));
      expect(res.isError, path).toBeFalsy();
      expect(saved(db)).toEqual([{ criterion: 'c', result: 'pass', screenshot: 'page-1.png' }]);
    }
  });

  it.each([
    ['a parent path', '../outside.png'],
    ['a parent path with a name that exists here', '../page-1.png'],
    ['another folder with a name that exists here', join(elsewhere, 'page-1.png')],
    ['a symlink pointing elsewhere', 'link.png'],
    ['a directory', 'nested.png'],
    ['a file in a subfolder', 'nested.png/deep.png'],
    ['a file that is not an image', 'notes.txt'],
    ['a missing file', 'missing.png'],
    ['a missing folder', '/no/such/folder/page-1.png'],
  ])('rejects %s and saves nothing', async (_, path) => {
    const { client, db } = await run();
    const res = await report(client, shot(path));
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toContain('is not in this run');
    expect(saved(db)).toEqual(null);
  });

  it('rejects an empty report', async () => {
    const { client } = await run();
    expect((await report(client, [])).isError).toBe(true);
  });

  it('fails when the run has no report row', async () => {
    const { client } = await connect({ runId: 'r2', browserDir: dir });
    const res = await report(client, [{ criterion: 'c', result: 'pass' }]);
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toContain('not saved');
  });
});
