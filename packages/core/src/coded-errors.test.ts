import { coded } from './test-coded-events';
import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { HubError, MSG_EN, formatMessage, msg, type HubEvent, type Msg, type MsgCode } from '@hub/shared';
import { AGENT } from './agent-text';
import { Orchestrator } from './orchestrator';
import { MergeConflictError, mergeFailure } from './git';
import { PrPanelService, classifyGhError, type GhProbe } from './pr-panel';
import { prTaskDescription } from './pull-requests';
import { levelReasons } from './repo';
import { inferTaskModule } from './task-module';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { importTicket } from './ticket-import';
import { TASK_TEXT } from './task-text';

const CLAUDE = [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' as const }];
const GEMINI = [{ id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' as const }];
const QUICK = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_APPEND: 'src/a.ts' };

/** A coded message whose English text is exactly its MSG_EN template. */
function expectCoded(m: Msg | undefined, code: MsgCode, params?: Record<string, string | number>) {
  expect(m?.code).toBe(code);
  if (params) expect(m?.params).toMatchObject(params);
  expect(m?.message).toBe(formatMessage(MSG_EN[code], m?.params, 'en'));
}

async function rejection(p: Promise<unknown> | (() => unknown)): Promise<HubError> {
  try {
    await (typeof p === 'function' ? p() : p);
  } catch (err) {
    expect(err).toBeInstanceOf(HubError);
    return err as HubError;
  }
  throw new Error('expected a HubError');
}

async function setup(opts: { llmClassifier?: boolean } = {}) {
  const orch = new Orchestrator({
    watchCity: false,
    repoPath: gitRepo(),
    db: openDb(':memory:'),
    dbPath: ':memory:',
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    switchCountdownMs: 60_000,
    quotaPollMs: 0,
    adapters: [fakeAdapter('claude', CLAUDE, QUICK), fakeAdapter('gemini', GEMINI, QUICK)],
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: opts.llmClassifier ?? false });
  return { orch, events };
}

describe('ticket import errors (Fase 18)', () => {
  const opts = { repoPath: '/tmp', branches: ['feature/APP-7-x'] };
  const http = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });

  it('codes every expected failure', async () => {
    expectCoded((await rejection(importTicket('hola', opts))).msg, 'ticket.badReference');
    expectCoded((await rejection(importTicket('https://acme.atlassian.net/browse/APP-1', opts))).msg, 'ticket.needsSettings', {
      service: 'jira',
      key: 'APP-1',
    });
    expectCoded((await rejection(importTicket('https://linear.app/acme/issue/APP-7', opts))).msg, 'ticket.needsSettingsBranch', {
      service: 'linear',
      key: 'APP-7',
      branch: 'feature/APP-7-x',
    });
    const jira = { jira: { email: 'a@b.c', apiToken: 't' } };
    expectCoded((await rejection(importTicket('https://acme.atlassian.net/browse/APP-1', { ...opts, integrations: jira, fetchFn: http(403) }))).msg, 'ticket.jiraHttp', {
      status: 403,
      key: 'APP-1',
    });
    const linear = { linear: { apiKey: 'k' } };
    expectCoded((await rejection(importTicket('https://linear.app/acme/issue/APP-2', { ...opts, integrations: linear, fetchFn: http(500) }))).msg, 'ticket.linearHttp', {
      status: 500,
    });
    expectCoded(
      (await rejection(importTicket('https://linear.app/acme/issue/APP-2', { ...opts, integrations: linear, fetchFn: http(200, { data: {} }) }))).msg,
      'ticket.linearNotFound',
      { key: 'APP-2' },
    );
    const gh = await rejection(importTicket('#42', { ...opts, ghBin: '/nonexistent/gh' }));
    expectCoded(gh.msg, 'ticket.ghFailed', { key: '#42' });
  });

  it('writes the source line of the description in the UI language', async () => {
    const ok = http(200, { identifier: 'APP-2', data: { issue: { identifier: 'APP-2', title: 'T', url: 'https://linear.app/x' } } });
    const linear = { linear: { apiKey: 'k' } };
    const es = await importTicket('https://linear.app/acme/issue/APP-2', { ...opts, integrations: linear, fetchFn: ok });
    expect(es.description).toBe('Origen: https://linear.app/x');
    const en = await importTicket('https://linear.app/acme/issue/APP-2', { ...opts, integrations: linear, fetchFn: ok, locale: 'en' });
    expect(en.description).toBe('Source: https://linear.app/x');
  });

  it('sends the code with the ticket.imported event', async () => {
    const { orch, events } = await setup();
    await orch.handle({ c: 'ticket.import', input: 'https://acme.atlassian.net/browse/APP-1' });
    const e = events.find((x) => x.t === 'ticket.imported') as Extract<HubEvent, { t: 'ticket.imported' }>;
    expectCoded(e.errorMsg, 'ticket.needsSettings', { service: 'jira' });
    expect(e.error).toBe(e.errorMsg!.message);
    orch.close();
  });
});

