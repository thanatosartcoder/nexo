import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { msg, type ProviderAdapter, type RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import type { BrowserWindows } from './browser-session';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import type { BrowserHost, EngineHost } from './workflow-engine';

type Outcome = Parameters<Orchestrator['workflows']['onRunFinished']>[1];

const WEB = 'name: Web\nsteps:\n  - { role: tester, model: claude-haiku-5-5, browser: true }\n';
const FALLBACK = WEB.replace('browser: true', 'fallback: claude-sonnet-5-5, browser: true');
const PROMPT = WEB.replace('browser: true', 'prompt: check, browser: true');

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
}

/** The engine with a fake window. Every agent reports a passing check; `outcomes` changes what the engine sees. */
async function setup(yaml = WEB) {
  const runs: RunInput[] = [];
  const models = [
    { id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' as const },
    { id: 'claude-sonnet-5-5', label: 'Sonnet', provider: 'claude' as const },
  ];
  const base = fakeAdapter('claude', models, { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  const db = openDb(':memory:');
  const adapter: ProviderAdapter = {
    ...base,
    run(input) {
      runs.push(input);
      db.prepare('UPDATE browser_reports SET checks = ? WHERE run_id = ?').run(JSON.stringify([{ criterion: 'c1', result: 'pass' }]), input.runId);
      return base.run(input);
    },
  };
  // What the orchestrator asks for directly; the engine's own calls go to `browser` below.
  const windows: BrowserWindows = {
    open: async () => undefined, isOpen: async () => true, endpoint: () => 'http://127.0.0.1:9', close: async () => undefined, closeAll: () => undefined,
  };
  const orch = new Orchestrator({
    watchCity: false, repoPath: gitRepo(), db, dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, adapters: [adapter], browser: windows, unsupported: [],
  });
  const host = (orch.workflows as unknown as { h: EngineHost }).h;
  let open = false;
  const browser: BrowserHost = {
    open: async () => ((open = true), { url: 'http://a.test/', fromRepo: true }),
    isOpen: async () => open,
    close: async () => void (open = false),
  };
  host.browser = browser;
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  await orch.handle({ c: 'flow.save', yaml });
  const task = orch.createTask('Check the page');
  const wf = () => orch.snapshot().workflows!.find((w) => w.taskId === task.id)!;
  const until = async (ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timeout: ${JSON.stringify(wf())}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const status = () => orch.snapshot().tasks.find((t) => t.id === task.id)!.status;
  /** Changes how the engine sees the end of each run, in order. */
  const outcomes = (...list: ((o: Outcome) => Partial<Outcome>)[]) => {
    const real = orch.workflows.onRunFinished.bind(orch.workflows);
    orch.workflows.onRunFinished = (run, o) => real(run, { ...o, ...list.shift()?.(o) });
  };
  return { outcomes, orch, engine: orch.workflows, host, browser, runs, task, wf, until, status, isOpen: () => open };
}

describe('login wait of browser steps (Fase 27)', () => {
  it('runs nothing until the person confirms, and a double click starts one agent', async () => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web', { auto: true });
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', browserLogin: { opening: false, url: 'http://a.test/' } });
    expect(s.status()).toBe('review');
    await expect(s.engine.resume(s.task.id)).rejects.toMatchObject({ msg: { code: 'flow.browserLoginFirst' } });
    await expect(s.engine.approve(id!)).rejects.toMatchObject({ msg: { code: 'flow.browserLoginFirst' } });
    await expect(s.engine.reject(id!, 'x')).rejects.toMatchObject({ msg: { code: 'flow.browserLoginFirst' } });
    await s.engine.resumeWaiting();
    expect(s.runs).toHaveLength(0);

    const clicks = await Promise.allSettled([s.engine.browserReady(id!), s.engine.browserReady(id!)]);
    expect(clicks.map((c) => c.status).sort()).toEqual(['fulfilled', 'rejected']);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(1);
    expect(s.isOpen()).toBe(false);
    s.orch.close();
  });

  it('cancelled while the window opens: closes it and stays cancelled', async () => {
    const s = await setup();
    const g = gate();
    const open = s.browser.open;
    s.browser.open = async (id) => (await g.wait, open(id));
    const applied = s.engine.apply(s.task.id, 'web');
    await s.until(() => s.wf()?.browserLogin?.opening === true);
    await expect(s.engine.browserReady(s.wf().id!)).rejects.toMatchObject({ msg: { code: 'flow.browserOpening' } });
    await s.engine.cancel(s.task.id);
    g.release();
    await applied;
    expect(s.wf().status).toBe('cancelled');
    expect(s.isOpen()).toBe(false);
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });

  it('cancelled while the confirmed window is being checked: no agent', async () => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web');
    const g = gate();
    s.browser.isOpen = async () => (await g.wait, true);
    const ready = s.engine.browserReady(id!);
    await s.engine.cancel(s.task.id);
    g.release();
    await expect(ready).rejects.toMatchObject({ msg: { code: 'flow.notWaitingLogin' } });
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });

  it('a confirmation only starts its own launch, not one it replaced', async () => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web');
    const g = gate();
    let held = false;
    s.host.snapshotWorktree = async () => {
      if (!held) {
        held = true;
        await g.wait;
      }
      return undefined;
    };
    const real = s.host.startRun;
    const launches: string[] = [];
    s.host.startRun = (taskId, opts) => (launches.push(opts.model), real(taskId, opts));
    const ready = s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'running');
    // Another model takes over while the first launch is still being prepared.
    expect(await s.engine.holdForLogin(s.task.id, { model: 'claude-haiku-5-5', note: 'switch' })).toBe(true);
    expect(s.wf().browserLogin).toMatchObject({ opening: false });
    expect(launches).toHaveLength(0);
    // Confirmed again: the first launch wakes up with the flow running on this same step, and still must not start.
    const again = s.engine.browserReady(id!);
    g.release();
    await Promise.all([ready, again]);
    await s.until(() => s.wf().status === 'done');
    expect(launches).toHaveLength(1);
    expect(s.runs[0]!.prompt).toContain('switch');
    s.orch.close();
  });

  it('stops an agent whose flow was paused while it was launching', async () => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web');
    const g = gate();
    const real = s.host.startRun;
    let entered = false;
    s.host.startRun = async (taskId, opts) => ((entered = true), await g.wait, real(taskId, opts));
    const ready = s.engine.browserReady(id!);
    await s.until(() => entered);
    await s.engine.pause(s.task.id);
    await s.engine.resume(s.task.id);
    g.release();
    await ready;
    expect(s.wf().browserLogin).toMatchObject({ opening: false });
    expect(s.host.isRunning(s.task.id)).toBe(false);
    expect(s.status()).toBe('review');
    s.orch.close();
  });

  it('a window that cannot open pauses the flow, and resuming keeps the launch and waits again', async () => {
    const s = await setup();
    const open = s.browser.open;
    s.browser.open = async () => {
      throw new Error('down');
    };
    const { id } = await s.engine.apply(s.task.id, 'web');
    expect(s.wf()).toMatchObject({ status: 'paused' });
    expect(s.wf().browserLogin).toBeUndefined();
    s.browser.open = open;
    await s.engine.resume(s.task.id);
    expect(s.wf().status).toBe('waiting_approval');
    expect(s.runs).toHaveLength(0);
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs[0]!.prompt).not.toContain('Resumed');
    s.orch.close();
  });

  it('a blocked check waits for the person instead of failing or finishing', async () => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web');
    s.outcomes(() => ({ browserBlocked: { reason: 'c1: session expired' } }));
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().browserLogin?.reason === 'c1: session expired' && !s.wf().browserLogin!.opening);
    expect(s.runs).toHaveLength(1);
    expect(s.status()).toBe('review');
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(2);
    expect(s.runs[1]!.prompt).toContain('session expired');
    s.orch.close();
  });

  it('a blocked fallback runs again on the fallback, not on the model that failed', async () => {
    const s = await setup(FALLBACK);
    s.outcomes(() => ({ ok: false, error: 'boom' }), () => ({ browserBlocked: { reason: 'session expired' } }));
    const { id } = await s.engine.apply(s.task.id, 'web');
    const waiting = () => s.wf().browserLogin?.opening === false && !s.host.isRunning(s.task.id);
    for (const n of [1, 2, 3]) {
      await s.until(waiting);
      await s.engine.browserReady(id!);
      await s.until(() => s.runs.length === n);
    }
    await s.until(() => s.wf().status === 'done');
    expect(s.runs.map((r) => r.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5']);
    s.orch.close();
  });

  it('cancelling while the window opens leaves the window of the next flow alone', async () => {
    const s = await setup();
    const g = gate();
    const { open, close } = s.browser;
    // Like the real one: concurrent opens share a launch and a close waits for it.
    s.browser.open = async (id) => (await g.wait, open(id));
    s.browser.close = async (id) => (await g.wait, close(id));
    const first = s.engine.apply(s.task.id, 'web');
    await s.until(() => s.wf()?.browserLogin?.opening === true);
    await s.engine.cancel(s.task.id);
    const second = s.engine.apply(s.task.id, 'web');
    g.release();
    const [, { id }] = await Promise.all([first, second]);
    expect(s.isOpen()).toBe(true);
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'done');
    s.orch.close();
  });

  it.each(['paused', 'cancelled'])('a launch that fails to prepare after the flow was %s changes nothing', async (how) => {
    const s = await setup(PROMPT);
    const { id } = await s.engine.apply(s.task.id, 'web');
    const g = gate();
    let entered = false;
    s.host.resolveStepPrompt = async () => {
      entered = true;
      await g.wait;
      throw new Error('gone');
    };
    const ready = s.engine.browserReady(id!);
    await s.until(() => entered);
    if (how === 'cancelled') await s.engine.cancel(s.task.id);
    else {
      await s.engine.pause(s.task.id);
      await s.engine.resume(s.task.id);
    }
    g.release();
    await ready;
    expect(s.wf().status).toBe(how === 'cancelled' ? 'cancelled' : 'waiting_approval');
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });

  it('a quota pause after confirming keeps the note for the next login', async () => {
    const s = await setup();
    const { routing } = s.host;
    const { hasQuota, block } = routing;
    s.outcomes(() => {
      routing.hasQuota = () => false;
      routing.block = () => ({ reason: msg('error.raw', { detail: 'full' }), until: new Date(Date.now() + 3_600_000).toISOString() }) as never;
      return { browserBlocked: { reason: 'session expired' } };
    });
    const { id } = await s.engine.apply(s.task.id, 'web');
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().browserLogin?.opening === false && s.runs.length === 1);
    await s.engine.browserReady(id!);
    expect(s.wf().noteMsg?.code).toBe('flow.waitingQuota');
    Object.assign(routing, { hasQuota, block });
    await s.engine.resumeWaiting();
    expect(s.wf().browserLogin?.opening).toBe(false);
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(2);
    expect(s.runs[1]!.prompt).toContain('session expired');
    s.orch.close();
  });

  it('reopening keeps the reason on the card, the note and the model', async () => {
    const s = await setup(FALLBACK);
    const { id } = await s.engine.apply(s.task.id, 'web');
    await expect(s.engine.browserOpen('nope')).rejects.toMatchObject({ msg: { code: 'flow.runGone' } });
    s.outcomes(() => ({ ok: false, error: 'boom' }), () => ({ browserBlocked: { reason: 'session expired' } }));
    const waiting = () => s.wf().browserLogin?.opening === false && !s.host.isRunning(s.task.id);
    await s.engine.browserReady(id!);
    await s.until(() => s.runs.length === 1 && waiting());
    await s.engine.browserReady(id!);
    await s.until(() => s.runs.length === 2 && waiting());
    await s.browser.close(s.task.id);

    const g = gate();
    const open = s.browser.open;
    let opens = 0;
    s.browser.open = async (taskId) => (opens++, await g.wait, open(taskId));
    const reopened = s.engine.browserOpen(id!);
    expect(s.wf().browserLogin).toMatchObject({ opening: true, reason: 'session expired' });
    await s.engine.browserOpen(id!); // Already opening: nothing to do.
    g.release();
    await reopened;
    expect(opens).toBe(1);
    expect(s.wf().browserLogin).toMatchObject({ opening: false, reason: 'session expired', url: 'http://a.test/' });
    await s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'done');
    expect(s.runs[2]!.model).toBe('claude-sonnet-5-5');
    expect(s.runs[2]!.prompt).toContain('session expired');
    await expect(s.engine.browserOpen(id!)).rejects.toMatchObject({ msg: { code: 'flow.notWaitingLogin' } });
    s.orch.close();
  });

  it.each([false, true])('cancelled while a reopen fails: closes the window left open (another flow using it: %s)', async (other) => {
    const s = await setup();
    const { id } = await s.engine.apply(s.task.id, 'web');
    const g = gate();
    const open = s.browser.open;
    s.browser.open = async () => {
      await g.wait;
      throw new Error('down');
    };
    const reopened = s.engine.browserOpen(id!);
    await s.engine.cancel(s.task.id);
    s.browser.open = open;
    if (other) await s.engine.apply(s.task.id, 'web');
    expect(s.isOpen()).toBe(true);
    g.release();
    await reopened;
    expect(s.isOpen()).toBe(other);
    expect(s.runs).toHaveLength(0);
    s.orch.close();
  });
});
