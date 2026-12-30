import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { msg, type BrowserCheck, type HubEvent, type ProviderAdapter, type RunInput } from '@hub/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BrowserWindows } from './browser-session';
import { Orchestrator, type OrchestratorConfig } from './orchestrator';
import { roleStats } from './report';
import { coded } from './test-coded-events';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

/** Holds the creation of the worktree, the wait inside startRun, while a test sets it. */
const worktree = vi.hoisted(() => ({ entered: 0, wait: undefined as Promise<void> | undefined }));
vi.mock('./git', async (original) => {
  const real = await original<typeof import('./git')>();
  return {
    ...real,
    ensureTaskWorktree: async (...args: Parameters<typeof real.ensureTaskWorktree>) => {
      if (worktree.wait) {
        worktree.entered++;
        await worktree.wait;
      }
      return real.ensureTaskWorktree(...args);
    },
  };
});
function holdWorktree(): () => void {
  let release!: () => void;
  worktree.entered = 0;
  worktree.wait = new Promise<void>((r) => (release = r));
  return () => {
    worktree.wait = undefined;
    release();
  };
}

let app: Server;
let url: string;
/** Delays the answer of the app under test while a test sets it. */
let answer: Promise<void> | undefined;
let asked = 0;
beforeAll(async () => {
  app = createServer(async (_q, r) => {
    asked++;
    await answer;
    r.end('ok');
  });
  await new Promise<void>((r) => app.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(app.address() as AddressInfo).port}/`;
});
afterAll(() => new Promise((r) => app.close(r)));

class FakeWindows implements BrowserWindows {
  open_ = new Set<string>();
  /** Closed by hand: on macOS the browser outlives its last window, so the endpoint stays. */
  shut = new Set<string>();
  log: string[] = [];
  async open(id: string, u: URL) { this.open_.add(id); this.shut.delete(id); this.log.push(`open ${u.href}`); }
  async isOpen(id: string) { return this.open_.has(id) && !this.shut.has(id); }
  endpoint(id: string) { return this.open_.has(id) ? 'http://127.0.0.1:9' : undefined; }
  async close(id: string) { if (this.open_.delete(id)) this.log.push('close'); }
  closeAll() { this.open_.clear(); }
}

const MODELS = [
  { id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' as const },
  { id: 'claude-sonnet-5-5', label: 'Sonnet', provider: 'claude' as const },
];
const WEB = 'name: Web\nsteps:\n  - { role: tester, model: claude-haiku-5-5, fallback: claude-sonnet-5-5, browser: true }\n';
const RETRY = `name: Retry
steps:
  - { role: implementer, model: claude-haiku-5-5 }
  - { role: tester, model: claude-haiku-5-5, browser: true, onFail: { goto: 1, max: 2 } }
`;

/** `reports`: the checks each browser run leaves, in order; undefined = the agent forgets to report. */
async function setup(yaml: string, reports: (BrowserCheck['result'][] | undefined)[] = [], env: NodeJS.ProcessEnv = {}, cfg: Partial<OrchestratorConfig> = {}) {
  const db = openDb(':memory:');
  const windows = new FakeWindows();
  const runs: RunInput[] = [];
  const base = fakeAdapter('claude', MODELS, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), ...env });
  const adapter: ProviderAdapter = {
    ...base,
    run(input) {
      runs.push(input);
      const results = input.browser ? reports.shift() : undefined;
      if (results) {
        const checks = results.map((result, i) => ({ criterion: `c${i}`, result, note: 'seen' }));
        db.prepare('UPDATE browser_reports SET summary = ?, checks = ? WHERE run_id = ?').run('s', JSON.stringify(checks), input.runId);
      }
      return base.run(input);
    },
  };
  const repo = gitRepo();
  const orch = new Orchestrator({
    watchCity: false, repoPath: repo, db, dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, adapters: [adapter], browser: windows, unsupported: [], ...cfg,
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(coded(e)));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false, browser: { url, hints: 'SECRET-HINT' } });
  await orch.handle({ c: 'flow.save', yaml });
  const task = orch.createTask('Check the page');
  const wf = () => orch.snapshot().workflows!.find((w) => w.taskId === task.id)!;
  const until = async (ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timeout: ${JSON.stringify(wf())}`);
      await new Promise((r) => setTimeout(r, 15));
    }
  };
  const waiting = async () => {
    await until(() => wf()?.browserLogin?.opening === false);
    await orch.idle();
  };
  const ready = () => orch.handle({ c: 'workflow.browserReady', workflowRunId: wf().id! });
  const lastError = () => (events.findLast((e) => e.t === 'error') as Extract<HubEvent, { t: 'error' }> | undefined)?.msg?.code;
  const status = () => orch.snapshot().tasks.find((t) => t.id === task.id)!.status;
  return { repo, orch, db, events, task, wf, runs, windows, waiting, ready, until, lastError, status };
}

