import { describe, expect, it } from 'vitest';
import type { Building } from '@hub/shared';
import { starterIdeas } from './starterIdeas';

const b = (module: string, baseHeight: number, extra: Partial<Building> = {}): Building =>
  ({ module, baseHeight, footprint: { w: 1, d: 1 }, floorsEarned: 0, churn30d: 0, position: { x: 0, y: 0 }, activeAgents: [], ...extra }) as Building;
/** Echo translator: shows which key and params each idea used. */
const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? JSON.stringify(params) : ''}`;
const keys = (xs: { key: string }[]) => xs.map((x) => x.key.replace('welcome.first.ideas.', ''));

describe('starterIdeas', () => {
  it('a full snapshot gives exactly 3 ideas, architecture first', () => {
    const out = starterIdeas(
      {
        projectName: 'shop',
        buildings: [b('api', 3, { testFiles: 4, codeFiles: 20 }), b('checkout', 5, { testFiles: 0, codeFiles: 30 }), b('ui', 4, { testFiles: 2, codeFiles: 9 })],
        repoLanguages: [{ name: 'TypeScript', color: '#000', loc: 100, pct: 72 }],
        detectedTestCommand: 'pnpm test',
      },
      t,
    );
    expect(out).toHaveLength(3);
    expect(keys(out)).toEqual(['arch.title', 'tests.title', 'lint.title']);
    expect(out[0]!.params).toEqual({ name: 'shop' });
    expect(out[0]!.prompt).toBe('welcome.first.ideas.arch.prompt{"name":"shop"}');
    // The biggest module that has code and no test files.
    expect(out[1]!.params).toEqual({ module: 'checkout' });
    expect(out[1]!.prompt).toBe('welcome.first.ideas.tests.prompt{"module":"checkout"}');
  });

  it('with a single, tested building still gives 3 ideas: architecture, linter, README', () => {
    const out = starterIdeas(
      { projectName: 'tiny', buildings: [b('src', 2, { testFiles: 3, codeFiles: 3 })], repoLanguages: [{ name: 'Go', color: '#000', loc: 10, pct: 100 }], detectedTestCommand: 'go test' },
      t,
    );
    expect(out).toHaveLength(3);
    expect(keys(out)).toEqual(['arch.title', 'lint.title', 'readme.title']);
  });

  it('without test data or a test command proposes tests for the biggest module', () => {
    const out = starterIdeas({ projectName: 'app', buildings: [b('core', 2), b('server', 6), b('web', 4)] }, t);
    expect(out).toHaveLength(3);
    expect(keys(out)).toEqual(['arch.title', 'tests.title', 'readme.title']);
    expect(out[1]!.params).toEqual({ module: 'server' });
    expect(out[1]!.hint).toBe('welcome.first.ideas.tests.hintNoCmd');
  });

  it('does not invent a tests idea when a test command exists but no per-module data', () => {
    const out = starterIdeas({ projectName: 'app', buildings: [b('core', 2)], detectedTestCommand: 'npm test' }, t);
    expect(keys(out)).toEqual(['arch.title', 'lint.title', 'readme.title']);
  });

  it('with no repo at all still gives 3 ideas and names the repo generically', () => {
    const out = starterIdeas({ projectName: '', buildings: [] }, t);
    expect(out).toHaveLength(3);
    expect(keys(out)).toEqual(['arch.title', 'lint.title', 'readme.title']);
    expect(out[0]!.params).toEqual({ name: 'welcome.first.thisRepo' });
  });

  it('a short task prefers the README when no code language was detected', () => {
    const out = starterIdeas({ projectName: 'docs', buildings: [b('a', 2, { testFiles: 0, codeFiles: 5 })] }, t);
    expect(keys(out)).toEqual(['arch.title', 'tests.title', 'readme.title']);
  });
});
