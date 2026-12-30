import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent, ProviderAdapter, PublishView, RunInput } from '@hub/shared';
import { describe, expect, it } from 'vitest';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fakeGitHub, fixture, repoWithRemote } from './test-helpers';

const MODEL = 'claude-haiku-5-5';
const FLOW = `name: Ship
steps:
  - { role: implementer, model: ${MODEL} }
  - { role: publish, model: ${MODEL} }
`;
const DRAFT = { title: 'Audit owner', body: 'Why', commitMessage: 'feat: audit owner', branch: 'feature/APP-101-owner' };

async function setup(yaml = FLOW, opts: { drafts?: boolean } = {}) {
  const { repo } = repoWithRemote();
  const gh = fakeGitHub();
  const runs: RunInput[] = [];
  const db = openDb(':memory:');
  const base = fakeAdapter('claude', [{ id: MODEL, label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  let orch!: Orchestrator;
  const isPublish = (input: RunInput) => JSON.parse(readFileSync(input.mcpConfigPath!, 'utf8')).mcpServers['context-hub'].env.HUB_PUBLISH === '1';
  const adapter: ProviderAdapter = {
    ...base,
    run(input) {
      runs.push(input);
      if (!isPublish(input)) writeFileSync(join(input.cwd, `work${runs.length}.txt`), 'x\n');
      else if (opts.drafts !== false) orch.store.writePublishDraft(orch.snapshot().tasks[0]!.id, DRAFT, input.model);
      return base.run(input);
    },
  };
  orch = new Orchestrator({
    watchCity: false, repoPath: repo, db, dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, commitPollMs: 0, adapters: [adapter], ghProbe: gh.probe,
  });
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  await orch.init();
  orch.routing.updateSettings({ llmClassifier: false });
  await orch.handle({ c: 'flow.save', yaml });
  const task = orch.createTask('APP-101: Audit owner');
  const wf = () => orch.snapshot().workflows!.find((w) => w.taskId === task.id)!;
  const until = async (ok: () => boolean) => {
    const end = Date.now() + 8_000;
    while (!ok()) {
      if (Date.now() > end) throw new Error(`timeout: ${JSON.stringify(wf())}`);
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  const publish = async () => {
    await orch.handle({ c: 'publish.open', taskId: task.id });
    const v = (events.filter((e) => e.t === 'publish.view').at(-1) as { view?: PublishView }).view!;
    await orch.handle({ c: 'publish.send', taskId: task.id, input: { ...v.draft, base: v.base, include: v.uncommitted.filter((f) => f.include).map((f) => f.path) } });
    return v;
  };
  const status = () => orch.snapshot().tasks[0]!.status;
  return { orch, gh, runs, task, wf, until, publish, status };
}

describe('publish step', () => {
  it('a supervised flow stops once, at the card, and ends when the PR is on GitHub', async () => {
    const s = await setup();
    await s.orch.handle({ c: 'flow.apply', taskId: s.task.id, slug: 'ship' });
    await s.until(() => s.wf().publish === true);
    expect(s.runs).toHaveLength(2);
    expect(s.wf()).toMatchObject({ status: 'waiting_approval', step: 1, noteMsg: { code: 'flow.publishWaiting' } });
    expect(s.wf().checkpoint).toBeUndefined();
    expect(s.status()).toBe('review');
    expect(s.gh.prs).toHaveLength(0);

    expect((await s.publish()).draft).toEqual(DRAFT);
    expect(s.gh.prs[0]).toMatchObject({ head: DRAFT.branch, draft: true });
    expect(s.wf().status).toBe('done');
    expect(s.status()).toBe('review');
    s.orch.close();
  });

  it('an automatic flow also waits for the person', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.workflows.resumeWaiting();
    expect(s.gh.prs).toHaveLength(0);
    s.orch.close();
  });

  it('only the card gets past the step', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    const id = s.wf().id!;
    const first = { msg: { code: 'flow.publishFirst' } };
    await expect(s.orch.workflows.approve(id)).rejects.toMatchObject(first);
    await expect(s.orch.workflows.reject(id, 'x')).rejects.toMatchObject(first);
    await expect(s.orch.workflows.resume(s.task.id)).rejects.toMatchObject(first);
    s.orch.close();
  });

  it('goes on with the steps after it', async () => {
    const s = await setup(`${FLOW}  - { role: docs, model: ${MODEL} }\n`);
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.publish();
    await s.until(() => s.wf().status === 'done');
    expect(s.runs).toHaveLength(3);
    s.orch.close();
  });

  it('without a draft from the agent, Nexo prepares a basic one', async () => {
    const s = await setup(FLOW, { drafts: false });
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    expect((await s.publish()).draft.branch).toBe('feature/APP-101-audit-owner');
    s.orch.close();
  });

  it('sends a hook error to the step agent and comes back to the card', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.workflows.fixPublish(s.task.id, 'lint: bad thing');
    await s.until(() => s.runs.length === 3 && s.wf().publish === true);
    expect(s.runs[2]!.prompt).toContain('lint: bad thing');
    s.orch.close();
  });

  it('paused while the draft was being written: resuming drafts again instead of skipping the step', async () => {
    const s = await setup();
    const real = s.orch.workflows.onRunFinished.bind(s.orch.workflows);
    s.orch.workflows.onRunFinished = (run, o) => {
      if (s.runs.length === 2) s.orch['repo'].updateWorkflowRun(s.wf().id!, { status: 'paused', noteMsg: { code: 'flow.pausedByUser', message: 'Paused by the user.' } });
      return real(run, o);
    };
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().status === 'paused' && s.status() !== 'running');
    expect(s.wf().step).toBe(1);
    s.orch.workflows.onRunFinished = real;
    await s.orch.workflows.resume(s.task.id);
    await s.until(() => s.wf().publish === true);
    s.orch.close();
  });

  it('discarding cancels the flow and keeps the work in review', async () => {
    const s = await setup();
    await s.orch.workflows.apply(s.task.id, 'ship', { auto: true });
    await s.until(() => s.wf().publish === true);
    await s.orch.handle({ c: 'publish.discard', taskId: s.task.id });
    expect(s.wf().status).toBe('cancelled');
    expect(s.status()).toBe('review');
    s.orch.close();
  });
});
