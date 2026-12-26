import { coded } from './test-coded-events';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const GEMINI = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };

function capturing(provider: 'claude' | 'gemini', captured: RunInput[]): ProviderAdapter {
  const inner = fakeAdapter(provider, provider === 'claude' ? CLAUDE : GEMINI, QUICK);
  return { ...inner, run: (input) => (captured.push(input), inner.run(input)) };
}

async function setup() {
  const repoPath = gitRepo();
  writeFileSync(join(repoPath, 'src', 'pagos', 'calc.ts'), '/** Totals for payments. */\nexport const total = 1;\n');
  writeFileSync(join(repoPath, 'src', 'pagos', 'index.ts'), "import { total } from './calc';\nexport function pay() { return total; }\n");
  const captured: RunInput[] = [];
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
    adapters: [capturing('claude', captured), capturing('gemini', captured)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  await orch.idle();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, captured, db };
}

describe('Code graph: injection and metrics', () => {
  it('injects key files before the rules block for a task with a building and records run_metrics', async () => {
    const { orch, events, captured, db } = await setup();
    expect(orch.snapshot().codeIndex).toMatchObject({ state: 'idle', control: false });
    expect(orch.snapshot().codeIndex!.files).toBeGreaterThanOrEqual(3);
    await orch.handle({ c: 'rule.save', rule: { slug: 'r', title: 'r', body: 'Regla.', scope: 'global', scopeId: '', autoApply: true, roles: [], tags: [] } });
    await orch.handle({ c: 'task.create', title: 'Arreglar totales', description: 'Ver src/pagos/calc.ts' });
    const task = orch.snapshot().tasks[0]!;
    expect(task.module).toBe('pagos');
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(events.filter((e) => e.t === 'error')).toEqual([]);
    const sys = captured[0]!.systemAppend!;
    expect(sys).toContain('## Key files of building "pagos"');
    expect(sys).toContain('src/pagos/calc.ts');
    expect(sys.indexOf('## Key files')).toBeLessThan(sys.indexOf('## Active rules'));
    expect(db.prepare('SELECT graph_injected, module FROM run_metrics').get()).toEqual({ graph_injected: 1, module: 'pagos' });
  });

  it('control mode skips the block and stats come back as an event', async () => {
    const { orch, events, captured } = await setup();
    await orch.handle({ c: 'codeGraph.setControl', enabled: true });
    await orch.handle({ c: 'task.create', title: 'Otra', description: 'src/pagos/index.ts' });
    await orch.handle({ c: 'run.start', taskId: orch.snapshot().tasks[0]!.id });
    await orch.idle();
    expect(captured[0]!.systemAppend).not.toContain('## Key files');
    await orch.handle({ c: 'codeGraph.stats' });
    expect(events.findLast((e) => e.t === 'codeGraph.stats')).toMatchObject({ stats: { withoutGraph: { runs: 1 } } });
  });

  it('records a NULL module when the task building has no indexed files', async () => {
    const { orch, db } = await setup();
    await orch.handle({ c: 'task.create', title: 'Fantasma', description: 'nada' });
    const task = orch.snapshot().tasks[0]!;
    db.prepare("UPDATE tasks SET module = 'fantasma' WHERE id = ?").run(task.id);
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(db.prepare('SELECT module FROM run_metrics').get()).toEqual({ module: null });
  });

  it('ignores an explicit module that is not a known building', async () => {
    const { orch } = await setup();
    const task = orch.createTask('Sin rutas', 'nada', undefined, { module: 'inventado' });
    expect(task.module).not.toBe('inventado');
    expect(orch.createTask('Otra', 'src/pagos/calc.ts', undefined, { module: 'inventado' }).module).toBe('pagos');
    expect(orch.createTask('Con módulo', 'x', undefined, { module: 'pagos' }).module).toBe('pagos');
  });

  it('records a NULL module and no injection for a task without a building; stats ignore it', async () => {
    const { orch, events, captured, db } = await setup();
    await orch.handle({ c: 'task.create', title: 'Pensar', description: 'Sin rutas' });
    const task = orch.snapshot().tasks[0]!;
    expect(task.module).toBe('—');
    await orch.handle({ c: 'run.start', taskId: task.id });
    await orch.idle();
    expect(captured[0]!.systemAppend).not.toContain('## Key files');
    expect(db.prepare('SELECT graph_injected, module FROM run_metrics').get()).toEqual({ graph_injected: 0, module: null });
    await orch.handle({ c: 'codeGraph.stats' });
    expect(events.findLast((e) => e.t === 'codeGraph.stats')).toMatchObject({ stats: { withGraph: { runs: 0 }, withoutGraph: { runs: 0 } } });
  });
});
