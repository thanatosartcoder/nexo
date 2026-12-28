import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter } from '@hub/shared';
import { ensureTaskWorktree } from './git';
import { Orchestrator } from './orchestrator';
import { detectTestCommand } from './tests-runner';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const CLAUDE = [
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const },
];
const GEMINI = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' as const },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const },
];

const FILE = 'src/reportes/csv.ts';
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE };
const HANG = { FAKE_CLI_FIXTURE: fixture('claude-partial.jsonl'), FAKE_CLI_HANG: '1' };

async function setup(opts: { claude?: ProviderAdapter; gemini?: ProviderAdapter } = {}) {
  const repoPath = gitRepo();
  const orch = new Orchestrator({
    watchCity: false,
    repoPath,
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
    adapters: [opts.claude ?? fakeAdapter('claude', CLAUDE, QUICK), opts.gemini ?? fakeAdapter('gemini', GEMINI, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  return { orch, events, repoPath };
}

describe('Orchestrator (Fase 7) · worktree cleanup (7.1)', () => {
  it('removes selected orphan worktrees and refuses to remove a running task worktree', async () => {
    const { orch, events, repoPath } = await setup({ gemini: fakeAdapter('gemini', GEMINI, HANG) });
    // Create an orphan worktree and a running task worktree.
    await ensureTaskWorktree(repoPath, 'huerfano-1');
    const running = orch.createTask('Tarea en curso');
    const run = await orch.startRun(running.id, { model: 'gemini-4-neon' });

    expect(existsSync(join(repoPath, '.hub', 'worktrees', 'huerfano-1'))).toBe(true);
    expect(existsSync(join(repoPath, '.hub', 'worktrees', running.id))).toBe(true);

    // Reject removing the running task's worktree.
    await orch.handle({ c: 'worktrees.remove', keys: [running.id] });
    expect(events.at(-1)).toMatchObject({ t: 'error', msg: { message: expect.stringMatching(/running task/), code: 'worktrees.taskRunning' } });
    expect(existsSync(join(repoPath, '.hub', 'worktrees', running.id))).toBe(true);

    // Removing the orphan succeeds and updates the worktrees list.
    await orch.handle({ c: 'worktrees.remove', keys: ['huerfano-1'] });
    expect(existsSync(join(repoPath, '.hub', 'worktrees', 'huerfano-1'))).toBe(false);
    const listed = events.findLast((e) => e.t === 'worktrees.listed') as Extract<HubEvent, { t: 'worktrees.listed' }>;
    expect(listed.worktrees.map((w) => w.key)).toEqual([running.id]);

    await orch.cancelRun(run.id);
    await orch.idle();
    orch.close();
  });
});

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe('Orchestrator (Fase 7) · project tests semaphore (7.3)', () => {
  it('detects suggested test commands from package.json and composer.json', () => {
    const jsRepo = gitRepo();
    writeFileSync(join(jsRepo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' } }));
    writeFileSync(join(jsRepo, 'pnpm-lock.yaml'), 'lockfileVersion: 9\n');
    expect(detectTestCommand(jsRepo)).toBe('pnpm test');

    const phpRepo = gitRepo();
    writeFileSync(join(phpRepo, 'composer.json'), JSON.stringify({ name: 'acme/app' }));
    writeFileSync(join(phpRepo, 'artisan'), '#!/usr/bin/env php\n');
    expect(detectTestCommand(phpRepo)).toBe('php artisan test');
  });

  it('runs user-configured testCommand on Tester step, triggers onFail when red, and updates weekly report', async () => {
    const { orch, events } = await setup();
    // Test script fails on the first run (1 line in FILE), passes once Implementer runs a second time (2+ lines in FILE).
    orch.routing.updateSettings({
      testCommand: `node -e "const n=require('fs').readFileSync('${FILE}','utf8').trim().split('\\n').length; if(n<3){console.error('FALLO_ESPERADO');process.exit(1);} console.log('TESTS_OK');"`,
    });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Probar con semáforo
steps:
  - role: implementer
    model: gemini-4-neon
  - role: tester
    model: claude-haiku-5-5
    onFail:
      goto: implementer
      max: 2
`,
    });
    const t = orch.createTask('Verificar semáforo de tests');
    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'probar-con-semaforo', supervised: false });
    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === t.id)?.status === 'done');
    await orch.idle();

    const wfView = orch.snapshot().workflows!.find((w) => w.taskId === t.id)!;
    // First tester run failed tests -> looped back to implementer -> second tester run passed tests!
    expect(wfView.steps[1]!.attempt).toBe(2);
    expect(wfView.steps[1]!.tests).toMatchObject({ ok: true, tail: expect.stringMatching(/TESTS_OK/) });

    // Weekly report counts the failed tester run in okPct (1 green, 1 red = 50%).
    await orch.handle({ c: 'report.get' });
    const rep = (events.findLast((e) => e.t === 'report.ready') as Extract<HubEvent, { t: 'report.ready' }>).report;
    const testerStat = rep.roles.find((r) => r.role === 'tester');
    expect(testerStat).toMatchObject({ runs: 2, okPct: 50 });

    // The red run's notice carries the duration as a number (one decimal), so the UI formats it per locale.
    const red = events.find((e) => e.t === 'notice' && e.msg.code === 'tests.failed') as Extract<HubEvent, { t: 'notice' }>;
    const seconds = red.msg.params?.seconds;
    expect(typeof seconds).toBe('number');
    expect(Number((seconds as number).toFixed(1))).toBe(seconds);
    orch.close();
  });
});

describe('Orchestrator (Fase 7) · local PR review draft (7.5)', () => {
  it('enables HUB_PR_REVIEW on PR reviewer steps and surfaces saved draft with PR link on the task', async () => {
    let seenMcp: string | undefined;
    const baseClaude = fakeAdapter('claude', CLAUDE, QUICK);
    let currentOrch: Orchestrator | undefined;
    const claude: ProviderAdapter = {
      ...baseClaude,
      run(req) {
        seenMcp = req.mcpConfigPath;
        currentOrch?.store.writeReviewDraft(
          (req.mcpConfigPath && JSON.parse(readFileSync(req.mcpConfigPath, 'utf8')).mcpServers['context-hub'].env.HUB_TASK_ID) || '',
          'Luce bien; solo revisa la validación de nulos.',
          [{ path: 'src/pagos.ts', line: 42, body: 'Valida monto > 0 antes de cobrar.' }],
          req.model,
        );
        return baseClaude.run(req);
      },
    };
    const db = openDb(':memory:');
    const repoPath = gitRepo();
    const orch = new Orchestrator({
      watchCity: false,
      repoPath,
      db,
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
      adapters: [claude],
    });
    currentOrch = orch;
    await orch.init();
    orch.routing.updateSettings({ llmClassifier: false });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Revisar PR local
steps:
  - role: reviewer
    model: claude-sonnet-5-5
`,
    });
    const t = orch.createTask('PR #77: Cobros');
    db.prepare('INSERT INTO pull_requests (number, title, url, head_oid, task_id, flow, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(77, 'Cobros', 'https://github.com/acme/app/pull/77', 'abc123', t.id, 'revisar-pr-local', new Date().toISOString());

    await orch.handle({ c: 'flow.apply', taskId: t.id, slug: 'revisar-pr-local' });
    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === t.id)?.status === 'done');
    await orch.idle();

    expect(seenMcp).toBeTruthy();
    const mcp = JSON.parse(readFileSync(seenMcp!, 'utf8'));
    expect(mcp.mcpServers['context-hub'].env.HUB_PR_REVIEW).toBe('1');
    const task = orch.snapshot().tasks.find((x) => x.id === t.id)!;
    expect(task.reviewDraft).toMatchObject({
      summary: 'Luce bien; solo revisa la validación de nulos.',
      prNumber: 77,
      prUrl: 'https://github.com/acme/app/pull/77',
      comments: [{ path: 'src/pagos.ts', line: 42, body: 'Valida monto > 0 antes de cobrar.' }],
    });
    orch.close();
  });
});

describe('Orchestrator (Fase 7) · conflict resolution agent (7.4)', () => {
  it('reverse-merges target on conflict, lets the agent resolve markers, and completes the merge', async () => {
    const baseGemini = fakeAdapter('gemini', GEMINI, QUICK);
    let sawMarkers = false;
    const gemini: ProviderAdapter = {
      ...baseGemini,
      run(req) {
        const targetFile = join(req.cwd, FILE);
        if (existsSync(targetFile) && readFileSync(targetFile, 'utf8').includes('<<<<<<<')) {
          sawMarkers = true;
          // Simulate the agent resolving the conflict cleanly.
          writeFileSync(targetFile, 'export const csv = "combinado: main + tarea";\n');
        }
        return baseGemini.run(req);
      },
    };
    const { orch, events, repoPath } = await setup({ gemini });
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repoPath, stdio: 'ignore' });

    // Create task and modify FILE in its worktree.
    const t = orch.createTask('Cambiar cabecera CSV');
    const wt = await ensureTaskWorktree(repoPath, t.id);
    writeFileSync(join(wt, FILE), 'export const csv = "desde tarea";\n');
    execFileSync('git', ['add', FILE], { cwd: wt });
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'cambio tarea'], { cwd: wt });

    // Create a conflicting commit on main.
    writeFileSync(join(repoPath, FILE), 'export const csv = "desde main";\n');
    g('add', FILE);
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'cambio main');

    // First merge attempt hits a conflict and reports conflicts in task.diff.
    await orch.handle({ c: 'task.merge', taskId: t.id });
    const diffEvt = events.findLast((e) => e.t === 'task.diff') as Extract<HubEvent, { t: 'task.diff' }>;
    expect(diffEvt.diff.conflicts).toEqual([FILE]);
    const mergeErr = events.findLast((e) => e.t === 'error') as Extract<HubEvent, { t: 'error' }>;
    expect(mergeErr.msg).toMatchObject({ code: 'git.mergeConflicts', params: { files: FILE } });
    expect(mergeErr.msg.message).not.toMatch(/conflictos/);
    expect(orch.snapshot().tasks.find((x) => x.id === t.id)!.status).not.toBe('done');

    // Now resolve with the agent: it sees real conflict markers, resolves them, and auto-merges into main!
    await orch.handle({ c: 'task.resolveConflicts', taskId: t.id, model: 'gemini-4-neon' });
    await until(() => orch.snapshot().tasks.find((x) => x.id === t.id)?.status === 'done');
    await orch.idle();

    expect(sawMarkers).toBe(true);
    expect(readFileSync(join(repoPath, FILE), 'utf8')).toContain('combinado: main + tarea');
    expect(existsSync(wt)).toBe(false);
    orch.close();
  });
});
