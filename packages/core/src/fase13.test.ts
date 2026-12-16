import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { AdapterEvent, ModelRef, ProviderAdapter, RunInput } from '@hub/shared';
import { weeklyReportMulti } from './report';
import { Workspace } from './workspace';
import { gitRepo } from './test-helpers';

const modelRef = (id: string): ModelRef => ({
  provider: id.startsWith('claude') ? 'claude' : 'gemini',
  model: id,
  label: id,
});

describe('Fase 13 · Analítica 7d/30d, calidad vs. costo y perfiles de workspace', () => {
  it('13.1 computes 7d and 30d daily series, per-project breakdown and first-try success rate', () => {
    const dbA = openDb(':memory:');
    const dbB = openDb(':memory:');
    const now = Date.UTC(2026, 11, 15, 18, 0, 0);
    const dayIso = (daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();

    // Seed Repo A: 1 task passing on first try (2 days ago), 1 task failing then succeeding (12 days ago).
    dbA.prepare(`INSERT INTO projects (id, name, repo_path, created_at) VALUES ('pA', 'AcmeAPI', '/a', ?)`).run(dayIso(20));
    dbA.prepare(`INSERT INTO tasks (id, project_id, title, status, updated_at, created_at) VALUES ('t1', 'pA', 'T1', 'done', ?, ?)`).run(dayIso(2), dayIso(2));
    dbA.prepare(`INSERT INTO tasks (id, project_id, title, status, updated_at, created_at) VALUES ('t2', 'pA', 'T2', 'done', ?, ?)`).run(dayIso(12), dayIso(12));
    dbA.prepare(`INSERT INTO runs (id, task_id, provider, model, role, status, started_at) VALUES ('r1', 't1', 'gemini', 'gemini-4-neon', 'tester', 'done', ?)`).run(dayIso(2));
    dbA.prepare(`INSERT INTO runs (id, task_id, provider, model, role, status, started_at) VALUES ('r2', 't2', 'claude', 'claude-sonnet-5-5', 'implementer', 'failed', ?)`).run(dayIso(12));
    dbA.prepare(`INSERT INTO runs (id, task_id, provider, model, role, status, started_at) VALUES ('r3', 't2', 'claude', 'claude-sonnet-5-5', 'implementer', 'done', ?)`).run(dayIso(11));
    dbA.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, equiv_cost_usd, at) VALUES ('r1', 't1', 'gemini', 'gemini-4-neon', 6000, 4000, 0.25, ?)`).run(dayIso(2));
    dbA.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, equiv_cost_usd, at) VALUES ('r2', 't2', 'claude', 'claude-sonnet-5-5', 8000, 2000, 0.40, ?)`).run(dayIso(12));

    // Seed Repo B: 1 task passing on first try today.
    dbB.prepare(`INSERT INTO projects (id, name, repo_path, created_at) VALUES ('pB', 'Nexo', '/b', ?)`).run(dayIso(20));
    dbB.prepare(`INSERT INTO tasks (id, project_id, title, status, updated_at, created_at) VALUES ('tb1', 'pB', 'TB1', 'done', ?, ?)`).run(dayIso(0.1), dayIso(0.1));
    dbB.prepare(`INSERT INTO runs (id, task_id, provider, model, role, status, started_at) VALUES ('rb1', 'tb1', 'claude', 'claude-sonnet-5-5', 'tester', 'done', ?)`).run(dayIso(0.1));
    dbB.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, equiv_cost_usd, at) VALUES ('rb1', 'tb1', 'claude', 'claude-sonnet-5-5', 3000, 2000, 0.15, ?)`).run(dayIso(0.1));

    const rep7 = weeklyReportMulti(
      [
        { name: 'AcmeAPI', db: dbA },
        { name: 'Nexo', db: dbB },
      ],
      modelRef,
      now,
      7,
    );
    expect(rep7.days).toBe(7);
    expect(rep7.daily).toHaveLength(7);
    expect(rep7.projects?.map((p) => p.name)).toEqual(['AcmeAPI', 'Nexo']);
    expect(rep7.firstTryPct).toBe(100); // t1 + tb1 both succeeded on 1st attempt in 7d window

    const rep30 = weeklyReportMulti(
      [
        { name: 'AcmeAPI', db: dbA },
        { name: 'Nexo', db: dbB },
      ],
      modelRef,
      now,
      30,
    );
    expect(rep30.days).toBe(30);
    expect(rep30.daily).toHaveLength(30);
    expect(rep30.firstTryPct).toBe(67); // 2 of 3 tasks succeeded on first try
    expect(rep30.equivUsd).toBeCloseTo(0.8, 2);

    dbA.close();
    dbB.close();
  });

  it('13.2 persists workspace profiles in globalDb, groups repos and inherits shared allowedCommands in runs', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    let observedAllowed: string[] = [];

    const spyAdapter: ProviderAdapter = {
      id: 'antigravity',
      provider: 'gemini',
      async isInstalled() {
        return true;
      },
      async isAuthenticated() {
        return true;
      },
      async listModels() {
        return [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' }];
      },
      async *run(input: RunInput): AsyncIterable<AdapterEvent> {
        observedAllowed = [...(input.allowedCommands ?? [])];
        yield { type: 'session', sessionId: 's1', model: input.model };
        yield { type: 'done', ok: true, summary: 'ok' };
      },
      async cancel() {},
    };

    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      adapters: [spyAdapter],
      worktrees: false,
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });
    await ws.init();
    try {
      await ws.addRepo(repoB);
      ws.switchRepo(repoA);

      const saved = ws.saveProfile({
        name: 'Trabajo · Backend',
        color: '#7DB38E',
        repos: [repoA],
        allowedCommands: ['php artisan test', 'composer stan'],
      });
      expect(ws.profiles()).toHaveLength(1);
      expect(ws.repos().find((r) => r.path === repoA)?.profileName).toBe('Trabajo · Backend');
      expect(ws.repos().find((r) => r.path === repoB)?.profileName).toBeUndefined();

      // Run a task on repoA and verify profile commands are inherited automatically.
      await ws.handle({ c: 'task.create', title: 'Check inherited commands', model: 'gemini-4-neon' });
      const task = ws.snapshot().tasks[0]!;
      await ws.handle({ c: 'run.start', taskId: task.id, model: 'gemini-4-neon' });
      await ws.idle();
      expect(observedAllowed).toContain('php artisan test');
      expect(observedAllowed).toContain('composer stan');

      ws.deleteProfile(saved.id);
      expect(ws.profiles()).toHaveLength(0);
      expect(ws.repos().find((r) => r.path === repoA)?.profileName).toBeUndefined();
    } finally {
      ws.close();
      globalDb.close();
    }
  });
});
