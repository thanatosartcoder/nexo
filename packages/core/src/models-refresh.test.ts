import { describe, expect, it } from 'vitest';
import { HashEmbedder } from '@hub/context-hub';
import { openDb } from '@hub/db';
import { Orchestrator } from './orchestrator';
import { fakeAdapter, fixture, gitRepo } from './test-helpers';

describe('models.refresh', () => {
  it('clears the model cache of adapters that have one, then reloads the catalog', async () => {
    const env = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };
    let cleared = 0;
    let listed = 0;
    const withCache = {
      ...fakeAdapter('gemini', [{ id: 'gemini-4-neon', label: 'Gemini Neon', provider: 'gemini' }], env),
      clearModelCache: () => void cleared++,
      listModels: async () => (listed++, [{ id: 'gemini-4-neon', label: 'Gemini Neon', provider: 'gemini' as const }]),
    };
    const plain = fakeAdapter('claude', [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' }], env);
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: gitRepo(),
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      adapters: [plain, withCache],
    });
    await orch.init();
    const before = listed;
    await orch.handle({ c: 'models.refresh' });
    expect(cleared).toBe(1);
    expect(listed).toBe(before + 1);
  });

  it('an older reload that finishes late never overwrites a newer catalog', async () => {
    const env = { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl') };
    let release: () => void = () => undefined;
    let calls = 0;
    const slowFirst = {
      ...fakeAdapter('gemini', [], env),
      listModels: async () => {
        const n = ++calls;
        // Call 1 is init(); call 2 is the slow, older reload; call 3 the newer one.
        if (n === 2) await new Promise<void>((r) => (release = r));
        return n === 2 ? [{ id: 'gemini-old', label: 'Old', provider: 'gemini' as const }] : [{ id: 'gemini-new', label: 'New', provider: 'gemini' as const }];
      },
    };
    const orch = new Orchestrator({
      watchCity: false,
      repoPath: gitRepo(),
      db: openDb(':memory:'),
      dbPath: ':memory:',
      contextHubEntry: '/dev/null/context-hub.mjs',
      embedder: new HashEmbedder(),
      quotaPollMs: 0,
      adapters: [slowFirst],
    });
    await orch.init();
    const older = orch.reloadCatalog();
    while (calls < 2) await new Promise((r) => setTimeout(r, 5));
    await orch.reloadCatalog();
    release();
    await older;
    expect(orch.modelRef('gemini-new').label).toBe('New');
    expect(orch.modelRef('gemini-old').label).toBe('gemini-old');
  });
});

