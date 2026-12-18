import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openGlobalDb } from '@hub/db';
import { MSG_EN, errorEvent, msg, noticeEvent, type HubEvent, type Msg } from '@hub/shared';
import { PromptLibrary, applyLibraryCommand } from './prompt-library';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';
import { codedTextProblems, coded } from './test-coded-events';
import { Workspace } from './workspace';

describe('text events carry only a coded msg', () => {
  it('accepts notice, error and PR results built with a known code', () => {
    const m = msg('memory.noteSaved');
    for (const e of [
      noticeEvent('info', m),
      errorEvent(new Error('boom')),
      { t: 'pr.actionResult', action: 'merge', number: 1, ok: true, msg: m },
      { t: 'pr.detailError', number: 1, msg: m },
    ] as HubEvent[])
      expect(codedTextProblems(e)).toEqual([]);
  });
  it('flags a missing msg, an unknown code and a legacy message field', () => {
    const legacy = { t: 'notice', tone: 'info', message: 'Hola', msg: msg('memory.noteSaved') } as unknown as HubEvent;
    const bare = { t: 'error', message: 'Hola' } as unknown as HubEvent;
    const unknown = { t: 'error', msg: { code: 'nope', message: 'x' } as unknown as Msg } as HubEvent;
    expect(codedTextProblems(legacy)).toEqual(['notice: legacy message field']);
    expect(codedTextProblems(bare)).toEqual(['error: no msg', 'error: legacy message field']);
    expect(codedTextProblems(unknown)).toEqual(['error: unknown code nope']);
  });
});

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
  ws.subscribe((e) => events.push(coded(e)));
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
      const notices = events.filter((e) => e.t === 'notice');
      expect(notices.map((e) => (e.t === 'notice' ? e.msg.code : ''))).toEqual(['workspace.repoAdded', 'workspace.repoRemoved']);
      for (const e of notices) {
        if (e.t !== 'notice') continue;
        expect(Object.keys(MSG_EN)).toContain(e.msg.code);
        expect(e.msg.message).toBe(msg(e.msg.code, e.msg.params).message);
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

  it('orchestrator notices carry code, params and the English message', async () => {
    const { ws, events, repoA } = await openWorkspace();
    try {
      const orch = ws.orchestratorFor(repoA)!;
      await orch.handle({ c: 'memory.createNote', title: 'Idea', body: 'Cache sessions in Redis.' });
      const e = events.findLast((x) => x.t === 'notice' && x.msg?.code === 'memory.noteSaved');
      expect(e).toBeDefined();
      if (e?.t !== 'notice') return;
      expect(e.msg.message).toBe(MSG_EN['memory.noteSaved']);
      expect(e).not.toHaveProperty('message');
      expect(e.repo).toBeUndefined();
    } finally {
      ws.close();
    }
  });

  it('notices from an inactive repo keep their code and gain the repo name', async () => {
    const { ws, events, repoA, repoB } = await openWorkspace();
    try {
      await ws.handle({ c: 'workspace.addRepo', path: repoB }); // repoB becomes active
      events.length = 0;
      await ws.orchestratorFor(repoA)!.handle({ c: 'memory.createNote', title: 'Idea', body: 'Cache sessions in Redis.' });
      const e = events.find((x) => x.t === 'notice' && x.msg?.code === 'memory.noteSaved');
      expect(e).toBeDefined();
      if (e?.t !== 'notice') return;
      expect(e.repo).toBeTruthy();
      expect(e).not.toHaveProperty('message');
      expect(e.msg.message).toBe(MSG_EN['memory.noteSaved']);
    } finally {
      ws.close();
    }
  });
});