describe('PR panel errors (Fase 18)', () => {
  it('classifies gh failures with codes; unknown output stays raw', () => {
    expectCoded(classifyGhError('spawn gh ENOENT').msg, 'pr.noGh');
    expectCoded(classifyGhError('HTTP 401: Bad credentials').msg, 'pr.noAuth');
    expectCoded(classifyGhError('no git remotes found').msg, 'pr.noRemote');
    expectCoded(classifyGhError('').msg, 'pr.ghFailed');
    expect(classifyGhError('GraphQL: API rate limit exceeded').msg).toEqual({
      code: 'error.raw',
      params: { detail: 'GraphQL: API rate limit exceeded' },
      message: 'GraphQL: API rate limit exceeded',
    });
  });

  it('throws HubError for invalid input and gh failures', async () => {
    const failing: GhProbe = async () => ({ ok: false, stdout: '', stderr: 'gh auth login required' });
    const panel = new PrPanelService('/tmp', 'gh', failing);
    expectCoded((await rejection(panel.detail(0))).msg, 'pr.invalidNumber');
    expectCoded((await rejection(panel.checkLog('abc'))).msg, 'pr.invalidRunId');
    expectCoded((await rejection(panel.comment(3, '  '))).msg, 'pr.emptyComment');
    expectCoded((await rejection(panel.create({ title: ' ', head: 'x' }))).msg, 'pr.titleRequired');
    expectCoded((await rejection(panel.create({ title: 'T', head: ' ' }))).msg, 'pr.headRequired');
    expectCoded((await rejection(panel.merge(3, 'squash'))).msg, 'pr.noAuth');
    const garbage: GhProbe = async () => ({ ok: true, stdout: 'nope', stderr: '' });
    const list = await new PrPanelService('/tmp', 'gh', garbage).list();
    expectCoded(list.error?.msg, 'pr.badListResponse');
    expectCoded((await rejection(new PrPanelService('/tmp', 'gh', garbage).detail(9))).msg, 'pr.badDetailResponse', { number: 9 });
  });
});

describe('quota and router reasons (Fase 18)', () => {
  it('codes why a provider is blocked', async () => {
    const { orch } = await setup();
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 99 });
    const block = orch.routing.block('gemini');
    expectCoded(block?.reason, 'quota.reason.session');
    orch.close();
  });

  it('codes the switch reason and the no-provider error', async () => {
    const { orch, events } = await setup();
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.startRun(t.id);
    await orch.handle({ c: 'dev.simulateQuota', provider: 'gemini', pct: 95 });
    const proposed = events.find((e) => e.t === 'switch.proposed') as Extract<HubEvent, { t: 'switch.proposed' }>;
    expectCoded(proposed.reasonMsg, 'quota.switch.sessionAt', { model: 'Gemini 4 Neon', pct: 95 });
    expect(proposed.reason).toBe('Gemini 4 Neon is at 95 % of its session.');
    await orch.handle({ c: 'switch.cancel', taskId: t.id });

    // Both providers out: the error nests the reason.
    await orch.handle({ c: 'dev.simulateQuota', provider: 'claude', pct: 100 });
    orch.proposeSwitch(t.id, orch.snapshot().runs[0]!.model, 'x');
    const err = events.findLast((e) => e.t === 'error') as Extract<HubEvent, { t: 'error' }>;
    expect(err.msg?.code).toBe('quota.noProvider');
    for (const r of orch.snapshot().runs) if (r.status === 'running') await orch.handle({ c: 'run.cancel', runId: r.id });
    orch.close();
  });

  it('stores coded heuristic reasons on the task', async () => {
    // With the LLM classifier on and no model answering, it falls back to the heuristic and emits task.classified.
    const { orch, events } = await setup({ llmClassifier: true });
    const t = orch.createTask('Exportar reportes a CSV');
    await orch.idle();
    const task = orch.snapshot().tasks.find((x) => x.id === t.id)!;
    expect(task.reasons).toEqual(['regular feature']);
    expectCoded(task.reasonMsgs?.[0], 'router.reason.regular');
    const classified = events.find((e) => e.t === 'task.classified') as Extract<HubEvent, { t: 'task.classified' }> | undefined;
    expect(classified).toBeDefined();
    expect(classified!.reasonMsgs?.[0]?.code).toBe('router.reason.regular');
    orch.close();
  });
});

