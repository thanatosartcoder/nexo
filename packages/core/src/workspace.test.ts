import { coded } from './test-coded-events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { now, openDb, openGlobalDb } from '@hub/db';
import type { HubEvent, ModelInfo, ProviderAdapter, WeeklyReport } from '@hub/shared';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { Workspace } from './workspace';

function adapters() {
  const env = { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl') };
  return [
    fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' }], env),
    fakeAdapter('gemini', [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' }], env),
  ];
}

describe('Workspace multi-repo (Fase 9.4, ADR-0022)', () => {
  it('shows the active repo per-repository settings when an inactive repo reports its settings (Fase 27)', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb: openGlobalDb(':memory:'),
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: adapters(),
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    ws.subscribe((e) => events.push(coded(e)));
    await ws.init();
    const reportedByB = async (patch: Parameters<Workspace['handle']>[0] & { c: 'settings.update' }) => {
      events.length = 0;
      await ws.orchestratorFor(repoB)!.handle(patch);
      return events.flatMap((e) => (e.t === 'settings.updated' ? [e.settings] : [])).at(-1)!;
    };

    try {
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      await ws.handle({ c: 'settings.update', patch: { testCommand: 'test:b', browser: { url: 'http://b.test/' } } });
      await ws.handle({ c: 'workspace.switchRepo', path: repoA });

      const bare = await reportedByB({ c: 'settings.update', patch: { effort: 'low' } });
      expect(bare.effort).toBe('low');
      expect(bare).not.toHaveProperty('testCommand');
      expect(bare).not.toHaveProperty('browser');

      await ws.handle({ c: 'settings.update', patch: { testCommand: 'test:a', browser: { url: 'http://a.test/' } } });
      const own = await reportedByB({ c: 'settings.update', patch: { effort: 'high' } });
      expect(own.effort).toBe('high');
      expect(own.testCommand).toBe('test:a');
      expect(own.browser).toEqual({ url: 'http://a.test/' });
    } finally {
      ws.close();
    }
  });

  it('shares quotas and router settings across repos while keeping tasks, worktrees, testCommand and Context Hub isolated', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: adapters(),
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const events: HubEvent[] = [];
    ws.subscribe((e) => events.push(coded(e)));
    await ws.init();

    try {
      // Add repo B without restarting the core
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      let snap = ws.snapshot();
      expect(snap.repoPath).toBe(repoB);
      expect(snap.repos?.map((r) => r.path)).toEqual([repoA, repoB]);
      expect(snap.repos?.find((r) => r.path === repoB)?.active).toBe(true);

      // Switch to A, create task + run (worktree) + decision + repo-specific testCommand + shared settings + quota
      await ws.handle({ c: 'workspace.switchRepo', path: repoA });
      await ws.handle({ c: 'settings.update', patch: { autoBudgetPct: { claude: 40 }, testCommand: 'pnpm test:a' } });
      await ws.handle({ c: 'dev.simulateQuota', provider: 'claude', pct: 98 });
      await ws.handle({ c: 'task.create', title: 'Tarea solo de A', model: 'gemini-4-neon' });
      const taskA = ws.snapshot().tasks[0]!;
      await ws.handle({ c: 'run.start', taskId: taskA.id, model: 'gemini-4-neon' });
      await ws.idle();
      await ws.orchestratorFor(repoA)!.store.saveDecision({
        title: 'Decisión de A',
        rationale: 'Aislada en repo A',
        files: ['src/pagos/cobro.ts'],
      });
      expect(existsSync(join(repoA, '.hub', 'worktrees', taskA.id))).toBe(true);

      // Switch to B: quotas and autoBudgetPct are shared; tasks, worktrees, testCommand and Context Hub are isolated
      await ws.handle({ c: 'workspace.switchRepo', path: repoB });
      snap = ws.snapshot();
      expect(snap.repoPath).toBe(repoB);
      expect(snap.tasks).toHaveLength(0);
      expect(snap.quotas.find((q) => q.provider === 'claude' && q.window === '5h')?.usedPct).toBe(98);
      expect(snap.settings?.autoBudgetPct?.claude).toBe(40);
      expect(snap.settings?.testCommand).toBeUndefined();
      expect(ws.orchestratorFor(repoB)!.routing.hasQuota('claude')).toBe(false);
      expect(await ws.orchestratorFor(repoB)!.worktrees()).toHaveLength(0);
      expect(ws.orchestratorFor(repoA)!.store.recentDecisions()).toHaveLength(1);
      expect(ws.orchestratorFor(repoB)!.store.recentDecisions()).toHaveLength(0);

      // Setting testCommand in B does not overwrite A's testCommand
      await ws.handle({ c: 'settings.update', patch: { testCommand: 'vendor/bin/phpunit' } });
      expect(ws.snapshot().settings?.testCommand).toBe('vendor/bin/phpunit');
      await ws.handle({ c: 'workspace.switchRepo', path: repoA });
      expect(ws.snapshot().settings?.testCommand).toBe('pnpm test:a');
    } finally {
      ws.close();
      globalDb.close();
    }
  });

  it('migrates existing quotas and router settings from a single-repo DB into globalDb on first open', async () => {
    const repoA = gitRepo();
    const localDb = openDb(join(repoA, '.hub', 'hub.sqlite'));
    localDb
      .prepare(
        `INSERT INTO quota_windows (provider, model, window, used_pct, resets_at, source, updated_at)
         VALUES ('gemini', '*', '5h', 63, ?, 'cli', ?)`,
      )
      .run(new Date(Date.now() + 3_600_000).toISOString(), now());
    localDb
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
      .run('router', JSON.stringify({ switchAtPct: 88, testCommand: 'npm test' }));
    localDb.close();

    const globalDb = openGlobalDb(':memory:');
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: adapters(),
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    await ws.init();
    try {
      const snap = ws.snapshot();
      expect(snap.quotas.find((q) => q.provider === 'gemini' && q.window === '5h')?.usedPct).toBe(63);
      expect(snap.settings?.switchAtPct).toBe(88);
      expect(snap.settings?.testCommand).toBe('npm test');
    } finally {
      ws.close();
      globalDb.close();
    }
  });

  it('aggregates the weekly report across all open repos and persists workspace repo list', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: adapters(),
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    const reports: WeeklyReport[] = [];
    ws.subscribe((e) => {
      coded(e);
      if (e.t === 'report.ready') reports.push(e.report);
    });
    await ws.init();

    try {
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      const at = new Date(Date.now() - 10_000).toISOString();
      const dbA = ws.orchestratorFor(repoA)!.db;
      const dbB = ws.orchestratorFor(repoB)!.db;

      // Seed 1 merged task + usage in A and 1 merged task + usage in B
      dbA
        .prepare(
          `INSERT INTO tasks (id, project_id, title, status, assigned_model, created_at, updated_at)
           VALUES ('t-a', 'a', 'Task A', 'done', 'gemini-4-neon', ?, ?)`,
        )
        .run(at, at);
      dbA
        .prepare(
          `INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, equiv_cost_usd, at)
           VALUES ('r-a', 't-a', 'gemini', 'gemini-4-neon', 1000, 500, 0, 0, 0.05, ?)`,
        )
        .run(at);

      dbB
        .prepare(
          `INSERT INTO tasks (id, project_id, title, status, assigned_model, created_at, updated_at)
           VALUES ('t-b', 'b', 'Task B', 'done', 'claude-sonnet-5-5', ?, ?)`,
        )
        .run(at, at);
      dbB
        .prepare(
          `INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, reasoning_tokens, cached_tokens, equiv_cost_usd, at)
           VALUES ('r-b', 't-b', 'claude', 'claude-sonnet-5-5', 2000, 1000, 0, 0, 0.15, ?)`,
        )
        .run(at);

      await ws.handle({ c: 'report.get' });
      const report = reports.at(-1)!;
      expect(report.merged).toBe(2);
      expect(report.equivUsd).toBe(0.2);
      expect(report.providers.find((p) => p.provider === 'gemini')?.tokens).toBe(1500);
      expect(report.providers.find((p) => p.provider === 'claude')?.tokens).toBe(3000);
      expect(report.tokensPerMerged).toBe(2250);

      // Removing repo B succeeds; removing the last remaining repo (A) emits an error
      await ws.handle({ c: 'workspace.removeRepo', path: repoB });
      expect(ws.snapshot().repos).toHaveLength(1);
      const errors: string[] = [];
      ws.subscribe((e) => {
        coded(e);
        if (e.t === 'error') errors.push(e.msg.message);
      });
      await ws.handle({ c: 'workspace.removeRepo', path: repoA });
      expect(errors.at(-1)).toMatch(/At least one repository/);
    } finally {
      ws.close();
      globalDb.close();
    }
  });

  describe('catalog of inactive repos (Fase 19)', () => {
    async function twoRepos() {
      const repoA = gitRepo();
      const repoB = gitRepo();
      const globalDb = openGlobalDb(':memory:');
      const state: { local: ModelInfo[]; gemini: ModelInfo[] } = { local: [], gemini: [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' }] };
      const [claude, gemini] = adapters();
      // Stub local server: its model list is whatever the test says, as long as a baseUrl is set.
      const local: ProviderAdapter = {
        id: 'local',
        provider: 'local',
        isInstalled: async () => true,
        isAuthenticated: async () => true,
        listModels: async () => state.local,
        run: () => {
          throw new Error('not used');
        },
        cancel: async () => undefined,
      };
      const ws = new Workspace({
        initialRepo: repoA,
        globalDb,
        contextHubEntry: '/dev/null/context-hub.mjs',
        embedder: new HashEmbedder(),
        adapters: [claude!, { ...gemini!, listModels: async () => state.gemini }, local],
        watchCity: false,
        quotaPollMs: 0,
        prPollMs: 0,
        commitPollMs: 0,
      });
      const events: HubEvent[] = [];
      ws.subscribe((e) => events.push(e));
      await ws.init();
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      await ws.handle({ c: 'workspace.switchRepo', path: repoA });
      return { ws, repoA, repoB, globalDb, state, events };
    }

    it('a local settings change reloads the catalog of the inactive repo too', async () => {
      const { ws, repoB, globalDb, state } = await twoRepos();
      try {
        state.local = [{ id: 'local/llama3.2', label: 'llama3.2 · Local', provider: 'local' }];
        await ws.handle({ c: 'settings.update', patch: { local: { baseUrl: 'http://127.0.0.1:11434/v1' } } });
        expect(ws.orchestratorFor(repoB)!.modelRef('local/llama3.2').label).toBe('llama3.2 · Local');
        await ws.handle({ c: 'workspace.switchRepo', path: repoB });
        expect(ws.snapshot().models.map((m) => m.model)).toContain('local/llama3.2');
      } finally {
        ws.close();
        globalDb.close();
      }
    });

    it('models.refresh reloads the catalog of the inactive repo too, without emitting for it', async () => {
      const { ws, repoB, globalDb, state, events } = await twoRepos();
      try {
        state.gemini = [...state.gemini, { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'gemini' }];
        events.length = 0;
        await ws.handle({ c: 'models.refresh' });
        expect(ws.orchestratorFor(repoB)!.modelRef('gemini-4-carbon').label).toBe('Gemini 4 Carbon');
        // Only the active repo announces the new settings.
        expect(events.filter((e) => e.t === 'settings.updated')).toHaveLength(1);
      } finally {
        ws.close();
        globalDb.close();
      }
    });

    it('machine.info is answered by the active repo only', async () => {
      const { ws, repoA, repoB, globalDb, events } = await twoRepos();
      try {
        const m = { totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, formFactor: 'laptop' as const };
        ws.orchestratorFor(repoA)!.machineReader = async () => m;
        ws.orchestratorFor(repoB)!.machineReader = async () => ({ ...m, chip: 'other' });
        events.length = 0;
        await ws.handle({ c: 'machine.info' });
        expect(events.filter((e) => e.t === 'machine.info')).toEqual([{ t: 'machine.info', machine: m }]);
      } finally {
        ws.close();
        globalDb.close();
      }
    });

    it('forwards the automatic mode of an inactive repo, with its path, and syncs its poll on settings changes', async () => {
      const { ws, repoB, globalDb, events } = await twoRepos();
      try {
        const b = ws.orchestratorFor(repoB)!;
        const sync = vi.spyOn(b, 'syncAutomation');
        await ws.handle({ c: 'settings.update', patch: { automation: { enabled: true } } });
        expect(sync).toHaveBeenCalledTimes(1);
        events.length = 0;
        // A task that does not exist: the fix fails, and both answers reach the desktop.
        await b.automation.onRunFailed('task_missing');
        expect(events.find((e) => e.t === 'automation.result')).toMatchObject({ ok: false, reason: 'error', auto: true, repoPath: repoB });
        expect(events.find((e) => e.t === 'automation.skipped')).toMatchObject({ reason: 'error', repoPath: repoB });
      } finally {
        ws.close();
        globalDb.close();
      }
    });

    it('does not forward the route preview of an inactive repo', async () => {
      const { ws, repoB, globalDb, events } = await twoRepos();
      try {
        events.length = 0;
        await ws.orchestratorFor(repoB)!.refreshCatalog();
        expect(events.some((e) => e.t === 'settings.updated')).toBe(true);
        expect(events.some((e) => e.t === 'routing.preview')).toBe(false);
      } finally {
        ws.close();
        globalDb.close();
      }
    });
  });
});
