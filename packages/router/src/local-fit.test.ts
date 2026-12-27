import { describe, expect, it } from 'vitest';
import { AGENT_MIN_CONTEXT, contextGb, estimateFit, fitModel, isCloudModel, recommend, withServerContext } from './local-fit';
const M24 = { totalRamGb: 24, freeRamGb: 10, chip: 'Apple M4', unifiedMemory: true, diskFreeGb: 84, formFactor: 'laptop' as const };
const M16pc = { totalRamGb: 16, freeRamGb: 8, chip: 'x86', unifiedMemory: false, diskFreeGb: 5, formFactor: 'unknown' as const };

describe('local-fit', () => {
  it('context memory grows with context and size', () => {
    expect(contextGb(14.8, 32768)).toBeCloseTo(5.92, 1);
    expect(contextGb(7, 4096)).toBeCloseTo(0.35, 2);
  });
  it('qwen3:14b at 32k fits a 24 GB Mac tightly', () => {
    const r = estimateFit({ sizeGb: 9.28, paramsB: 14.8, ctx: AGENT_MIN_CONTEXT }, M24); // need ≈ 15.2, budget 18
    expect(r.fit).toBe('tight');
    expect(r.needGb).toBeCloseTo(15.2, 0);
  });
  it('a small model fits well and a big one does not', () => {
    expect(estimateFit({ sizeGb: 1.9, paramsB: 3, ctx: 32768 }, M24).fit).toBe('good');
    expect(estimateFit({ sizeGb: 20, paramsB: 32, ctx: 32768 }, M16pc).fit).toBe('no');
    expect(estimateFit({}, M24).fit).toBe('unknown');
  });
  it('detects Ollama cloud models', () => {
    expect(isCloudModel('gemma4:31b-cloud', 342)).toBe(true);
    expect(isCloudModel('gpt-oss:120b-cloud')).toBe(true);
    expect(isCloudModel('qwen3:14b', 9_276_198_565)).toBe(false);
  });
  it('agent readiness needs tools, 32k context, room and a fast first token', () => {
    const base = { id: 'qwen3:14b', sizeGb: 9.28, paramsB: 14.8, tools: true, cloud: false };
    expect(fitModel({ ...base, loadedContext: 32768 }, M24, 20_000).agent).toBe('yes');
    const small = fitModel({ ...base, loadedContext: 4096 }, M24);
    expect(small.agent).toBe('internalOnly');
    expect(small.notes.map((n) => n.code)).toContain('local.smallContext');
    const slow = fitModel({ ...base, loadedContext: 32768 }, M24, 301_000);
    expect(slow.agent).toBe('internalOnly');
    expect(slow.notes.map((n) => n.code)).toContain('local.slowFirstToken');
    expect(fitModel({ ...base, tools: false, loadedContext: 32768 }, M24).agent).toBe('internalOnly');
    expect(fitModel({ id: 'x', cloud: false }, M24).agent).toBe('unknown');
    const cloud = fitModel({ id: 'gemma4:31b-cloud', cloud: true }, M24);
    expect(cloud.fit).toBe('unknown');
    expect(cloud.notes.map((n) => n.code)).toEqual(['local.cloudModel']);
  });
  it('recommends models with RAM and disk fit', () => {
    const r = recommend(M16pc);
    expect(r.map((x) => x.id)).toEqual(['qwen2.5-coder:3b', 'qwen2.5-coder:7b', 'qwen2.5-coder:14b', 'qwen2.5-coder:32b']);
    expect(r[0]).toMatchObject({ pull: 'ollama pull qwen2.5-coder:3b', fitsDisk: true });
    expect(r[3]).toMatchObject({ fit: 'no', fitsDisk: false });
  });
  it('a model that is not loaded uses the context the server is configured with', () => {
    const base = { id: 'gemma4:e4b', sizeGb: 8.8, paramsB: 8.1, tools: true, cloud: false };
    const r = fitModel({ ...base, configuredContext: 32768 }, M24);
    expect(r.agent).toBe('yes');
    expect(r.needGb).toBeCloseTo(8.8 + contextGb(8.1, 32768), 5);
    const small = fitModel({ ...base, configuredContext: 8192 }, M24);
    expect(small.agent).toBe('internalOnly');
    expect(small.notes.map((n) => n.code)).toContain('local.smallContext');
    // The loaded context wins over the configured one.
    expect(fitModel({ ...base, loadedContext: 4096, configuredContext: 32768 }, M24).agent).toBe('internalOnly');
    expect(fitModel(base, M24).agent).toBe('unknown');
  });
  it('withServerContext: num_ctx first, then the observed server context capped by the model maximum', () => {
    const d = [
      { id: 'a', cloud: false, configuredContext: 16384, maxContext: 131072 },
      { id: 'b', cloud: false, maxContext: 131072 },
      { id: 'c', cloud: false, maxContext: 8192 },
      { id: 'd', cloud: false },
      { id: 'e', cloud: false, loadedContext: 4096 },
      { id: 'f', cloud: true },
    ];
    expect(withServerContext(d, 32768).map((x) => x.configuredContext)).toEqual([16384, 32768, 8192, 32768, undefined, undefined]);
    expect(withServerContext(d, undefined).map((x) => x.configuredContext)).toEqual([16384, undefined, undefined, undefined, undefined, undefined]);
  });
});
