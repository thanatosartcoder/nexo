import { execFileSync } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, PublishInput, PublishView, RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { ensureTaskWorktree } from './git';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fakeGitHub, fixture, repoWithRemote } from './test-helpers';

async function setup() {
  const { repo, remote } = repoWithRemote();
  const gh = fakeGitHub();
  const runs: RunInput[] = [];
  const base = fakeAdapter('claude', [{ id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  const adapter: ProviderAdapter = { ...base, run: (input) => (runs.push(input), base.run(input)) };
  const orch = new Orchestrator({
    watchCity: false, repoPath: repo, db: openDb(':memory:'), dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(), quotaPollMs: 0, prPollMs: 0, commitPollMs: 0, adapters: [adapter], ghProbe: gh.probe,
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  const task = orch.createTask('APP-101: Audit owner');
  const path = await ensureTaskWorktree(repo, task.id);
  const g = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
  const view = (): PublishView => {
    const e = events.filter((x) => x.t === 'publish.view').at(-1) as Extract<HubEvent, { t: 'publish.view' }> | undefined;
    if (!e?.view) throw new Error(`no card: ${JSON.stringify(e?.error)}`);
    return e.view;
  };
  const open = async (b?: string) => (await orch.handle({ c: 'publish.open', taskId: task.id, ...(b ? { base: b } : {}) }), view());
  const inputOf = (v: PublishView, patch: Partial<PublishInput> = {}): PublishInput => ({
    ...v.draft, base: v.base, include: v.uncommitted.filter((f) => f.include).map((f) => f.path), ...(v.existingPr ? { expectedPr: v.existingPr.number } : {}), ...patch,
  });
  const send = async (patch: Partial<PublishInput> = {}) => orch.handle({ c: 'publish.send', taskId: task.id, input: inputOf(view(), patch) });
  const hook = (body: string) => {
    const file = join(repo, '.git', 'hooks', 'pre-commit');
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  return { repo, remote, gh, runs, orch, events, task, path, g, view, open, send, hook };
}

describe('PublishService', () => {
  it('builds the card without an agent: ticket, target, files and secrets left out', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    const v = await s.open();
    expect(v).toMatchObject({ base: 'main', defaultBranch: 'main', ticket: 'APP-101', phase: 'idle', committedTotal: 0, draft: { title: 'APP-101: Audit owner', branch: 'feature/APP-101-audit-owner' } });
    expect(v.uncommitted).toEqual([{ path: '.env', status: 'added', sensitive: true, include: false }, { path: 'a.txt', status: 'added', include: true }]);
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('commits, pushes and opens a draft PR linked to the task', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    await s.open();
    await s.send({ title: 'Audit owner', commitMessage: 'feat: audit owner' });
    expect(s.gh.prs).toEqual([{ number: 40, head: 'feature/APP-101-audit-owner', title: 'Audit owner', body: '', base: 'main', draft: true }]);
    expect(s.g(s.remote, 'log', '-1', '--format=%s', 'feature/APP-101-audit-owner')).toBe('feat: audit owner');
    expect(s.g(s.path, 'status', '--porcelain')).toBe('?? .env');
    expect(s.events).toContainEqual({ t: 'publish.done', taskId: s.task.id, number: 40, url: 'https://github.com/acme/app/pull/40' });
    expect(s.orch['repo'].prForTask(s.task.id)?.number).toBe(40);

    // Later work on the same task updates that PR.
    writeFileSync(join(s.path, 'b.txt'), 'x\n');
    expect((await s.open()).existingPr?.number).toBe(40);
    await s.send({ title: 'Audit owner v2' });
    expect(s.gh.prs).toHaveLength(1);
    expect(s.gh.prs[0]!.title).toBe('Audit owner v2');
    s.orch.close();
  });

  it('a red pre-commit pushes nothing, and its output goes to an agent', async () => {
    const s = await setup();
    s.hook('echo "lint: bad thing"; exit 1');
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send();
    expect(s.view().failure).toMatchObject({ phase: 'committing', fixable: true, msg: { code: 'publish.commitFailed' }, output: 'lint: bad thing' });
    expect(s.g(s.remote, 'branch', '--list', 'feature/*')).toBe('');
    await s.orch.handle({ c: 'publish.fix', taskId: s.task.id });
    await s.orch.idle();
    expect(s.runs[0]!.prompt).toContain('lint: bad thing');
    expect((await s.open()).failure).toBeUndefined();
    s.orch.close();
  });

  it('GitHub down keeps the draft, and the retry does not commit twice', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    s.gh.noDrafts = true;
    await s.send({ title: 'Mine' });
    expect(s.view().failure).toMatchObject({ phase: 'opening', fixable: false, msg: { code: 'publish.noDrafts' } });
    expect(s.view().draft.title).toBe('Mine');
    s.gh.noDrafts = false;
    s.gh.down = true;
    await s.send();
    expect(s.view().failure?.phase).toBe('checking');
    expect(s.view().githubError).toBeDefined();
    s.gh.down = false;
    await s.open();
    await s.send();
    expect(s.gh.prs).toHaveLength(1);
    expect(s.g(s.path, 'rev-list', '--count', 'origin/main..HEAD')).toBe('1');
    s.orch.close();
  });

  it('refuses the target, protected and malformed branches before touching anything', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    for (const [branch, code] of [['main', 'publish.isBase'], ['staging', 'publish.protected'], ['+x', 'publish.badBranch'], [' ', 'publish.emptyFields']] as const) {
      await s.send({ branch });
      expect(s.view().failure?.msg.code).toBe(code);
    }
    expect(s.g(s.path, 'rev-list', '--count', 'origin/main..HEAD')).toBe('0');
    s.orch.close();
  });

  it('a malformed target does not lose the card', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send({ base: '--x', title: 'Mine' });
    expect(s.view()).toMatchObject({ base: '--x', draft: { title: 'Mine' }, failure: { msg: { code: 'publish.badBranch' } } });
    s.orch.close();
  });

  it('stops when the branch has a PR the card did not show', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    s.gh.prs.push({ number: 9, head: 'feature/APP-101-audit-owner', title: 'Someone', body: '', base: 'main', draft: false });
    await s.send();
    expect(s.view()).toMatchObject({ failure: { msg: { code: 'publish.prChanged' } }, existingPr: { number: 9 } });
    expect(s.gh.prs[0]!.title).toBe('Someone');
    s.orch.close();
  });

  it('nothing chosen and nothing committed is not a publication', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    await s.send({ include: [] });
    expect(s.view().failure?.msg.code).toBe('publish.nothing');
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('while it publishes, a second click, an agent, a merge and a discard wait', async () => {
    const s = await setup();
    s.hook('sleep 1');
    writeFileSync(join(s.path, 'a.txt'), 'x\n');
    await s.open();
    const first = s.send();
    await expect(s.orch.startRun(s.task.id)).rejects.toMatchObject({ msg: { code: 'publish.busy' } });
    for (const c of ['task.merge', 'task.discard'] as const) {
      await s.orch.handle({ c, taskId: s.task.id });
      expect(s.events.filter((e) => e.t === 'error').at(-1)).toMatchObject({ msg: { code: 'publish.busy' } });
    }
    await s.send();
    await first;
    expect(s.gh.prs).toHaveLength(1);
    s.orch.close();
  });

  it('has no card without a worktree', async () => {
    const s = await setup();
    const other = s.orch.createTask('No work yet');
    await s.orch.handle({ c: 'publish.open', taskId: other.id });
    expect(s.events.at(-1)).toMatchObject({ t: 'publish.view', taskId: other.id, error: { code: 'publish.noWorktree' } });
    s.orch.close();
  });
});
