import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ModelInfo } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { globMatch, type GhCiRun } from './triggers';
import { fakeAdapter, fakeProgram, fixture, gitRepo } from './test-helpers';

const GEMINI: ModelInfo[] = [{ id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' }];
const FILE = 'src/reportes/csv.ts';

const until = async (cond: () => boolean, ms = 10_000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 20));
  }
};

const ciRun = (id: number, sha: string, extra: Partial<GhCiRun> = {}): GhCiRun => ({
  databaseId: id,
  name: 'Tests',
  headBranch: 'main',
  headSha: sha,
  url: `https://github.com/acme/app/actions/runs/${id}`,
  createdAt: '2026-12-15T10:00:00Z',
  ...extra,
});

describe('triggers (Fase 6.6) · globMatch, commit and ci_failed', () => {
  it('globMatch supports *, ** and ?', () => {
    expect(globMatch('src/pagos/cobro.ts', 'src/**')).toBe(true);
    expect(globMatch('src/pagos/cobro.ts', 'src/**/*.ts')).toBe(true);
    expect(globMatch('src/pagos/cobro.ts', 'src/*.ts')).toBe(false);
    expect(globMatch('README.md', 'src/**')).toBe(false);
    expect(globMatch('src/a.ts', 'src/?.ts')).toBe(true);
  });

  it('commit trigger records baseline, ignores non-matching paths and Hub IA merges, and fires on matching commits', async () => {
    const repoPath = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repoPath, encoding: 'utf8' }).trim();
    const commitFile = (rel: string, content: string, msg: string) => {
      mkdirSync(join(repoPath, rel, '..'), { recursive: true });
      writeFileSync(join(repoPath, rel), content);
      g('add', rel);
      g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', msg);
      return g('rev-parse', '--short=7', 'HEAD');
    };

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
      adapters: [fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE })],
    });
    await orch.init();
    orch.routing.updateSettings({ llmClassifier: false });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Vigilar pagos
trigger:
  type: commit
  branch: main
  paths:
    - src/pagos/**
steps:
  - role: reviewer
    model: gemini-4-hydrogen
`,
    });

    // Baseline: current HEAD does not fire.
    await orch.triggers.pollCommits();
    expect(orch.snapshot().tasks).toHaveLength(0);

    // Non-matching path + Hub IA merge commit: both ignored.
    commitFile('README.md', '# Hola\n', 'Actualizar README');
    commitFile('src/pagos/interno.ts', 'export const x = 1;\n', 'Hub IA: Fusión automática');
    await orch.triggers.pollCommits();
    expect(orch.snapshot().tasks).toHaveLength(0);

    // Matching user commit: fires!
    const short = commitFile('src/pagos/cobro.ts', 'export const cobrar = () => 1;\n', 'Añadir cobro con tarjeta');
    await orch.triggers.pollCommits();
    expect(orch.snapshot().tasks.map((t) => t.title)).toEqual([`Commit ${short}: Añadir cobro con tarjeta`]);
    const taskId = orch.snapshot().tasks[0]!.id;
    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === taskId)?.status === 'done');
    await orch.idle();

    // Polling again does not duplicate.
    await orch.triggers.pollCommits();
    expect(orch.snapshot().tasks).toHaveLength(1);
    orch.close();
  });

  it('ci_failed trigger baselines existing runs, includes last 80 log lines and starts worktree from headSha', async () => {
    const repoPath = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repoPath, encoding: 'utf8' }).trim();
    mkdirSync(join(repoPath, 'src', 'ci'), { recursive: true });
    writeFileSync(join(repoPath, 'src', 'ci', 'broken.ts'), 'export const broken = true;\n');
    g('add', '.');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'Commit con fallo');
    const failedSha = g('rev-parse', 'HEAD');
    // Move main forward so we can verify the worktree starts at failedSha specifically.
    writeFileSync(join(repoPath, 'src', 'ci', 'later.ts'), 'export const later = true;\n');
    g('add', '.');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'Commit posterior');

    const dir = mkdtempSync(join(tmpdir(), 'fake-gh-ci-'));
    const runsFile = join(dir, 'runs.json');
    const logFile = join(dir, 'failed.log');
    const lines = Array.from({ length: 120 }, (_, i) => `log-line-${i + 1}`);
    writeFileSync(logFile, lines.join('\n') + '\n');
    const gh = fakeProgram(
      dir,
      'gh',
      `const file = { 'run list': ${JSON.stringify(runsFile)}, 'run view': ${JSON.stringify(logFile)} }[args[0] + ' ' + args[1]];
if (!file) process.exit(2);
process.stdout.write(readFileSync(file));`,
    );
    writeFileSync(runsFile, JSON.stringify([ciRun(100, failedSha)]));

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
      ghBin: gh,
      adapters: [fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE })],
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();
    orch.routing.updateSettings({ llmClassifier: false });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Arreglar CI
trigger:
  type: ci_failed
  workflow: Tests
  branch: main
steps:
  - role: investigator
    model: gemini-4-hydrogen
`,
    });

    // Baseline: run 100 was already failed.
    await orch.triggers.pollCi();
    expect(orch.snapshot().tasks).toHaveLength(0);

    // New failures: 101 matches, 102 wrong workflow, 103 wrong branch.
    writeFileSync(
      runsFile,
      JSON.stringify([
        ciRun(100, failedSha),
        ciRun(101, failedSha),
        ciRun(102, failedSha, { name: 'Lint' }),
        ciRun(103, failedSha, { headBranch: 'dev' }),
      ]),
    );
    await orch.triggers.pollCi();
    const tasks = orch.snapshot().tasks;
    expect(tasks.map((t) => t.title)).toEqual(['CI falló: Tests en main']);
    const task = tasks[0]!;
    const description = String((orch as unknown as { repo: { taskRow(id: string): { description?: string } } }).repo.taskRow(task.id).description);
    expect(description).toMatch(/actions\/runs\/101/);
    expect(description).toContain('log-line-120');
    expect(description).toContain('log-line-41');
    expect(description).not.toContain('log-line-40\n');
    // Worktree started from failedSha (has broken.ts, not later.ts).
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', task.id, 'src', 'ci', 'broken.ts'), 'utf8')).toMatch(/broken/);
    expect(() => readFileSync(join(repoPath, '.hub', 'worktrees', task.id, 'src', 'ci', 'later.ts'), 'utf8')).toThrow();

    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === task.id)?.status === 'done');
    await orch.idle();

    await orch.triggers.pollCi();
    expect(orch.snapshot().tasks).toHaveLength(1);
    orch.close();
  });
});