describe('expected core errors (Fase 18)', () => {
  it('throws HubError with a code for what the person can trigger', async () => {
    const { orch, events } = await setup();
    expectCoded((await rejection(orch.startRun('nope'))).msg, 'flow.taskNotFound', { taskId: 'nope' });
    const lastError = () => (events.findLast((e) => e.t === 'error') as Extract<HubEvent, { t: 'error' }>).msg;
    await orch.handle({ c: 'task.merge', taskId: 'nope' });
    expectCoded(lastError(), 'flow.taskNotFound', { taskId: 'nope' });
    const t = orch.createTask('Algo');
    await orch.handle({ c: 'task.merge', taskId: t.id });
    expectCoded(lastError(), 'git.noWorktreeToMerge');
    orch.close();
  });
});

describe('merge failures (Fase 18)', () => {
  it('codes conflicts and generic failures; git stderr stays raw in detail', () => {
    const c = new MergeConflictError('main', ['a.ts', 'b.ts']);
    expectCoded(c.msg, 'git.mergeConflicts', { target: 'main', files: 'a.ts, b.ts' });
    expect(c.message).toBe('Could not merge: conflicts in a.ts, b.ts. Your branch main was left as it was.');
    expectCoded(mergeFailure(new Error('fatal: refusing to merge\nmore'), 'main').msg, 'git.mergeFailed', { detail: 'fatal: refusing to merge', target: 'main' });
    expectCoded(mergeFailure(new Error(''), 'main').msg, 'git.mergeFailedGeneric', { target: 'main' });
  });
});

describe('Nexo text for agents and task data (Fase 18)', () => {
  it('has English fallbacks for step failures', () => {
    expect(AGENT.stepFailedFallback).toBe('The step reported a failure.');
    expect(AGENT.projectTestsFailed).toBe('The project tests failed.');
  });

  it('writes PR and CI task data in the UI language', () => {
    const pr = { number: 7, title: 'T', url: 'https://x/pull/7', headRefName: 'feat', headRefOid: 'abc', baseRefName: 'main', isDraft: false, author: { login: 'ana' } };
    expect(prTaskDescription(pr)).toContain('Pull request #7 de @ana: main ← feat.');
    const en = prTaskDescription(pr, undefined, 'en');
    expect(en).toContain('Pull request #7 by @ana: main ← feat.');
    expect(en).toContain("This task's worktree is the PR's code.");
    expect(en).not.toMatch(/[áéíóúñ]/);
    expect(TASK_TEXT.en.ciTitle('Tests', 'main')).toBe('CI failed: Tests on main');
    expect(TASK_TEXT.es.ciTitle('Tests', 'main')).toBe('CI falló: Tests en main');
    expect(TASK_TEXT.en.commitTitle('abc1234', '')).toBe('Commit abc1234: no message');
  });
});

describe('levelReasons (Fase 18)', () => {
  it('reads legacy labels, coded reasons, and ignores mixed or malformed rows', () => {
    expect(levelReasons(null)).toEqual({});
    expect(levelReasons(JSON.stringify(['feature normal', 'toca auth']))).toEqual({ reasons: ['feature normal', 'toca auth'] });
    const coded = [msg('router.reason.regular'), msg('router.reason.files', { count: 6 })];
    expect(levelReasons(JSON.stringify(coded))).toEqual({ reasons: ['regular feature', 'mentions 6 files'], reasonMsgs: coded });
    // Mixed: only the plain labels survive, no reasonMsgs.
    expect(levelReasons(JSON.stringify(['a', msg('router.reason.long'), 3]))).toEqual({ reasons: ['a'] });
    expect(levelReasons('{not json')).toEqual({});
    expect(levelReasons(JSON.stringify({ a: 1 }))).toEqual({});
  });
});

describe('inferTaskModule (Fase 18)', () => {
  it('reads the module line in either UI language', () => {
    const modules = ['desktop', 'core'];
    expect(inferTaskModule('Fix\nMódulo: desktop/X', modules, () => undefined)).toBe('desktop');
    expect(inferTaskModule('Fix\nModule: core\nPaths: packages/core', modules, () => undefined)).toBe('core');
  });
});