describe('browser steps (Fase 27)', () => {
  it("asks agents to write to the person in the app's language, read when each one starts", async () => {
    const s = await setup('name: One\nsteps:\n  - { role: implementer, model: claude-haiku-5-5 }\n');
    await s.orch.handle({ c: 'settings.update', patch: { locale: 'en' } });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'one' });
    await s.until(() => s.wf()?.status === 'done');
    await s.orch.idle();
    expect(s.runs[0]!.systemAppend).toContain('saved decisions in English.');
    await s.orch.handle({ c: 'settings.update', patch: { locale: 'es' } });
    await s.orch.startRun(s.task.id);
    await s.until(() => s.runs.length === 2);
    expect(s.runs[1]!.systemAppend).toContain('saved decisions in Spanish.');
    await s.orch.idle();
    s.orch.close();
  });

  it('starts no agent until the person confirms, not even in automatic flows', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.workflows.apply(s.task.id, 'web', { auto: true });
    await s.waiting();
    expect(s.runs).toHaveLength(0);
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', noteMsg: { code: 'flow.browserLoginWaiting' }, browserLogin: { url, fromRepo: true, hints: 'SECRET-HINT' } });
    for (const c of ['workflow.resume', 'workflow.approve', 'workflow.reject'] as const) {
      await s.orch.handle({ c, taskId: s.task.id, workflowRunId: s.wf().id!, note: 'x' } as never);
      expect(s.lastError()).toBe('flow.browserLoginFirst');
    }
    expect(s.runs).toHaveLength(0);

    await s.ready();
    await s.until(() => s.wf().status === 'done');
    await s.orch.idle();
    expect(s.runs).toHaveLength(1);
    expect(s.runs[0]).toMatchObject({ browser: true });
    expect(`${s.runs[0]!.prompt}${s.runs[0]!.systemAppend}`).toContain(url);
    expect(`${s.runs[0]!.prompt}${s.runs[0]!.systemAppend}`).not.toContain('SECRET-HINT');
    const mcp = JSON.parse(readFileSync(s.runs[0]!.mcpConfigPath!, 'utf8')) as { mcpServers: Record<string, { env?: Record<string, string> }> };
    expect(Object.keys(mcp.mcpServers).sort()).toEqual(['browser', 'context-hub']);
    const dir = mcp.mcpServers['context-hub']!.env!.HUB_BROWSER_DIR!;
    expect(dir).toContain(s.runs[0]!.runId);
    const { args } = mcp.mcpServers.browser as { args: string[] };
    expect(args[args.indexOf('--output-dir') + 1]).toBe(dir);
    expect(args[args.indexOf('--cdp-endpoint') + 1]).toBe('http://127.0.0.1:9');
    expect(s.windows.log.at(-1)).toBe('close');
    s.orch.close();
  });

  it('a double confirmation starts one agent', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await Promise.all([s.ready(), s.ready()]);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(1);
    s.orch.close();
  });

  it('a failed check retries through onFail and asks for confirmation again', async () => {
    const s = await setup(RETRY, [['fail'], ['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'retry', supervised: false });
    await s.waiting();
    await s.ready();
    await s.until(() => s.runs.length === 3);
    await s.waiting();
    expect(s.runs.map((r) => !!r.browser)).toEqual([false, true, false]);
    expect(s.runs[1]!.cwd).toBe(s.runs[0]!.cwd);
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(4);
    s.orch.close();
  });

  it.each([['blocked', ['pass', 'blocked'] as BrowserCheck['result'][]], ['missing', undefined]])('a %s report waits for the person and skips the fallback', async (_n, first) => {
    const s = await setup(WEB, [first, ['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.ready();
    await s.until(() => s.runs.length === 1 && !!s.wf().browserLogin?.reason);
    await s.waiting();
    expect(s.runs).toHaveLength(1);
    expect(s.orch.snapshot().tasks.find((t) => t.id === s.task.id)?.status).toBe('review');
    expect(s.wf().browserLogin?.reasonMsg?.code).toBe(first ? undefined : 'browser.noReport');
    // Reopening keeps what the card says.
    const { reason, reasonMsg } = s.wf().browserLogin!;
    await s.orch.handle({ c: 'workflow.browserOpen', workflowRunId: s.wf().id! });
    await s.waiting();
    expect(s.wf().browserLogin).toMatchObject({ reason, ...(reasonMsg ? { reasonMsg } : {}) });
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs[1]!.prompt).toContain(reason);
    s.orch.close();
  });

  it('cancelling after the retries run out ends the flow and closes its window', async () => {
    const s = await setup(RETRY.replace('max: 2', 'max: 1'), [['fail'], ['fail']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'retry', supervised: false });
    await s.waiting();
    await s.ready();
    await s.until(() => s.runs.length === 3);
    await s.waiting();
    await s.ready();
    await s.until(() => s.wf().status === 'paused' && s.wf().noteMsg?.code === 'flow.failedTimes');
    expect(s.windows.open_.size).toBe(1);
    await s.orch.handle({ c: 'workflow.cancel', taskId: s.task.id });
    expect(s.wf().status).toBe('cancelled');
    expect(s.windows.open_.size).toBe(0);
    s.orch.close();
  });
  it('a provider switch in the middle of the step waits too', async () => {
    // The first agent never ends on its own, so the switch always happens mid-step.
    const s = await setup(WEB, [], { FAKE_CLI_HANG: '1' });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    const started = s.ready();
    await s.until(() => s.runs.length === 1);
    expect(await s.orch.passBaton(s.task.id, 'claude-sonnet-5-5', 'switch')).toBeUndefined();
    await started;
    await s.waiting();
    expect(s.runs).toHaveLength(1);
    s.orch.close();
  });

  it('needs an open window, and opens it again', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    s.windows.open_.clear();
    await s.ready();
    expect(s.lastError()).toBe('flow.browserWindowClosed');
    await s.orch.handle({ c: 'workflow.browserOpen', workflowRunId: s.wf().id! });
    await s.waiting();
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    s.orch.close();
  });

  it('survives a restart in the middle of opening', async () => {
    const s = await setup(WEB, [['pass']]);
    s.windows.open = () => new Promise(() => {}); // Nexo dies here: this never settles.
    void s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.until(() => s.wf()?.browserLogin?.opening === true);
    await s.ready();
    expect(s.lastError()).toBe('flow.browserOpening');
    const engine = s.orch.workflows as unknown as { openingLogin: Set<string> };
    engine.openingLogin.clear(); // what a new process starts with
    expect(s.wf().browserLogin?.opening).toBe(false);
    await s.ready();
    expect(s.lastError()).toBe('flow.browserWindowClosed');
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });

  it('the task address wins; a stopped app pauses without opening anything', async () => {
    const s = await setup(WEB);
    await s.orch.handle({ c: 'task.update', taskId: s.task.id, testUrl: 'http://127.0.0.1:1/' });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.until(() => s.wf().status === 'paused');
    expect(s.wf().noteMsg?.code).toBe('browser.unreachable');
    expect(s.windows.log).toEqual([]);
    await s.orch.handle({ c: 'task.update', taskId: s.task.id, testUrl: url });
    await s.orch.handle({ c: 'workflow.resume', taskId: s.task.id });
    await s.waiting();
    expect(s.wf().browserLogin).toMatchObject({ url, fromRepo: false });
    await s.orch.handle({ c: 'workflow.cancel', taskId: s.task.id });
    expect(s.windows.log.at(-1)).toBe('close');
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });

  it.each(['pause', 'cancel', 'window closed', 'browser closed'] as const)('%s while the worktree is being prepared: no agent', async (how) => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    const release = holdWorktree();
    const ready = s.ready();
    await s.until(() => worktree.entered === 1);
    if (how === 'browser closed') s.windows.open_.clear();
    else if (how === 'window closed') s.windows.shut.add(s.task.id);
    else await s.orch.handle({ c: `workflow.${how}`, taskId: s.task.id });
    release();
    await ready;
    await s.orch.idle();
    expect(s.runs).toHaveLength(0);
    expect(s.orch.snapshot().runs).toHaveLength(0);
    expect(s.wf().status).toBe({ pause: 'paused', cancel: 'cancelled', 'window closed': 'waiting_approval', 'browser closed': 'waiting_approval' }[how]);
    expect(s.lastError()).toBe(how.endsWith('closed') ? 'flow.browserWindowClosed' : undefined);
    if (how !== 'cancel') {
      // Nothing was lost: the person logs in and confirms again.
      if (how === 'pause') await s.orch.handle({ c: 'workflow.resume', taskId: s.task.id });
      else {
        expect(s.status()).toBe('review');
        expect(s.wf().browserLogin).toMatchObject({ url, opening: false });
        await s.orch.handle({ c: 'workflow.browserOpen', workflowRunId: s.wf().id! });
      }
      await s.waiting();
      await s.ready();
      await s.until(() => s.wf().status === 'done');
      expect(s.runs).toHaveLength(1);
    }
    s.orch.close();
  });

  it('a confirmation replaced while the worktree is being prepared starts nothing', async () => {
    const s = await setup(RETRY, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'retry', supervised: false });
    await s.waiting();
    const release = holdWorktree();
    const first = s.ready();
    await s.until(() => worktree.entered === 1);
    expect(await s.orch.passBaton(s.task.id, 'claude-sonnet-5-5')).toBeUndefined();
    expect(s.wf().browserLogin?.opening).toBe(false);
    const second = s.ready();
    await s.until(() => worktree.entered === 2);
    release();
    await Promise.all([first, second]);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs.filter((r) => r.browser).map((r) => r.model)).toEqual(['claude-sonnet-5-5']);
    s.orch.close();
  });

  it('the agent tests the address the person logged in to, even if it changed meanwhile', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.orch.handle({ c: 'task.update', taskId: s.task.id, testUrl: 'http://other.test/' });
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs[0]!.systemAppend).toContain(url);
    expect(s.runs[0]!.systemAppend).not.toContain('other.test');
    expect(s.orch.snapshot().tasks[0]!.browserReport).toMatchObject({ url, fromRepo: true });
    s.orch.close();
  });

  it('a switch countdown that ends during the wait keeps waiting, with the new model', async () => {
    const s = await setup(WEB, [['blocked'], ['pass']], {}, { switchCountdownMs: 30 });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.ready();
    await s.until(() => s.runs.length === 1 && !!s.wf().browserLogin?.reason);
    await s.waiting();
    // Only one provider here: aim the proposal at the step's other model.
    s.orch.workflows.switchTarget = () => ({ provider: 'claude', model: 'claude-sonnet-5-5', label: 'Sonnet' });
    s.orch.proposeSwitch(s.task.id, { provider: 'claude', model: 'claude-haiku-5-5', label: 'Haiku' }, msg('error.raw', { detail: 'x' }));
    await s.until(() => s.events.some((e) => e.t === 'switch.confirmed'));
    await s.orch.idle();
    expect(s.lastError()).toBeUndefined();
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', browserLogin: { reason: 'c0: seen' } });
    expect(s.status()).toBe('review');
    expect(s.runs).toHaveLength(1);
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs[1]!.model).toBe('claude-sonnet-5-5');
    expect(s.runs[1]!.prompt).toContain('c0: seen');
    s.orch.close();
  });

  it('marking the task done during the wait closes the window; the flow can still be reopened', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.orch.handle({ c: 'task.update', taskId: s.task.id, status: 'done' });
    await s.until(() => s.windows.log.at(-1) === 'close');
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', browserLogin: { url } });
    await s.ready();
    expect(s.lastError()).toBe('flow.browserWindowClosed');
    expect(s.runs).toHaveLength(0);
    await s.orch.handle({ c: 'workflow.browserOpen', workflowRunId: s.wf().id! });
    await s.waiting();
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    s.orch.close();
  });

  it('marking the task done never closes the window of a confirmed step', async () => {
    const s = await setup(WEB, [], { FAKE_CLI_HANG: '1' });
    const markDone = () => s.orch.handle({ c: 'task.update', taskId: s.task.id, status: 'done' });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    const release = holdWorktree();
    const ready = s.ready();
    await s.until(() => worktree.entered === 1);
    await markDone(); // Confirmed, its agent about to start.
    release();
    await s.until(() => s.runs.length === 1);
    await markDone(); // Its agent running.
    expect(s.windows.log).not.toContain('close');
    await s.orch.handle({ c: 'workflow.cancel', taskId: s.task.id });
    await ready;
    s.orch.close();
  });

  it('merging the task ends the waiting flow and closes its window', async () => {
    const s = await setup(RETRY, []);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'retry', supervised: false });
    await s.waiting();
    const { cwd } = s.runs[0]!;
    writeFileSync(join(cwd, 'new.txt'), 'x\n');
    await s.orch.handle({ c: 'task.merge', taskId: s.task.id });
    expect(s.lastError()).toBeUndefined();
    expect(s.wf().status).toBe('done');
    expect(s.events.findLast((e) => e.t === 'workflow.updated')).toMatchObject({ workflow: { status: 'done' } });
    expect(s.windows.log.at(-1)).toBe('close');
    expect(s.runs).toHaveLength(1);
    s.orch.close();
  });

  it('a blocked check earns nothing and does not grade the handoff', async () => {
    const s = await setup(RETRY, [['blocked'], ['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'retry', supervised: false });
    await s.waiting();
    await s.ready();
    await s.until(() => s.runs.length === 2 && !!s.wf().browserLogin?.reason);
    await s.waiting();
    const graded = () => (s.db.prepare('SELECT COUNT(*) AS n FROM handoffs WHERE ok IS NOT NULL').get() as { n: number }).n;
    const rewards = () => (s.db.prepare("SELECT COUNT(*) AS n FROM xp_events WHERE kind = 'handoff_ok'").get() as { n: number }).n;
    expect([graded(), rewards(), s.orch.game.stats().greenDays]).toEqual([0, 0, 0]);
    const tester = () => roleStats(s.db, (id) => s.orch.modelRef(id), '2000').find((r) => r.role === 'tester');
    expect(tester()?.runs ?? 0).toBe(0);
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    await s.orch.idle();
    expect([graded(), rewards(), s.orch.game.stats().greenDays]).toEqual([1, 1, 1]);
    expect(tester()).toMatchObject({ runs: 1, firstTryPct: 100 });
    s.orch.close();
  });

  it('a blocked check does not run the project tests', async () => {
    const s = await setup(WEB, [['blocked']]);
    s.orch.routing.updateSettings({ testCommand: 'exit 1' });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.ready();
    await s.until(() => !!s.wf().browserLogin?.reason);
    expect(s.db.prepare('SELECT * FROM test_runs').all()).toEqual([]);
    s.orch.close();
  });

  it('serves only the screenshots the report lists', async () => {
    const s = await setup(WEB, [['pass']]);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    await s.ready();
    await s.until(() => s.wf().status === 'done');
    const { runId, mcpConfigPath } = s.runs[0]!;
    const dir = join(mcpConfigPath!, '..', 'browser');
    mkdirSync(dir, { recursive: true });
    for (const f of ['a.png', 'b.png']) writeFileSync(join(dir, f), f);
    const checks = ['a.png', '../mcp.json', 'gone.png'].map((screenshot) => ({ criterion: 'c', result: 'pass', screenshot }));
    s.db.prepare('UPDATE browser_reports SET checks = ? WHERE run_id = ?').run(JSON.stringify(checks), runId);
    const shot = async (file: string) => {
      await s.orch.handle({ c: 'browser.shot', runId, file });
      return (s.events.findLast((e) => e.t === 'browser.shot') as Extract<HubEvent, { t: 'browser.shot' }>).data;
    };
    expect(await shot('a.png')).toBe(Buffer.from('a.png').toString('base64'));
    for (const f of ['b.png', '../mcp.json', 'gone.png']) expect(await shot(f)).toBeUndefined();
    s.orch.close();
  });

  it("reads only Markdown and images of the task's own folder for the preview", async () => {
    const s = await setup(WEB);
    const wt = join(s.repo, '.hub', 'worktrees', s.task.id);
    mkdirSync(join(wt, 'docs'), { recursive: true });
    writeFileSync(join(s.repo, 'outside.md'), 'secret');
    for (const f of ['docs/plan.md', 'a.PNG', 'empty.md', '.env', 'code.ts']) writeFileSync(join(wt, f), f === 'empty.md' ? '' : f);
    symlinkSync(join(s.repo, 'outside.md'), join(wt, 'link.md'));
    symlinkSync(join(wt, '.env'), join(wt, 'env.md'));
    const read = async (file: string, taskId = s.task.id) => {
      await s.orch.handle({ c: 'task.file', taskId, file });
      return (s.events.findLast((e) => e.t === 'task.file') as Extract<HubEvent, { t: 'task.file' }>).data;
    };
    expect(await read('docs/plan.md')).toBe(Buffer.from('docs/plan.md').toString('base64'));
    expect(await read('a.PNG')).toBe(Buffer.from('a.PNG').toString('base64'));
    expect(await read('empty.md')).toBe('');
    for (const f of ['../../../outside.md', 'link.md', 'env.md', '.env', 'code.ts', 'docs', 'gone.md']) expect(await read(f), f).toBeUndefined();
    expect(await read('outside.md', '../..')).toBeUndefined();
    s.orch.close();
  });

  it('closing the repository closes its windows', async () => {
    const s = await setup(WEB);
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.waiting();
    s.orch.close();
    expect(s.windows.log.at(-1)).toBe('close');
  });

  it.each(['the address is checked', 'the window opens'])('closing the repository while %s leaves no window', async (moment) => {
    const s = await setup(WEB);
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let opening = false;
    if (moment === 'the window opens') {
      const open = s.windows.open.bind(s.windows);
      s.windows.open = async (id, u) => ((opening = true), await held, open(id, u));
    } else answer = held;
    const before = asked;
    const applied = s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    await s.until(() => (moment === 'the window opens' ? opening : asked > before));
    // As the workspace does when it removes a repository.
    s.orch.close();
    s.db.close();
    answer = undefined;
    release();
    await applied; // An unhandled error here would fail the whole file.
    await s.orch.idle();
    expect(s.windows.open_.size).toBe(0);
    expect(s.windows.log).toEqual(moment === 'the window opens' ? [`open ${url}`, 'close'] : []);
    expect(s.runs).toHaveLength(0);
  });

  it('an address with a password is refused without repeating it', async () => {
    const s = await setup(WEB);
    await s.orch.handle({ c: 'task.update', taskId: s.task.id, testUrl: 'http://me:hunter2@a.test/' });
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'web' });
    expect(s.wf().noteMsg).toMatchObject({ code: 'browser.badUrl' });
    expect(JSON.stringify(s.wf())).not.toContain('hunter2');
    expect(s.windows.log).toEqual([]);
    s.orch.close();
  });
});

