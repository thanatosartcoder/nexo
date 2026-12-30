import { coded } from './test-coded-events';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { CityImpact, HubEvent } from '@hub/shared';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

describe('Fase 10 · Repo languages & Impact X-Ray (city.impact)', () => {
  it('exposes repoLanguages in snapshot and highlights affected modules across branch, task and sub-city drill-down', async () => {
    const repo = gitRepo();
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...args], { cwd: repo, encoding: 'utf8' });

    // Add a nested sub-module inside src/pagos so we can also test drill-down projection.
    mkdirSync(join(repo, 'src/pagos/stripe'), { recursive: true });
    mkdirSync(join(repo, 'src/pagos/paypal'), { recursive: true });
    writeFileSync(join(repo, 'src/pagos/stripe/charge.ts'), 'export const charge = () => 1;\n');
    writeFileSync(join(repo, 'src/pagos/paypal/payout.ts'), 'export const payout = () => 2;\n');
    git('add', '.');
    git('commit', '-q', '-m', 'chore: add payment submodules');

    // Create a feature branch that touches src/pagos/stripe/charge.ts only.
    git('checkout', '-q', '-b', 'feature/stripe-fix');
    writeFileSync(join(repo, 'src/pagos/stripe/charge.ts'), 'export const charge = () => 42;\n');
    git('add', '.');
    git('commit', '-q', '-m', 'fix(stripe): update charge');
    git('checkout', '-q', 'main');

    const env = { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'), FAKE_CLI_TOUCH: 'src/reportes/summary.ts' };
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
    const impacts: (CityImpact | undefined)[] = [];
    orch.subscribe((e: HubEvent) => {
      coded(e);
      if (e.t === 'city.impact') impacts.push(e.impact);
    });
    await orch.init();

    try {
      const snap = orch.snapshot();
      expect(snap.repoLanguages?.length).toBeGreaterThan(0);
      expect(snap.repoLanguages?.[0]?.name).toBe('TypeScript');
      expect(snap.buildings.some((b) => (b.languages?.length ?? 0) > 0)).toBe(true);

      // 1. Branch Impact X-Ray at root city level.
      await orch.handle({ c: 'city.impact', branch: 'feature/stripe-fix' });
      const rootImpact = impacts.at(-1);
      expect(rootImpact).toBeDefined();
      expect(rootImpact?.kind).toBe('branch');
      expect(rootImpact?.totalFiles).toBe(1);
      expect(rootImpact?.modules).toEqual([{ module: 'pagos', files: 1 }]);

      // 2. Enter `pagos` sub-city: Impact X-Ray automatically re-projects to `stripe`!
      await orch.handle({ c: 'city.enter', scope: ['pagos'] });
      const subImpact = impacts.at(-1);
      expect(subImpact?.modules).toEqual([{ module: 'stripe', files: 1 }]);

      // 3. Return to root and test Task Impact X-Ray on a task worktree.
      await orch.handle({ c: 'city.enter', scope: [] });
      await orch.handle({ c: 'task.create', title: 'Update reportes summary', model: 'claude-sonnet-5-5' });
      const task = orch.snapshot().tasks[0]!;
      await orch.handle({ c: 'run.start', taskId: task.id, model: 'claude-sonnet-5-5' });
      await orch.idle();
      // Simulate the agent writing a new file inside the task worktree.
      const wt = join(repo, '.hub', 'worktrees', task.id);
      writeFileSync(join(wt, 'src/reportes/summary.ts'), 'export const summary = () => "ok";\n');

      await orch.handle({ c: 'city.impact', taskId: task.id });
      const taskImpact = impacts.at(-1);
      expect(taskImpact?.kind).toBe('task');
      expect(taskImpact?.files).toContain('src/reportes/summary.ts');
      expect(taskImpact?.modules).toEqual([{ module: 'reportes', files: 1 }]);

      // 4. Clear Impact X-Ray.
      await orch.handle({ c: 'city.impact' });
      expect(impacts.at(-1)).toBeUndefined();
    } finally {
      await orch.close();
    }
  });
});
