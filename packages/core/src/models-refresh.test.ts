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
});
