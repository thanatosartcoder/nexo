import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openGlobalDb } from '@hub/db';
import { MSG_EN, type HubEvent } from '@hub/shared';
import { PromptLibrary, applyLibraryCommand } from './prompt-library';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { Workspace } from './workspace';

async function openWorkspace() {
  const repoA = gitRepo();
  const repoB = gitRepo();
  const ws = new Workspace({
    initialRepo: repoA,
    globalDb: openGlobalDb(':memory:'),
    contextHubEntry: '/dev/null/context-hub.mjs',
    embedder: new HashEmbedder(),
    adapters: [
      fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' }], {
        FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'),
      }),
    ],
    watchCity: false,
    quotaPollMs: 0,
    prPollMs: 0,
    commitPollMs: 0,
  });
  const events: HubEvent[] = [];
  ws.subscribe((e) => events.push(e));
  await ws.init();
  return { ws, events, repoA, repoB };
}

describe('core messages', () => {
  it('library seed returns a coded notice', () => {
    const lib = new PromptLibrary(openGlobalDb(':memory:'));
    const first = applyLibraryCommand(lib, { c: 'library.seedDefaults' });
    expect(first.notice?.code).toBe('library.templatesAdded');
    expect(first.notice?.message).toMatch(/^Templates added: \d+ rules? and \d+ prompts?\.$/);
    const second = applyLibraryCommand(lib, { c: 'library.seedDefaults' });
    expect(second.notice?.code).toBe('library.templatesPresent');
  });

  it('workspace repo notices carry a known code and the English message', async () => {
    const { ws, events, repoB } = await openWorkspace();
    try {
      await ws.handle({ c: 'workspace.addRepo', path: repoB });
      await ws.handle({ c: 'workspace.removeRepo', path: repoB });
      const coded = events.filter((e) => e.t === 'notice' && e.msg);
      expect(coded.map((e) => (e.t === 'notice' ? e.msg!.code : ''))).toEqual(['workspace.repoAdded', 'workspace.repoRemoved']);
      for (const e of coded) {
        if (e.t !== 'notice') continue;
        expect(Object.keys(MSG_EN)).toContain(e.msg!.code);
        expect(e.message).toBe(e.msg!.message);
      }
    } finally {
      ws.close();
    }
  });

  it('settings.update locale is mirrored by orchestrator.locale()', async () => {
    const { ws, repoA } = await openWorkspace();
    try {
      const orch = ws.orchestratorFor(repoA)!;
      expect(orch.locale()).toBe('es');
      await ws.handle({ c: 'settings.update', patch: { locale: 'en' } });
      expect(orch.locale()).toBe('en');
    } finally {
      ws.close();
    }
  });
});
