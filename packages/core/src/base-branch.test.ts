import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, TaskDiff } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

describe('Per-task baseBranch (existing branch worktree, diff & merge without switching HEAD)', () => {
  it('branches from an existing feature branch, diffs against it, and merges back into it while HEAD stays on main', async () => {
    const repo = gitRepo();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, encoding: 'utf8' });

    // Create existing feature branch with its own file, then return HEAD to main.
    git('checkout', '-q', '-b', 'feature/APP-101-audit-owner');
    writeFileSync(join(repo, 'src/pagos/app101.ts'), 'export const createdBy = "owner";\n');
    git('add', '.');
    git('commit', '-q', '-m', 'feat(app-101): initial owner stamp');
    git('checkout', '-q', 'main');
    // Leave an unrelated uncommitted edit on main to prove merge never disturbs user's HEAD.
    writeFileSync(join(repo, 'src/reportes/index.ts'), '// dirty work on main\n');

    const env = { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'), FAKE_CLI_TOUCH: 'src/pagos/cobro.ts' };
    const orch = new Orchestrator({
      repoPath: repo,
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Sonnet', provider: 'claude' }], env)],
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    orch.subscribe((e) => events.push(coded(e)));
    await orch.init();

    try {
      const snap = orch.snapshot();
      expect(snap.currentBranch).toBe('main');
      expect(snap.branches).toContain('feature/APP-101-audit-owner');

      await orch.handle({
        c: 'task.create',
        title: 'APP-101 tests',
        description: 'Verify Created By owner',
        model: 'claude-sonnet-5-5',
        baseBranch: 'feature/APP-101-audit-owner',
      });
      const task = orch.snapshot().tasks[0]!;
      expect(task.baseBranch).toBe('feature/APP-101-audit-owner');

      // Run agent on the task: its worktree must inherit src/pagos/app101.ts from feature/APP-101!
      await orch.handle({ c: 'run.start', taskId: task.id, model: 'claude-sonnet-5-5' });
      await orch.idle();
      const wt = join(repo, '.hub', 'worktrees', task.id);
      expect(existsSync(join(wt, 'src/pagos/app101.ts'))).toBe(true);
      // Simulate agent editing a file inside the task worktree.
      writeFileSync(join(wt, 'src/pagos/cobro.ts'), 'export const updated = true;\n');

      // Diff compares strictly against feature/APP-101-audit-owner
      await orch.handle({ c: 'task.diff', taskId: task.id });
      const diff = events.findLast((e): e is Extract<HubEvent, { t: 'task.diff' }> => e.t === 'task.diff')!.diff as TaskDiff;
      expect(diff.available).toBe(true);
      expect(diff.target).toBe('feature/APP-101-audit-owner');
      expect(diff.files.some((f) => f.path === 'src/pagos/app101.ts')).toBe(false);
      expect(diff.files.length).toBeGreaterThan(0);

      // The Worktrees list counts against the same base, not against the branch checked out in the main repo.
      await orch.handle({ c: 'worktrees.list' });
      const listed = events.findLast((e): e is Extract<HubEvent, { t: 'worktrees.listed' }> => e.t === 'worktrees.listed')!.worktrees;
      const mine = listed.find((w) => w.key === task.id)!;
      expect(mine.ahead).toBe(0);
      expect(mine.files + mine.untracked).toBe(diff.files.length);

      // Merge updates feature/APP-101-audit-owner atomically without touching main!
      await orch.handle({ c: 'task.merge', taskId: task.id });
      expect(orch.snapshot().tasks[0]?.status).toBe('done');
      expect(git('rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
      expect(readFileSync(join(repo, 'src/reportes/index.ts'), 'utf8')).toBe('// dirty work on main\n');
      const featureLog = git('log', '-1', '--pretty=%s', 'feature/APP-101-audit-owner').trim();
      expect(featureLog).toContain('APP-101 tests');
    } finally {
      orch.close();
    }
  });
});
