import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { git, snapshotTree, treeDiff } from './git';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nexo-snap-test-'));
  const run = (...args: string[]) => execFileSync('git', args, { cwd: dir });
  run('init');
  run('config', 'user.email', 't@example.com');
  run('config', 'user.name', 'T');
  writeFileSync(join(dir, 'a.txt'), 'one\ntwo\n');
  run('add', '-A');
  run('commit', '-m', 'init');
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('snapshotTree / treeDiff', () => {
  it('snapshots without touching the index and diffs two trees', async () => {
    const before = await snapshotTree(dir);
    writeFileSync(join(dir, 'a.txt'), 'one\ntwo\nthree\n');
    writeFileSync(join(dir, 'b.txt'), 'new\n');
    const after = await snapshotTree(dir);
    expect(await git(dir, ['diff', '--cached', '--name-only'])).toBe('');
    const files = await treeDiff(dir, before, after);
    expect(files.find((f) => f.path === 'a.txt')).toMatchObject({ status: 'modified', additions: 1, deletions: 0 });
    expect(files.find((f) => f.path === 'b.txt')).toMatchObject({ status: 'added', additions: 1 });
  });

  it('respects .gitignore', async () => {
    writeFileSync(join(dir, '.gitignore'), 'secret.txt\n');
    writeFileSync(join(dir, 'secret.txt'), 'x\n');
    const tree = await snapshotTree(dir);
    expect(await git(dir, ['ls-tree', '-r', '--name-only', tree])).not.toContain('secret.txt');
  });
});
