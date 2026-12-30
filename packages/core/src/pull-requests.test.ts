import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ModelInfo } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { flowForPr, type GhPullRequest } from './pull-requests';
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

const pr = (n: number, extra: Partial<GhPullRequest> = {}): GhPullRequest => ({
  number: n,
  title: `Cambio ${n}`,
  url: `https://github.com/acme/app/pull/${n}`,
  headRefName: `feature/${n}`,
  headRefOid: `oid${n}`,
  baseRefName: 'main',
  isDraft: false,
  author: { login: 'ana' },
  ...extra,
});

describe('pull_request trigger (ADR-0015)', () => {
  it('flowForPr honours base and drafts', () => {
    const flows = [
      { slug: 'b', flow: { name: 'B', trigger: { type: 'pull_request', base: 'develop' } } },
      { slug: 'a', flow: { name: 'A', trigger: { type: 'pull_request', base: 'main' } } },
      { slug: 'm', flow: { name: 'M', trigger: { type: 'manual' } } },
    ] as never;
    expect(flowForPr(flows, { baseRefName: 'main', isDraft: false })?.slug).toBe('a');
    expect(flowForPr(flows, { baseRefName: 'release', isDraft: false })).toBeUndefined();
    expect(flowForPr(flows, { baseRefName: 'main', isDraft: true })).toBeUndefined();
  });

  it('records the PRs already open, then runs the flow on each new one in a worktree with its code', async () => {
    const repoPath = gitRepo();
    const g = (...a: string[]) => execFileSync('git', a, { cwd: repoPath, stdio: 'ignore' });
    // The PR's branch, as if already fetched (no origin in the test).
    g('checkout', '-q', '-b', 'feature/2');
    writeFileSync(join(repoPath, 'src', 'reportes', 'pr.ts'), 'export const fromPr = true;\n');
    g('add', '.');
    g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'pr change');
    g('checkout', '-q', 'main');

    const dir = mkdtempSync(join(tmpdir(), 'fake-gh-'));
    const list = join(dir, 'prs.json');
    const gh = fakeProgram(dir, 'gh', `if (args[0] + ' ' + args[1] !== 'pr list') process.exit(2);\nprocess.stdout.write(readFileSync(${JSON.stringify(list)}));`);
    writeFileSync(list, JSON.stringify([pr(1)]));

    const orch = new Orchestrator({
      watchCity: false,
      repoPath,
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      prPollMs: 0,
      ghBin: gh,
      adapters: [fakeAdapter('gemini', GEMINI, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: FILE })],
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();
    orch.routing.updateSettings({ llmClassifier: false });
    await orch.handle({
      c: 'flow.save',
      yaml: `name: Revisar PR
trigger:
  type: pull_request
  base: main
steps:
  - role: reviewer
    model: gemini-4-hydrogen
`,
    });

    await orch.pullRequests.poll();
    expect(orch.snapshot().tasks).toHaveLength(0); // #1 was already open

    writeFileSync(list, JSON.stringify([pr(1), pr(2), pr(3, { isDraft: true }), pr(4, { baseRefName: 'release' })]));
    await orch.pullRequests.poll();
    const tasks = orch.snapshot().tasks;
    expect(tasks.map((t) => t.title)).toEqual(['PR #2: Cambio 2']);
    const task = tasks[0]!;
    const description = String((orch as unknown as { repo: { taskRow(id: string): { description?: string } } }).repo.taskRow(task.id).description);
    expect(description).toMatch(/pull\/2/);
    expect(description).toMatch(/git diff [0-9a-f]{12}/);
    expect(readFileSync(join(repoPath, '.hub', 'worktrees', task.id, 'src', 'reportes', 'pr.ts'), 'utf8')).toMatch(/fromPr/);
    await until(() => orch.snapshot().workflows?.find((w) => w.taskId === task.id)?.status === 'done');
    await orch.idle();

    // Same PRs again: nothing new.
    await orch.pullRequests.poll();
    expect(orch.snapshot().tasks).toHaveLength(1);
    orch.close();
  });

  it('warns once when gh cannot list the PRs', async () => {
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: gitRepo(),
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      prPollMs: 0,
      ghBin: '/nope/gh',
      adapters: [],
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();
    await orch.handle({ c: 'flow.save', yaml: 'name: PRs\ntrigger:\n  type: pull_request\nsteps:\n  - role: reviewer\n    model: gemini-4-hydrogen\n' });
    await orch.pullRequests.poll();
    await orch.pullRequests.poll();
    expect(events.filter((e) => e.t === 'notice' && /gh/.test(e.msg.message))).toHaveLength(1);
    orch.close();
  });
});
