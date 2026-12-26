import { coded } from './test-coded-events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { BuildingPlan, HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

async function setup() {
  const repoPath = gitRepo();
  mkdirSync(join(repoPath, 'src', 'pagos', 'cobros'), { recursive: true });
  writeFileSync(join(repoPath, 'src', 'pagos', 'calc.ts'), '/** Totals for payments. */\nexport const total = 1;\n');
  writeFileSync(join(repoPath, 'src', 'pagos', 'index.ts'), "import { total } from './calc';\nexport function pay() { return total; }\n");
  writeFileSync(join(repoPath, 'src', 'pagos', 'cobros', 'tarifa.ts'), "import { total } from '../calc';\nexport const tarifa = total;\n");
  writeFileSync(join(repoPath, 'src', 'reportes', 'index.ts'), "import { total } from '../pagos/calc';\nexport const r = total;\n");
  const db = openDb(':memory:');
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db,
    globalDb: openGlobalDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [fakeAdapter('claude', CLAUDE, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  await orch.idle();
  orch.routing.updateSettings({ llmClassifier: false });
  const lastPlan = (): BuildingPlan => (events.filter((e) => e.t === 'codeGraph.plan').at(-1) as { plan: BuildingPlan }).plan;
  return { orch, events, db, lastPlan };
}

describe('Building plan', () => {
  it('plans a building with wings, corridors and a door toward the importing building', async () => {
    const { orch, lastPlan } = await setup();
    await orch.handle({ c: 'codeGraph.plan', module: 'pagos' });
    const p = lastPlan();
    expect(p.module).toBe('pagos');
    expect(p.rooms.map((r) => r.path).sort()).toEqual(['src/pagos/calc.ts', 'src/pagos/cobros/tarifa.ts', 'src/pagos/index.ts']);
    expect(p.rooms.find((r) => r.path === 'src/pagos/cobros/tarifa.ts')!.wing).toBe('cobros');
    expect(p.totalFiles).toBe(p.rooms.length);
    expect(p.rooms.find((r) => r.path === 'src/pagos/calc.ts')!.doc).toBe('Totals for payments.');
    expect(p.corridors).toContainEqual(expect.objectContaining({ from: 'src/pagos/index.ts', to: 'src/pagos/calc.ts' }));
    const door = p.doors.find((d) => d.module === 'reportes')!;
    expect(door).toMatchObject({ in: 1, out: 0, links: [{ path: 'src/pagos/calc.ts', out: 0, in: 1 }] });
    const b = orch.snapshot().buildings;
    const me = b.find((x) => x.module === 'pagos')!.position;
    const other = b.find((x) => x.module === 'reportes')!.position;
    expect(me).not.toEqual(other);
    expect(Math.sign(door.dx)).toBe(Math.sign(other.x - me.x));
    expect(Math.sign(door.dy)).toBe(Math.sign(other.y - me.y));
    expect(Math.hypot(door.dx, door.dy)).toBeCloseTo(1, 5);
    expect(p.task).toBeUndefined();
  });

  it('records the injected paths of a run and shows them, with the edited files, for the task', async () => {
    const { orch, db, lastPlan } = await setup();
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    const row = db.prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ?').get(task.id) as { graph_paths: string | null };
    const delivered = JSON.parse(row.graph_paths!) as string[];
    expect(delivered).toContain('src/pagos/calc.ts');
    db.prepare("INSERT OR IGNORE INTO task_files (task_id, path, run_id, at) VALUES (?, 'src/pagos/cobros/tarifa.ts', NULL, 'now'), (?, 'src/reportes/index.ts', NULL, 'now')").run(task.id, task.id);
    await orch.handle({ c: 'codeGraph.plan', module: 'pagos', taskId: task.id });
    const p = lastPlan();
    expect(p.task).toMatchObject({ id: task.id, title: 'Arreglar totales', delivered });
    expect(p.task!.edited).toEqual(expect.arrayContaining(['src/pagos/cobros/tarifa.ts', 'src/reportes/index.ts']));
    expect(p.doors.find((d) => d.module === 'reportes')!.edits).toBe(1);
  });

  it('stores NULL graph_paths in control mode', async () => {
    const { orch, db } = await setup();
    await orch.handle({ c: 'codeGraph.setControl', enabled: true });
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(db.prepare('SELECT graph_paths FROM run_metrics WHERE task_id = ?').get(task.id)).toEqual({ graph_paths: null });
  });

  it('returns an empty plan for a building without indexed code', async () => {
    const { orch, lastPlan } = await setup();
    await orch.handle({ c: 'codeGraph.plan', module: 'nada' });
    expect(lastPlan()).toMatchObject({ module: 'nada', totalFiles: 0, rooms: [], doors: [] });
  });
});