describe('browser check in Doctor (Fase 27)', () => {
  const report = (s: { events: HubEvent[] }) => s.events.findLast((e) => e.t === 'doctor.report') as Extract<HubEvent, { t: 'doctor.report' }>;
  const notices = (s: { events: HubEvent[] }) => s.events.flatMap((e) => (e.t === 'notice' && e.msg.code?.startsWith('doctor.browser.') ? [e.msg.code] : []));
  /** Never the real download: each call waits until the test settles it. */
  function installer() {
    const calls: { done: () => void; fail: (err: Error) => void }[] = [];
    const installBrowser = () => new Promise<void>((done, fail) => void calls.push({ done, fail }));
    return { calls, installBrowser };
  }
  const press = (s: { orch: Orchestrator }) => s.orch.handle({ c: 'doctor.fix', action: 'install-browser' });

  it('is there when a test address or a saved flow says the repository uses browser tests', async () => {
    const s = await setup('name: Plain\nsteps:\n  - { role: tester, model: claude-haiku-5-5 }\n');
    const has = async () => {
      await s.orch.handle({ c: 'doctor.run' });
      return report(s).report.checks.some((c) => c.code === 'browser');
    };
    expect(await has()).toBe(true);
    s.orch.routing.updateSettings({ browser: {} });
    expect(await has()).toBe(false);
    await s.orch.handle({ c: 'flow.save', yaml: WEB });
    expect(await has()).toBe(true);
  });

  it('reads browser steps from the parsed flows, not the YAML text', async () => {
    const s = await setup('name: Plain\nsteps:\n  - { role: tester, model: claude-haiku-5-5 }\n');
    s.orch.routing.updateSettings({ browser: {} });
    const has = async (step: string) => {
      writeFileSync(join(s.orch.repoPath, '.hub', 'flujos', 'web.yaml'), `name: Web\nsteps:\n${step}`);
      s.orch.library.reload();
      await s.orch.handle({ c: 'doctor.run' });
      return report(s).report.checks.some((c) => c.code === 'browser');
    };
    expect(await has('  # browser: true\n  - { role: tester, model: claude-haiku-5-5 }\n')).toBe(false);
    expect(await has('  - { role: tester, model: claude-haiku-5-5, browser: True }\n')).toBe(true);
  });

  it('downloads once, even when pressed again while it runs, and checks again after', async () => {
    const i = installer();
    const s = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const first = press(s);
    await press(s);
    expect(i.calls).toHaveLength(1);
    expect(report(s)).toBeUndefined();
    i.calls[0]!.done();
    await first;
    expect(notices(s)).toEqual(['doctor.browser.installing', 'doctor.browser.installed']);
    expect(report(s).report.checks.some((c) => c.code === 'browser')).toBe(true);
  });

  it('reports a failed download and lets the person try again', async () => {
    const i = installer();
    const s = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const first = press(s);
    i.calls[0]!.fail(new Error('no network'));
    await first;
    expect(s.events.findLast((e) => e.t === 'error')).toMatchObject({ msg: { code: 'doctor.browser.failed', params: { detail: 'no network' } } });
    expect(notices(s)).toEqual(['doctor.browser.installing']);
    // The report ends the desktop's wait, with the check still there.
    expect(report(s).report.checks.some((c) => c.code === 'browser')).toBe(true);
    const again = press(s);
    expect(i.calls).toHaveLength(2);
    i.calls[1]!.done();
    await again;
  });

  it('keeps only the end of what the installer printed', async () => {
    const i = installer();
    const s = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const detail = async (message: string) => {
      const run = press(s);
      i.calls.at(-1)!.fail(new Error(message));
      await run;
      const error = s.events.findLast((e) => e.t === 'error') as Extract<HubEvent, { t: 'error' }>;
      return error.msg.params;
    };
    expect(await detail('Command failed: /x/node cli.js install chromium\none\ntwo\n\nthree\r\nfour\n')).toEqual({ detail: 'two three four' });
    expect(await detail('Command failed: /x/node cli.js install chromium\n')).toEqual({ detail: 'the installer stopped', detailCode: 'doctor.browser.stopped' });
    expect(String((await detail(`${'x'.repeat(900)}END`))?.detail)).toMatch(/^x{297}END$/);
  });

  it('shows the download error even when checking again fails', async () => {
    const i = installer();
    const s = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    vi.spyOn(s.orch, 'runDoctorDiagnostics').mockRejectedValue(new Error('report broke'));
    const run = press(s);
    i.calls[0]!.fail(new Error('no network'));
    await run;
    expect(s.events.findLast((e) => e.t === 'error')).toMatchObject({ msg: { code: 'doctor.browser.failed', params: { detail: 'no network' } } });
  });

  it('does not check a repository closed during the download', async () => {
    const i = installer();
    const s = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const check = vi.spyOn(s.orch, 'runDoctorDiagnostics');
    const run = press(s);
    s.orch.close();
    i.calls[0]!.done();
    await run;
    expect(check).not.toHaveBeenCalled();
  });

  it('shares one download between repositories', async () => {
    const i = installer();
    const a = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const b = await setup(WEB, [], {}, { installBrowser: i.installBrowser });
    const both = [press(a), press(b)];
    expect(i.calls).toHaveLength(1);
    i.calls[0]!.done();
    await Promise.all(both);
    expect(notices(b)).toEqual(['doctor.browser.installing', 'doctor.browser.installed']);
  });
});
