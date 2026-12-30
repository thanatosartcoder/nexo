import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import type { HubEvent } from '@hub/shared';
import { expect, it } from 'vitest';
import { runDoctor } from './doctor';
import { Orchestrator } from './orchestrator';
import { unsupportedFeatures } from './platform-features';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

const WINDOWS = unsupportedFeatures('win32');

it('only Windows lacks the stage 2 features', () => {
  expect(WINDOWS).toEqual(['terminal', 'browser', 'claudeQuota']);
  expect(unsupportedFeatures('darwin')).toEqual([]);
  expect(unsupportedFeatures('linux')).toEqual([]);
});

it('says so before a browser flow starts and when the terminal opens', async () => {
  const adapter = fakeAdapter('claude', [{ id: 'claude-haiku-5-5', label: 'Haiku', provider: 'claude' }], { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') });
  const orch = new Orchestrator({
    watchCity: false, repoPath: gitRepo(), db: openDb(':memory:'), dbPath: ':memory:', contextHubEntry: '/dev/null/context-hub.mjs', embedder: new HashEmbedder(),
    quotaPollMs: 0, prPollMs: 0, adapters: [adapter], unsupported: WINDOWS,
  });
  await orch.init();
  const events: HubEvent[] = [];
  orch.subscribe((e) => events.push(e));
  expect(orch.snapshot().unsupported).toEqual(WINDOWS);

  await orch.handle({ c: 'flow.save', yaml: 'name: Web\nsteps:\n  - { role: implementer, model: claude-haiku-5-5 }\n  - { role: tester, model: claude-haiku-5-5, browser: true }\n' });
  const task = orch.createTask('Check the page');
  await expect(orch.workflows.apply(task.id, 'web')).rejects.toMatchObject({ msg: { code: 'platform.unavailable' } });
  expect(orch.snapshot().workflows).toEqual([]);

  await orch.handle({ c: 'shell.open', taskId: task.id, cols: 80, rows: 24 });
  expect(events.some((e) => e.t === 'shell.opened')).toBe(false);
  expect(JSON.stringify(events)).toContain('platform.unavailable');
  orch.close();
});

it('Doctor does not offer a quota monitor that cannot run', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nexo-doctor-'));
  const report = await runDoctor({
    repoPath: home, db: openDb(':memory:'), homeDir: home, worktrees: [], unsupported: WINDOWS,
    cliTools: [{ id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true }],
  });
  const quota = report.checks.find((c) => c.id === 'quota:statusline')!;
  expect(quota).toMatchObject({ status: 'ok', detailMsg: { code: 'platform.unavailable' } });
  expect(quota.fixAction).toBeUndefined();
});
