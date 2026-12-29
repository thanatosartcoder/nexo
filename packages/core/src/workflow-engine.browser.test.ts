import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import type { BrowserHost, EngineHost } from './workflow-engine';

const WEB = 'name: Web\nsteps:\n  - { role: tester, model: claude-haiku-5-5, browser: true }\n';

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((r) => (release = r));
  return { wait, release };
}

/** The engine with a fake window; the real one is wired in the orchestrator. */
async function setup() {
  const runs: RunInput[] = [];
  const base = fakeAdapter('claude', [{ id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  const orch = new Orchestrator({
    watchCity: false, repoPath: gitRepo(), db: openDb(':memory:'), dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, adapters: [{ ...base, run: (input) => (runs.push(input), base.run(input)) }],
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
  await orch.handle({ c: 'flow.save', yaml: WEB });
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
  return { orch, engine: orch.workflows, host, browser, runs, task, wf, until, status, isOpen: () => open };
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
    s.host.startRun = async (taskId, opts) => (await g.wait, real(taskId, opts));
    const ready = s.engine.browserReady(id!);
    await s.until(() => s.wf().status === 'running');
    await new Promise((r) => setTimeout(r, 100));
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
    const finished = s.engine.onRunFinished.bind(s.engine);
    let first = true;
    s.engine.onRunFinished = (run, outcome) => {
      const browserBlocked = first ? 'c1: session expired' : undefined;
      first = false;
      return finished(run, { ...outcome, browserBlocked });
    };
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
});
