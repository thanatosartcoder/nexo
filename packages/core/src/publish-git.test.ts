import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ensureTaskWorktree, excludeHubDirs, taskDiff } from './git';
import { GitStepError, commitSelected, committedFiles, defaultBranch, hasOrigin, isRemoteProblem, pushBranch, uncommittedFiles, validBranch } from './publish-git';
import { gitRepo, repoWithRemote } from './test-helpers';

async function setup() {
  const { repo, remote } = repoWithRemote();
  await excludeHubDirs(repo);
  const path = await ensureTaskWorktree(repo, 't1');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: path, encoding: 'utf8' }).trim();
  const inRemote = (...a: string[]) => execFileSync('git', a, { cwd: remote, encoding: 'utf8' }).trim();
  const hook = (name: string, body: string) => {
    const file = join(repo, '.git', 'hooks', name);
    mkdirSync(join(repo, '.git', 'hooks'), { recursive: true });
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  };
  return { repo, path, g, inRemote, hook };
}

describe('publish-git', () => {
  it('lists pending files one by one, also after the diff view staged intents', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'src/pagos/index.ts'), 'export const a = 1;\n');
    rmSync(join(s.path, 'src/reportes/index.ts'));
    writeFileSync(join(s.path, 'ñu [1].txt'), 'x\n');
    writeFileSync(join(s.path, '.env'), 'K=1\n');
    await taskDiff(s.repo, 't1');
    expect(await uncommittedFiles(s.path)).toEqual([
      { path: '.env', status: 'added', sensitive: true },
      { path: 'src/pagos/index.ts', status: 'modified' },
      { path: 'src/reportes/index.ts', status: 'deleted' },
      { path: 'ñu [1].txt', status: 'added' },
    ]);
  });

  it('commits only what was chosen, and a retry commits nothing', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'a[1].txt'), 'x\n');
    writeFileSync(join(s.path, 'a1.txt'), 'x\n');
    rmSync(join(s.path, 'src/reportes/index.ts'));
    s.g('add', 'a1.txt'); // Staged by the agent, but not chosen.
    const chosen = ['a[1].txt', 'src/reportes/index.ts'];
    expect(await commitSelected(s.path, chosen, 'feat: x\n\n#1 body')).toBe(true);
    expect(await committedFiles(s.path, 'origin/main')).toEqual([
      { path: 'a[1].txt', status: 'added' },
      { path: 'src/reportes/index.ts', status: 'deleted' },
    ]);
    expect(s.g('log', '-1', '--format=%B')).toBe('feat: x\n\n#1 body');
    expect((await uncommittedFiles(s.path)).map((f) => f.path)).toEqual(['a1.txt']);
    expect(await commitSelected(s.path, chosen, 'again')).toBe(false);
  });

  it('reports what the pre-commit hook said and makes no commit', async () => {
    const s = await setup();
    const head = s.g('rev-parse', 'HEAD');
    s.hook('pre-commit', 'echo "lint: missing semicolon"; exit 1');
    writeFileSync(join(s.path, 'b.txt'), 'x\n');
    const err = await commitSelected(s.path, ['b.txt'], 'feat: b').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitStepError);
    expect((err as GitStepError).output).toContain('lint: missing semicolon');
    expect(s.g('rev-parse', 'HEAD')).toBe(head);
  });

  it('refuses while a merge is unfinished, without losing it', async () => {
    const s = await setup();
    s.g('checkout', '-q', '-b', 'other');
    writeFileSync(join(s.path, 'c.txt'), 'other\n');
    s.g('add', '.');
    s.g('commit', '-qm', 'other');
    s.g('checkout', '-q', 'hub/t1');
    s.g('merge', '-q', '--no-ff', '--no-commit', 'other');
    await expect(commitSelected(s.path, ['c.txt'], 'x')).rejects.toMatchObject({ msg: { code: 'publish.merging' } });
    expect(s.g('rev-parse', '--verify', 'MERGE_HEAD')).toBeTruthy();
  });

  it('pushes to the named branch only, leaves no upstream and can be repeated', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'd.txt'), 'x\n');
    await commitSelected(s.path, ['d.txt'], 'feat: d');
    const main = s.inRemote('rev-parse', 'main');
    await pushBranch(s.path, 'feature/APP-1-d');
    await pushBranch(s.path, 'feature/APP-1-d');
    expect(s.inRemote('rev-parse', 'feature/APP-1-d')).toBe(s.g('rev-parse', 'HEAD'));
    expect(s.inRemote('rev-parse', 'main')).toBe(main);
    expect(readFileSync(join(s.repo, '.git', 'config'), 'utf8')).not.toContain('[branch');
  });

  it('never forces: a branch that moved on is rejected as a remote problem', async () => {
    const s = await setup();
    writeFileSync(join(s.path, 'e.txt'), 'x\n');
    await commitSelected(s.path, ['e.txt'], 'feat: e');
    await pushBranch(s.path, 'feature/e');
    s.g('commit', '-q', '--amend', '-m', 'rewritten');
    const err = (await pushBranch(s.path, 'feature/e').catch((e: unknown) => e)) as GitStepError;
    expect(err).toBeInstanceOf(GitStepError);
    expect(isRemoteProblem(err.output)).toBe(true);
  });

  it('tells a red pre-push hook from a remote problem', async () => {
    const s = await setup();
    s.hook('pre-push', 'echo "2 tests failed"; exit 1');
    const err = (await pushBranch(s.path, 'feature/f').catch((e: unknown) => e)) as GitStepError;
    expect(err.output).toContain('2 tests failed');
    expect(isRemoteProblem(err.output)).toBe(false);
  });

  it('reads the remote and checks branch names', async () => {
    const s = await setup();
    expect(await hasOrigin(s.repo)).toBe(true);
    expect(await hasOrigin(gitRepo())).toBe(false);
    expect(await defaultBranch(s.repo)).toBe('main');
    expect(await validBranch(s.repo, 'feature/APP-1')).toBe(true);
    for (const bad of ['--force', 'a b', 'a..b', 'x:main', '+x', '@{-1}']) expect(await validBranch(s.repo, bad)).toBe(false);
  });
});
