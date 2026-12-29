import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '@hub/db';
import { msg } from '@hub/shared';
import { runDoctor, type DoctorOptions } from './doctor';
import { gitRepo } from './test-helpers';

let repo: string;
let home: string;
const db = openDb(':memory:');

beforeAll(() => {
  repo = gitRepo();
  home = mkdtempSync(join(tmpdir(), 'nexo-doctor-local-'));
});
afterAll(() => {
  db.close();
  rmSync(repo, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
});

const URL = 'http://127.0.0.1:11434/v1';
const cliTools: DoctorOptions['cliTools'] = [
  { id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, authenticated: true },
];

async function checks(extra: Partial<DoctorOptions>) {
  const report = await runDoctor({
    repoPath: repo,
    db,
    homeDir: home,
    hubHome: join(home, '.hub-ia'),
    probe: async (bin) => ({ ok: true, out: `${bin} 2.40.0` }),
    cliTools,
    worktrees: [],
    ...extra,
  });
  return new Map(report.checks.map((c) => [c.code as string, c]));
}

describe('Doctor · local AI and stale steps', () => {
  it('shows no local.* checks when local AI is not configured', async () => {
    const by = await checks({ local: { configured: false, ok: false, models: 0, url: '' }, opencodeInstalled: false });
    expect([...by.keys()].filter((k) => k.startsWith('local.'))).toEqual([]);
  });

  it('reports a healthy server with its model count', async () => {
    const by = await checks({ local: { configured: true, ok: true, models: 3, url: URL }, opencodeInstalled: true });
    expect(by.get('local.server')).toMatchObject({ status: 'ok', category: 'ai', detailMsg: msg('doctor.local.serverOk', { models: 3, url: URL }) });
    expect(by.get('local.opencode')).toMatchObject({ status: 'ok', detailMsg: msg('doctor.local.opencodeOk') });
  });

  it('warns when the server is down', async () => {
    const by = await checks({ local: { configured: true, ok: false, models: 0, url: URL }, opencodeInstalled: true });
    expect(by.get('local.server')).toMatchObject({ status: 'warn', detailMsg: msg('doctor.local.serverDown', { url: URL }) });
  });

  it('warns about a missing OpenCode only when local is configured', async () => {
    const by = await checks({ local: { configured: true, ok: true, models: 1, url: URL }, opencodeInstalled: false });
    expect(by.get('local.opencode')).toMatchObject({ status: 'warn', detailMsg: msg('doctor.local.needsOpencode') });
  });

  it('checks the loaded context against the agent minimum', async () => {
    const small = await checks({ local: { configured: true, ok: true, models: 1, url: URL, loadedContext: 4096 }, opencodeInstalled: true });
    expect(small.get('local.context')).toMatchObject({ status: 'warn', detailMsg: msg('local.smallContext', { context: 4096 }) });
    const big = await checks({ local: { configured: true, ok: true, models: 1, url: URL, loadedContext: 32768 }, opencodeInstalled: true });
    expect(big.get('local.context')).toMatchObject({ status: 'ok', detailMsg: msg('doctor.local.contextOk', { context: 32768 }) });
    const none = await checks({ local: { configured: true, ok: true, models: 1, url: URL }, opencodeInstalled: true });
    expect(none.has('local.context')).toBe(false);
  });

  it('flags stale priority steps and is ok when there are none', async () => {
    const stale = await checks({
      staleSteps: [
        { row: 'default', model: 'gemini-4-argon' },
        { row: '1,2', model: 'local/x' },
      ],
    });
    expect(stale.get('routing.staleModels')).toMatchObject({
      status: 'warn',
      detailMsg: msg('doctor.routing.stale', { count: 2, models: 'gemini-4-argon, local/x' }),
    });
    const ok = await checks({ staleSteps: [] });
    expect(ok.get('routing.staleModels')).toMatchObject({ status: 'ok', detailMsg: msg('doctor.routing.ok') });
  });

  it('checks the browser only when the repository uses browser tests', async () => {
    const find = async (browser?: { path?: string }) => (await checks({ browser })).get('browser');
    expect(await find()).toBeUndefined();
    expect(await find({ path: '/x/chrome' })).toMatchObject({ status: 'ok', detailMsg: { code: 'doctor.browser.ready' } });
    expect(await find({})).toMatchObject({ category: 'cli', status: 'warn', fixAction: 'install-browser', detailMsg: { code: 'doctor.browser.missing' } });
  });

  it('places the new checks after the CLI checks and before cli:git', async () => {
    const report = await runDoctor({
      repoPath: repo,
      db,
      homeDir: home,
      hubHome: join(home, '.hub-ia'),
      probe: async (bin) => ({ ok: true, out: `${bin} 2.40.0` }),
      cliTools,
      worktrees: [],
      local: { configured: true, ok: true, models: 1, url: URL, loadedContext: 4096 },
      opencodeInstalled: true,
      staleSteps: [],
    });
    expect(report.checks.map((c) => c.id)).toEqual([
      'cli:claude-code',
      'local:server',
      'local:opencode',
      'local:context',
      'routing:stale',
      'cli:git',
      'quota:statusline',
      'storage:dirs',
      'storage:sqlite',
      'git:repo',
    ]);
  });
});
