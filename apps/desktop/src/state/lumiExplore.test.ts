import { describe, expect, it } from 'vitest';
import type { Building } from '@hub/shared';
import { SEEN_REPOS_KEY, SEEN_REPOS_MAX, buildingRevealDelay, exploreBubbles, markRepoSeen, readSeenRepos, seedSeenRepos } from './lumiExplore';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), m };
};
const throwing = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
};
const b = (module: string, baseHeight: number): Building => ({ module, baseHeight }) as Building;

describe('seen repos', () => {
  it('is null when the key is absent', () => {
    expect(readSeenRepos(mem())).toBeNull();
  });
  it('seeds only once', () => {
    const s = mem();
    seedSeenRepos(['/a', '/b'], s);
    seedSeenRepos(['/c'], s);
    expect(readSeenRepos(s)).toEqual(['/a', '/b']);
  });
  it('mark appends, dedupes and trims to the max', () => {
    const s = mem();
    markRepoSeen('/a', s);
    markRepoSeen('/b', s);
    markRepoSeen('/a', s);
    expect(readSeenRepos(s)).toEqual(['/b', '/a']);
    for (let i = 0; i < SEEN_REPOS_MAX + 5; i++) markRepoSeen(`/r${i}`, s);
    const all = readSeenRepos(s)!;
    expect(all).toHaveLength(SEEN_REPOS_MAX);
    expect(all.at(-1)).toBe(`/r${SEEN_REPOS_MAX + 4}`);
    expect(s.m.has(SEEN_REPOS_KEY)).toBe(true);
  });
  it('survives storage that throws', () => {
    expect(readSeenRepos(throwing)).toBeNull();
    expect(() => markRepoSeen('/a', throwing)).not.toThrow();
    expect(() => seedSeenRepos(['/a'], throwing)).not.toThrow();
  });
  it('treats corrupt data as absent', () => {
    const s = mem();
    s.setItem(SEEN_REPOS_KEY, '{nope');
    expect(readSeenRepos(s)).toBeNull();
  });
});

describe('exploreBubbles', () => {
  const keys = (x: ReturnType<typeof exploreBubbles>) => x.map((t) => (typeof t === 'object' && 'key' in t ? t.key : ''));
  it('gives four texts for a full snapshot', () => {
    const out = exploreBubbles({ projectName: 'P', buildings: [b('a', 1), b('big', 3)], repoLanguages: [{ name: 'TypeScript', color: '', loc: 9, pct: 90 }], detectedTestCommand: 'pnpm test' });
    expect(keys(out)).toEqual(['lumi.explore.modules', 'lumi.explore.biggest', 'lumi.explore.language', 'lumi.explore.tests']);
    expect(out[1]).toEqual({ key: 'lumi.explore.biggest', params: { module: 'big' } });
  });
  it('gives two or three without languages or tests, and no biggest for one building', () => {
    const out = exploreBubbles({ projectName: 'P', buildings: [b('a', 1)] });
    expect(keys(out)).toEqual(['lumi.explore.modules', 'lumi.explore.noTests']);
    expect(keys(exploreBubbles({ projectName: 'P', buildings: [b('a', 1), b('c', 2)] }))).toHaveLength(3);
  });
});

describe('buildingRevealDelay', () => {
  it('starts at 0, ends before the total and is monotone', () => {
    const d = Array.from({ length: 6 }, (_, i) => buildingRevealDelay(i, 6));
    expect(d[0]).toBe(0);
    expect(d[5]!).toBeLessThan(3500);
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThanOrEqual(d[i - 1]!);
    expect(buildingRevealDelay(0, 1)).toBe(0);
  });
});
