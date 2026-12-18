import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { openDb, openGlobalDb } from '@hub/db';
import { HubError, MSG_EN, type HubEvent, type ModelRef, type ProviderAdapter } from '@hub/shared';
import { probeCliTools } from './cli-status';
import { DOCTOR_CHECK_CODES, runDoctor } from './doctor';
import { Game } from './game';
import { weeklyReport, weeklyReportMulti } from './report';
import { gitRepo } from './test-helpers';

/** Spanish-only letters and the Spanish role labels the report used to send. */
const SPANISH = /[¿¡áéíóúñ]|Proyecto|Investigador|Personalizado|Sesión|Listo|instalado|huérfano/;

describe('Fase 18 · structured content (Task 7)', () => {
  it('every Doctor check carries a code and a coded detail, independent of Spanish text', async () => {
    const repo = gitRepo();
    const home = mkdtempSync(join(tmpdir(), 'nexo-home-'));
    mkdirSync(join(home, '.hub-ia'), { recursive: true });
    const db = openDb(':memory:');
    const globalDb = openGlobalDb(':memory:');
    try {
      const report = await runDoctor({
        repoPath: repo,
        db,
        globalDb,
        homeDir: home,
        hubHome: join(home, '.hub-ia'),
        probe: async (bin) => (bin === 'jq' ? { ok: false, out: '' } : { ok: true, out: `${bin} version 2.40.1` }),
        cliTools: [
          { id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, version: '2.1.0', authenticated: true, noteMsg: { code: 'cli.modelsAvailable', params: { count: 3 }, message: '3 models available' } },
          { id: 'antigravity', label: 'Antigravity (Gemini)', bin: 'agy', installed: false },
          { id: 'gh', label: 'GitHub CLI', bin: 'gh', installed: true, version: '2.50.0', authenticated: false },
        ],
        worktrees: [
          { key: 'o1', path: join(repo, '.hub', 'worktrees', 'o1'), kind: 'orphan', ahead: 0, files: 0, additions: 0, deletions: 0, untracked: 0, dirty: false, modifiedAt: new Date().toISOString() },
          { key: 'o2', path: join(repo, '.hub', 'worktrees', 'o2'), kind: 'orphan', ahead: 0, files: 0, additions: 0, deletions: 0, untracked: 0, dirty: false, modifiedAt: new Date().toISOString() },
        ],
      });

      for (const c of report.checks) {
        expect(c.code).toBeTruthy();
        expect(c.code.startsWith('cli.') || (DOCTOR_CHECK_CODES as readonly string[]).includes(c.code)).toBe(true);
        expect(MSG_EN).toHaveProperty([c.detailMsg.code]);
        // Structured part: code, proper name, version, coded detail and fix params; no Spanish.
        const structured = JSON.stringify({ code: c.code, name: c.name, version: c.version, detail: c.detailMsg, fix: c.fixParams });
        expect(structured).not.toMatch(SPANISH);
      }
      const byCode = new Map(report.checks.map((c) => [c.code, c]));
      expect([...byCode.keys()]).toEqual(['cli.claude-code', 'cli.antigravity', 'cli.gh', 'git', 'claudeQuotaMonitor', 'folderPermissions', 'sqlite', 'repoWorktrees']);
      expect(byCode.get('cli.claude-code')).toMatchObject({ name: 'Claude Code', version: '2.1.0', detailMsg: { code: 'cli.modelsAvailable', params: { count: 3 } } });
      expect(byCode.get('cli.antigravity')?.detailMsg).toMatchObject({ code: 'doctor.cli.binaryMissing', params: { bin: 'agy' } });
      expect(byCode.get('cli.gh')).toMatchObject({ detailMsg: { code: 'cli.loginPending' }, fixAction: 'refresh-cli', command: 'gh auth login' });
      expect(byCode.get('git')?.detailMsg).toMatchObject({ code: 'doctor.git.available', params: { version: '2.40.1' } });
      expect(byCode.get('claudeQuotaMonitor')?.detailMsg.code).toBe('doctor.quota.missingBoth');
      expect(byCode.get('folderPermissions')?.detailMsg.code).toBe('doctor.folders.ok');
      expect(byCode.get('sqlite')?.detailMsg.code).toBe('doctor.sqlite.ok');
      expect(byCode.get('repoWorktrees')).toMatchObject({
        status: 'warn',
        detailMsg: { code: 'doctor.repo.orphans', params: { count: 2 } },
        fixAction: 'clean-orphans',
        fixParams: { count: 2 },
      });
    } finally {
      db.close();
      globalDb.close();
      rmSync(home, { recursive: true, force: true });
      rmSync(repo, { recursive: true, force: true });
    }
  });

  it('CLI status notes are coded', async () => {
    const missing: ProviderAdapter = {
      id: 'antigravity',
      provider: 'gemini',
      isInstalled: async () => false,
      isAuthenticated: async () => false,
      listModels: async () => [],
      cancel: async () => {},
      run: async function* () {},
    };
    const tools = await probeCliTools([missing], new Set(), new Map(), '/nonexistent/gh-binary');
    const byId = new Map(tools.map((t) => [t.id, t]));
    expect(byId.get('antigravity')?.noteMsg?.code).toBe('cli.notInstalled');
    expect(byId.get('gh')?.noteMsg?.code).toBe('cli.ghOptional');
    expect(['cli.tokeiActive', 'cli.tokeiOptional']).toContain(byId.get('tokei')?.noteMsg?.code);
    for (const t of tools) expect(MSG_EN).toHaveProperty([t.noteMsg!.code]);
  });

  it('the weekly report sends role ids, project indexes and structured tips, never Spanish labels', () => {
    const db = openDb(':memory:');
    const at = Date.parse('2026-12-14T12:00:00Z');
    const ref = (id: string): ModelRef => ({ provider: id.startsWith('claude') ? 'claude' : 'gemini', model: id, label: id });
    let n = 0;
    const run = (model: string, role: string, status: string, tokens: number, usd: number) => {
      const id = `run_${++n}`;
      const when = new Date(at - 86_400_000).toISOString();
      db.prepare(`INSERT INTO runs (id, task_id, role, provider, model, status, started_at) VALUES (?, 't1', ?, ?, ?, ?, ?)`).run(id, role, ref(model).provider, model, status, when);
      db.prepare(`INSERT INTO usage_events (run_id, task_id, provider, model, input_tokens, output_tokens, equiv_cost_usd, at) VALUES (?, 't1', ?, ?, ?, 0, ?, ?)`).run(id, ref(model).provider, model, tokens, usd, when);
    };
    for (let i = 0; i < 3; i++) run('claude-opus-5-5', 'investigator', 'done', 40_000, 0.5);
    run('gemini-4-hydrogen', 'investigator', 'done', 30_000, 0.2);
    run('gemini-4-hydrogen', 'investigator', 'done', 30_000, 0.2);
    run('gemini-4-hydrogen', 'custom', 'failed', 60_000, 0.1);

    const r = weeklyReport(db, ref, at);
    expect(r.projects).toEqual([expect.objectContaining({ projectIndex: 1 })]);
    expect(r.projects![0]!.name).toBeUndefined();
    expect(r.roles.map((s) => s.role).sort()).toEqual(['custom', 'investigator', 'investigator']);
    expect(r.tipItems).toEqual([
      { kind: 'cheaperModel', role: 'investigator', model: ref('gemini-4-hydrogen'), okPct: 100, costPct: 40, baseModel: ref('claude-opus-5-5'), baseOkPct: 100 },
      { kind: 'waste', pct: 25, days: 7 },
    ]);
    // Everything except the deprecated Spanish `tips` fallback is language-neutral data.
    const { tips: _fallback, ...data } = r;
    expect(JSON.stringify(data)).not.toMatch(SPANISH);

    const multi = weeklyReportMulti([db, { name: 'api', db }], ref, at);
    expect(multi.projects?.map((p) => p.name ?? p.projectIndex)).toEqual(expect.arrayContaining([1, 'api']));
  });

  it('game rewards carry the XP kind or achievement id; game errors are coded', () => {
    const db = openDb(':memory:');
    const events: HubEvent[] = [];
    const game = new Game(db, { emit: (e) => events.push(e), savedFlows: () => 0, maxFloors: () => 0 });
    game.record('flow_done', 'wf_1', { module: 'src' });
    const rewards = events.flatMap((e) => (e.t === 'game.reward' ? [e] : []));
    expect(rewards[0]).toMatchObject({ kind: 'flow_done', amount: 120, module: 'src' });
    expect(rewards[1]).toMatchObject({ kind: 'achievement', achievement: { id: 'first_floor', cosmetic: 'statue' } });

    const view = game.view();
    expect(view.recent[0]).toMatchObject({ kind: 'flow_done' });
    expect(view.player.rank).toBe('aldea');

    const codeOf = (fn: () => void) => {
      try {
        fn();
      } catch (err) {
        return err instanceof HubError ? err.msg.code : String(err);
      }
      return undefined;
    };
    expect(codeOf(() => game.claim('efficient_week', '1999-W01'))).toBe('game.goalUnavailable');
    expect(codeOf(() => game.equip('nope', true))).toBe('game.cosmeticUnknown');
    expect(codeOf(() => game.equip('park', true))).toBe('game.cosmeticLocked');
  });
});
