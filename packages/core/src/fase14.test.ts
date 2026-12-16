import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb, openGlobalDb } from '@hub/db';
import type { AdapterEvent, ProviderAdapter, RunInput } from '@hub/shared';
import { installClaudeStatusLine, runDoctor } from './doctor';
import { Workspace } from './workspace';
import { gitRepo } from './test-helpers';

const stubAdapter: ProviderAdapter = {
  id: 'claude-code',
  provider: 'claude',
  isInstalled: async () => true,
  isAuthenticated: async () => true,
  listModels: async () => [{ id: 'claude-sonnet-5-5', provider: 'claude', label: 'Sonnet 5.5' }],
  cancel: async () => {},
  run: async function* (_input: RunInput): AsyncGenerator<AdapterEvent> {
    yield { type: 'done', ok: true };
  },
};

describe('Fase 14 · Doctor, statusLine y captura rápida multi-repo', () => {
  it('14.3 detects missing Claude statusLine, installs it preserving settings, and passes diagnostics', async () => {
    const repo = gitRepo();
    const home = mkdtempSync(join(tmpdir(), 'nexo-home-'));
    const hubHome = join(home, '.hub-ia');
    mkdirSync(hubHome, { recursive: true });
    mkdirSync(join(home, '.claude'), { recursive: true });
    writeFileSync(
      join(home, '.claude', 'settings.json'),
      JSON.stringify({ theme: 'dark', statusLine: { type: 'command', command: 'echo custom' } }, null, 2),
      'utf8',
    );

    const db = openDb(':memory:');
    const globalDb = openGlobalDb(':memory:');
    const fakeProbe = async (bin: string) => ({ ok: true, out: `${bin} 2.40.0` });

    try {
      const before = await runDoctor({
        repoPath: repo,
        db,
        globalDb,
        homeDir: home,
        hubHome,
        probe: fakeProbe,
        cliTools: [
          { id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, version: '2.1.0', authenticated: true, note: '3 modelos' },
          { id: 'gh', label: 'GitHub CLI', bin: 'gh', installed: true, version: '2.50.0', authenticated: false, note: 'Ejecuta gh auth login' },
        ],
        worktrees: [
          {
            key: 'orphan-1',
            path: join(repo, '.hub', 'worktrees', 'orphan-1'),
            kind: 'orphan',
            ahead: 0,
            files: 0,
            additions: 0,
            deletions: 0,
            untracked: 0,
            dirty: false,
            modifiedAt: new Date().toISOString(),
          },
        ],
      });

      const slBefore = before.checks.find((c) => c.id === 'quota:statusline');
      expect(slBefore?.status).toBe('warn');
      expect(slBefore?.fixAction).toBe('install-statusline');

      const gitCheck = before.checks.find((c) => c.id === 'git:repo');
      expect(gitCheck?.status).toBe('warn');
      expect(gitCheck?.fixAction).toBe('clean-orphans');

      const sqliteCheck = before.checks.find((c) => c.id === 'storage:sqlite');
      expect(sqliteCheck?.status).toBe('ok');

      // Apply 1-click statusLine installation
      const res = installClaudeStatusLine(home);
      expect(res.backedUp).toBe(true);
      expect(existsSync(res.scriptPath)).toBe(true);
      expect(existsSync(`${res.settingsPath}.bak`)).toBe(true);

      const savedSettings = JSON.parse(readFileSync(res.settingsPath, 'utf8'));
      expect(savedSettings.theme).toBe('dark');
      expect(savedSettings.statusLine.command).toBe(res.scriptPath);

      // Re-run doctor: statusLine should now be ok
      const after = await runDoctor({
        repoPath: repo,
        db,
        globalDb,
        homeDir: home,
        hubHome,
        probe: fakeProbe,
        cliTools: [
          { id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, version: '2.1.0', authenticated: true, note: '3 modelos' },
        ],
        worktrees: [],
      });

      expect(after.checks.find((c) => c.id === 'quota:statusline')?.status).toBe('ok');
      expect(after.checks.find((c) => c.id === 'git:repo')?.status).toBe('ok');
      expect(after.summary.error).toBe(0);
    } finally {
      db.close();
      globalDb.close();
      rmSync(home, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('14.1 creates a task directly in a chosen non-active repository via task.create repoPath', async () => {
    const repoA = gitRepo();
    const repoB = gitRepo();
    const globalDb = openGlobalDb(':memory:');
    const ws = new Workspace({
      initialRepo: repoA,
      globalDb,
      contextHubEntry: '',
      adapters: [stubAdapter],
      embedder: new HashEmbedder(),
      watchCity: false,
      quotaPollMs: 0,
      prPollMs: 0,
      commitPollMs: 0,
    });

    try {
      await ws.init();
      await ws.addRepo(repoB);
      // Active repo is now repoB; create a task targeted at repoA via Quick Capture.
      await ws.handle({
        c: 'task.create',
        title: 'Captura rápida para Repo A',
        description: '- [ ] Verificar endpoint',
        repoPath: repoA,
      });

      expect(ws.active().path).toBe(ws.orchestratorFor(repoB)!.repoPath);
      expect(ws.orchestratorFor(repoA)!.snapshot().tasks.some((t) => t.title === 'Captura rápida para Repo A')).toBe(true);
      expect(ws.orchestratorFor(repoB)!.snapshot().tasks.some((t) => t.title === 'Captura rápida para Repo A')).toBe(false);
    } finally {
      ws.close();
      globalDb.close();
      rmSync(repoA, { recursive: true, force: true });
      rmSync(repoB, { recursive: true, force: true });
    }
  });
});
