import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

async function setup() {
  const repo = gitRepo();
  const argsOut = join(repo, '..', `${Math.random()}.args.json`);
  const env = { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'), FAKE_CLI_ARGS_OUT: argsOut };
  const orch = new Orchestrator({
    watchCity: false,
    repoPath: repo,
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    adapters: [
      fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' }], env),
      fakeAdapter('gemini', [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' }], env),
    ],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  return { repo, orch, events, argsOut };
}

describe('Orchestrator (Fase 1)', () => {
  it('detects modules, syncs instruction files and defaults to Gemini 4 Neon', async () => {
    const { orch, repo } = await setup();
    const snap = orch.snapshot();
    expect(snap.buildings.map((b) => b.module).sort()).toEqual(['pagos', 'reportes']);
    expect(snap.defaultModel.model).toBe('gemini-4-neon');
    expect(readFileSync(join(repo, 'CLAUDE.md'), 'utf8')).toContain('Usar pnpm');
    expect(readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8')).toContain('.hub/worktrees/');
  });

  it('runs a task in its worktree and records output, files, usage and quota', async () => {
    const { orch, events, repo, argsOut } = await setup();
    const task = orch.createTask('Exportar reportes a CSV', undefined, 'claude-sonnet-5-5');
    await orch.startRun(task.id);
    await orch.idle();

    const args = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    expect(args).toEqual(expect.arrayContaining(['--model', 'claude-sonnet-5-5', '--mcp-config']));
    const mcp = JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1]!, 'utf8'));
    expect(mcp.mcpServers['context-hub'].env).toEqual({ HUB_TASK_ID: task.id, HUB_MODEL: 'claude-sonnet-5-5' });
    expect(existsSync(join(repo, '.hub', 'worktrees', task.id))).toBe(true);

    const types = events.map((e) => e.t);
    expect(types).toEqual(expect.arrayContaining(['run.started', 'run.output', 'run.file_changed', 'run.usage', 'quota.updated', 'run.finished']));
    expect(events.filter((e) => e.t === 'run.file_changed')).toContainEqual(expect.objectContaining({ path: 'src/reportes/csv.spec.ts', module: 'reportes' }));
    expect(events.find((e) => e.t === 'quota.updated')).toMatchObject({ window: { provider: 'claude', model: '*', window: '5h', usedPct: 61, source: 'cli' } });

    const snap = orch.snapshot();
    const t = snap.tasks.find((x) => x.id === task.id)!;
    expect(t).toMatchObject({ status: 'review', module: 'reportes', tokens: 4500 + 3000 + 360 });
    expect(snap.runs[0]).toMatchObject({ status: 'done', costUsd: 0.0421, summary: 'Listo: exporté los reportes a CSV.' });
  });

  it('passes the baton from Claude to Gemini with a handoff, in the same worktree', async () => {
    const { orch, events, argsOut, repo } = await setup();
    const task = orch.createTask('Exportar reportes a CSV', undefined, 'claude-sonnet-5-5');
    await orch.startRun(task.id);
    await orch.idle();

    const second = (await orch.passBaton(task.id, 'gemini-4-neon'))!;
    await orch.idle();

    const args = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    const prompt = args[args.indexOf('-p') + 1]!;
    expect(prompt).toContain('You are continuing a task another agent started');
    expect(prompt).toContain('Handoff for task');
    expect(prompt).toContain('from claude-sonnet-5-5');
    expect(prompt).toContain('src/reportes/csv.spec.ts');
    expect(prompt).toContain('Proyecto de prueba. Usar pnpm.');

    expect(events.some((e) => e.t === 'handoff.written')).toBe(true);
    const snap = orch.snapshot();
    expect(snap.runs[0]).toMatchObject({ id: second.id, model: { provider: 'gemini' }, handoffFrom: expect.any(String), status: 'done' });
    // Both runs' tokens are visible and summed on the task (acceptance criterion).
    expect(snap.runs.filter((r) => r.taskId === task.id)).toHaveLength(2);
    expect(snap.tasks.find((x) => x.id === task.id)!.tokens).toBe(2 * (4500 + 3000 + 360));
    expect(orch.store.getHandoff(task.id)).toMatchObject({ toModel: 'gemini-4-neon', ok: true });
    expect(existsSync(join(repo, '.hub', 'worktrees', task.id))).toBe(true);
  });

  it('prefers the handoff the agent wrote through MCP over a synthesized one', async () => {
    const { orch, argsOut } = await setup();
    const task = orch.createTask('Refactor pagos', undefined, 'claude-sonnet-5-5');
    await orch.startRun(task.id);
    await orch.idle();
    await orch.store.writeHandoff({ taskId: task.id, goal: 'Refactor', done: ['separé servicios'], pending: ['migrar tests'], files: [], decisions: ['usar zod'] }, 'claude-sonnet-5-5');

    await orch.passBaton(task.id, 'gemini-4-neon', 'prioriza los tests');
    await orch.idle();
    const args = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    const prompt = args[args.indexOf('-p') + 1]!;
    expect(prompt).toContain('migrar tests');
    expect(prompt).toContain('User note: prioriza los tests');
  });

  it('cancelling a run puts the task back without marking it failed', async () => {
    const repo = gitRepo();
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: repo,
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/x.mjs',
      adapters: [fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Sonnet', provider: 'claude' }], { FAKE_CLI_HANG: '1' })],
    });
    await orch.init();
    const task = orch.createTask('Larga', undefined, 'claude-sonnet-5-5');
    const run = await orch.startRun(task.id);
    await new Promise((r) => setTimeout(r, 200));
    await orch.cancelRun(run.id);
    expect(orch.snapshot().runs[0]?.status).toBe('cancelled');
    await expect(orch.startRun(task.id)).resolves.toBeDefined();
    await orch.cancelRun(orch.snapshot().runs[0]!.id);
  });

  it('tells which commands are running, also to a window that opens later', async () => {
    let finish!: () => void;
    const held = new Promise<void>((r) => (finish = r));
    const base = fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Sonnet', provider: 'claude' }], {});
    const adapter: ProviderAdapter = {
      ...base,
      async *run() {
        yield { type: 'tool', name: 'Read', input: { file_path: 'a' }, id: '0' };
        yield { type: 'tool', name: 'Bash', input: { command: 'npm test' }, id: '1' };
        yield { type: 'tool', name: 'Bash', input: { command: 'make' }, id: '2' };
        await held;
        yield { type: 'tool_end', id: '1' };
        yield { type: 'done', ok: true, summary: 's' };
      },
    };
    const orch = new Orchestrator({ watchCity: false, repoPath: gitRepo(), db: openDb(':memory:'), dbPath: ':memory:', contextHubEntry: '/dev/null/x.mjs', adapters: [adapter] });
    await orch.init();
    const seen: string[][] = [];
    orch.subscribe((e: HubEvent) => void (e.t === 'run.commands' && seen.push(e.commands.map((c) => c.command))));
    const run = await orch.startRun(orch.createTask('T', undefined, 'claude-sonnet-5-5').id);
    await expect.poll(() => seen.at(-1)).toEqual(['npm test', 'make']);
    await orch.handle({ c: 'run.backlog', runId: run.id });
    expect(seen.at(-1)).toEqual(['npm test', 'make']);
    finish();
    // The run ends with `make` still open: nothing stays running.
    await expect.poll(() => seen.at(-1)).toEqual([]);
    expect(seen).toContainEqual(['make']);
    orch.close();
  });

  it('initializes cleanly when the repo folder is a linked git worktree (.git is a file)', async () => {
    const mainRepo = gitRepo();
    const wtPath = join(mkdtempSync(join(tmpdir(), 'hub-wt-')), 'linked');
    execFileSync('git', ['worktree', 'add', '-q', '-b', 'wt-branch', wtPath], { cwd: mainRepo });
    expect(statSync(join(wtPath, '.git')).isFile()).toBe(true);

    const orch = new Orchestrator({
      watchCity: false,
      repoPath: wtPath,
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/x.mjs',
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
      adapters: [],
    });
    await expect(orch.init()).resolves.toBeUndefined();
    expect(readFileSync(join(mainRepo, '.git', 'info', 'exclude'), 'utf8')).toContain('.hub/worktrees/');
    orch.close();
  });

  it('exposes task description on creation and allows editing title and description via task.update', async () => {
    const { orch } = await setup();
    const task = orch.createTask('APP-101', 'Track order creator on create', 'gemini-4-neon');
    expect(task.description).toBe('Track order creator on create');
    expect(orch.snapshot().tasks[0]?.description).toBe('Track order creator on create');

    await orch.handle({
      c: 'task.update',
      taskId: task.id,
      title: 'APP-101: Order creator',
      description: 'Synced with external ERP on create',
    });
    const updated = orch.snapshot().tasks[0]!;
    expect(updated.title).toBe('APP-101: Order creator');
    expect(updated.description).toBe('Synced with external ERP on create');

    await orch.handle({ c: 'task.update', taskId: task.id, description: null });
    expect(orch.snapshot().tasks[0]?.description).toBeUndefined();
    orch.close();
  });
});
