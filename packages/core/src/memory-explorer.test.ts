import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent } from '@hub/shared';
import { splitMarkdownSections } from './memory-explorer';
import { Orchestrator } from './orchestrator';
import { gitRepo } from './test-helpers';

async function setup() {
  const repoPath = gitRepo();
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  return { orch, events, repoPath };
}

const lastListed = (events: HubEvent[]) =>
  events.findLast((e) => e.t === 'memory.listed') as Extract<HubEvent, { t: 'memory.listed' }>;

describe('Context Hub explorer, doc import and module memory (Fase 8)', () => {
  it('8.1: editing a decision updates search results, deleting removes it from the index, and CONTEXT.md persists', async () => {
    const { orch, events, repoPath } = await setup();
    const dec = await orch.store.saveDecision({
      title: 'Usar Redis para sesiones',
      rationale: 'Evita consultar PostgreSQL en cada petición.',
      files: ['src/reportes/csv.ts'],
    });

    await orch.handle({ c: 'memory.search', query: 'Redis sesiones' });
    expect(lastListed(events).entries.map((e) => e.ref)).toContain(dec.id);

    // Edit decision: old keyword disappears, new keyword matches!
    await orch.handle({
      c: 'memory.update',
      source: 'decision',
      ref: dec.id,
      title: 'Usar Valkey para cachés',
      body: 'Compatible con Redis pero con licencia permisiva.',
    });
    await orch.handle({ c: 'memory.search', query: 'Valkey permisiva' });
    expect(lastListed(events).entries.map((e) => e.ref)).toContain(dec.id);

    // Delete decision: removed from both table and search index.
    await orch.handle({ c: 'memory.delete', source: 'decision', ref: dec.id });
    await orch.handle({ c: 'memory.search', query: 'Valkey permisiva' });
    expect(lastListed(events).entries.map((e) => e.ref)).not.toContain(dec.id);

    // CONTEXT.md edit persists on disk.
    await orch.handle({ c: 'memory.update', source: 'context', ref: 'CONTEXT.md', body: '# Proyecto\n\nRegla estricta de pruebas.\n' });
    expect(readFileSync(join(repoPath, 'CONTEXT.md'), 'utf8')).toContain('Regla estricta de pruebas.');
    orch.close();
  });

  it('8.2: splits a README with 3 sections into 3 searchable chunks and replaces them on re-import', async () => {
    const { orch, events, repoPath } = await setup();
    const readme = [
      '# Mi App',
      '',
      '## Instalación',
      'Ejecuta pnpm install y configura el archivo .env.',
      '',
      '## Arquitectura',
      'El núcleo usa SQLite con sqlite-vec para memoria híbrida.',
      '',
      '## Despliegue',
      'Publica el binario con cargo tauri build.',
    ].join('\n');
    expect(splitMarkdownSections('README.md', readme)).toHaveLength(3);

    writeFileSync(join(repoPath, 'README.md'), readme);
    mkdirSync(join(repoPath, 'docs'), { recursive: true });
    writeFileSync(join(repoPath, 'docs', 'guia.md'), '## Guía\nTexto de guía.\n');
    execFileSync('git', ['add', 'README.md', 'docs/guia.md'], { cwd: repoPath });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'add docs'], { cwd: repoPath });

    await orch.handle({ c: 'memory.listDocs' });
    const docsEvt = events.findLast((e) => e.t === 'memory.docs') as Extract<HubEvent, { t: 'memory.docs' }>;
    expect(docsEvt.candidates.map((c) => c.path)).toEqual(expect.arrayContaining(['AGENTS.md', 'CLAUDE.md', 'README.md', 'docs/guia.md']));
    expect(docsEvt.candidates.find((c) => c.path === 'README.md')).toMatchObject({ path: 'README.md', sections: 3, imported: false });

    await orch.handle({ c: 'memory.importDocs', paths: ['README.md'] });
    await orch.handle({ c: 'memory.list', source: 'doc' });
    expect(lastListed(events).entries).toHaveLength(3);

    await orch.handle({ c: 'memory.search', query: 'sqlite-vec memoria híbrida', source: 'doc' });
    expect(lastListed(events).entries[0]).toMatchObject({
      source: 'doc',
      ref: 'README.md#arquitectura',
    });

    // Re-importing replaces old chunks instead of duplicating.
    writeFileSync(join(repoPath, 'README.md'), '## Nueva sección\nContenido único.\n');
    await orch.handle({ c: 'memory.importDocs', paths: ['README.md'] });
    await orch.handle({ c: 'memory.list', source: 'doc' });
    expect(lastListed(events).entries).toHaveLength(1);
    expect(lastListed(events).entries[0]!.ref).toBe('README.md#nueva-seccion');
    orch.close();
  });

  it('8.3: filters module memory by task.module and by files mentioned on taskless decisions', async () => {
    const { orch, events } = await setup();
    await orch.store.saveDecision({
      title: 'Formato UTF-8 para CSV',
      rationale: 'Siempre exportar con BOM para Excel.',
      files: ['src/reportes/csv.ts'],
    });
    await orch.store.saveDecision({
      title: 'Decisión sin módulo',
      rationale: 'Aplica solo a scripts sueltos.',
      files: ['README.md'],
    });

    await orch.handle({ c: 'memory.list', module: 'reportes' });
    const entries = lastListed(events).entries;
    expect(entries.map((e) => e.title)).toEqual(['Formato UTF-8 para CSV']);
    expect(entries[0]!.module).toBe('reportes');
    orch.close();
  });
});

describe('handoff entries in the memory explorer', () => {
  it('sends structured sections and an untitled id, with an English flat body as fallback', async () => {
    const { orch, events } = await setup();
    await orch.store.writeHandoff({
      taskId: 'tsk_orphan',
      goal: 'Ship the CSV export',
      done: ['Parser', 'Tests'],
      pending: ['Docs'],
      files: [],
      decisions: ['Use UTF-8'],
      risks: 'Large files',
    });
    const db = (orch as unknown as { cfg: { db: { prepare(sql: string): { run(...a: unknown[]): unknown } } } }).cfg.db;
    db.prepare("INSERT INTO handoffs (id, task_id, from_model, to_model, payload, ok, at) VALUES ('hof_bare', 'tsk_bare', NULL, NULL, '{}', NULL, '2020-01-01T00:00:00.000Z')").run();

    await orch.handle({ c: 'memory.list', source: 'handoff' });
    const entries = lastListed(events).entries;
    const full = entries.find((e) => e.taskId === 'tsk_orphan')!;
    expect(full.title).toBe('Ship the CSV export');
    expect(full.untitledId).toBeUndefined();
    expect(full.sections).toEqual([
      { kind: 'goal', text: 'Ship the CSV export' },
      { kind: 'done', text: '- Parser\n- Tests' },
      { kind: 'pending', text: '- Docs' },
      { kind: 'decisions', text: '- Use UTF-8' },
      { kind: 'risks', text: 'Large files' },
    ]);
    expect(full.body).toBe('Goal: Ship the CSV export\n\nDone:\n- Parser\n- Tests\n\nPending:\n- Docs\n\nDecisions:\n- Use UTF-8\n\nRisks: Large files');

    const bare = entries.find((e) => e.taskId === 'tsk_bare')!;
    expect(bare.title).toBe('Handoff tsk_bare');
    expect(bare.untitledId).toBe('tsk_bare');
    expect(bare.sections).toBeUndefined();
    orch.close();
  });
});
