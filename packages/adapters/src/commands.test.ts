import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWED_COMMANDS as A, claudeBashRules, commandVerdict } from './commands';
import { decidePermission } from './antigravity/adapter';

const WT = '/repo/.hub/worktrees/task_1';
const ok = (cmd: string, cwd?: string) => commandVerdict(cmd, A, WT, cwd).allow;

// Unix shell rules; commands-windows.test.ts has the others.
describe.skipIf(process.platform === 'win32')('command allowlist (ADR-0008)', () => {
  it('allows tests, typecheck and read-only inspection inside the worktree', () => {
    for (const c of [
      'pnpm test',
      'pnpm vitest run src/saludo',
      'npx tsc --noEmit',
      'git diff --stat',
      'git rev-parse HEAD',
      'git branch --show-current',
      'git merge-base origin/staging HEAD',
      'vendor/bin/pest tests/Unit/FooTest.php',
      'vendor/bin/phpstan analyse --level=5',
      'ls -la src',
      'cat src/a.ts',
      'wc -l src/a.ts',
      'pytest -q',
    ]) {
      expect(ok(c), c).toBe(true);
    }
  });

  it('denies chaining, pipes, redirection and substitution', () => {
    for (const c of ['ls -la && find .', 'pnpm test; rm -rf src', 'cat a | sh', 'git log > out.txt', 'echo $(whoami)', 'pnpm test &']) {
      expect(commandVerdict(c, A, WT)).toMatchObject({ allow: false, reason: expect.stringMatching(/chaining/), reasonMsg: { code: 'permission.compound' } });
    }
  });

  it('denies commands outside the list, writing flags and paths outside the worktree', () => {
    expect(commandVerdict('rm -rf src', A, WT).reason).toMatch(/allowed list/);
    expect(commandVerdict('rm -rf src', A, WT).reasonMsg).toEqual({
      code: 'permission.notAllowed',
      params: { command: 'rm -rf src' },
      message: 'command is not in the allowed list (Settings · Allowed commands): rm -rf src',
    });
    expect(commandVerdict('ls ../x', A, WT).reasonMsg?.code).toBe('permission.pathOutside');
    expect(commandVerdict('curl https://x.y', A, WT).allow).toBe(false);
    expect(ok('git status --porcelain')).toBe(true);
    expect(ok('git push --force')).toBe(false);
    expect(ok('tail -f log.txt')).toBe(false);
    expect(ok('cat /etc/passwd')).toBe(false);
    expect(ok('cat ../../../../secret')).toBe(false);
    expect(ok('pnpm test', '/tmp')).toBe(false);
    expect(ok('pnpm test', `${WT}/packages/a`)).toBe(true);
    // Prefixes match whole words: "pnpm testx" is not "pnpm test".
    expect(ok('pnpm testx')).toBe(false);
  });

  it('reads paths the way the shell does: home, variables, quotes, escapes and globs', () => {
    const code = (c: string) => commandVerdict(c, A, WT).reasonMsg?.code;
    for (const c of ['cat ~/.ssh/config', 'cat ~', 'cat ~other/x', 'cat $HOME/.ssh/config', 'cat $HOME', 'cat "$HOME/x"', "cat $'/etc/hosts'", 'cat {/etc/hosts,a}', 'cat .{.,}/x', 'cat .*/x', 'cat $^HOME/x', 'cat $~HOME', 'cat $=HOME', 'cat =ls', 'cat src/.?/../../x']) {
      expect(code(c), c).toBe('permission.expansion');
    }
    for (const c of ['cat "/etc/hosts"', "cat '/etc/hosts'", 'cat \\/etc/hosts', "cat ''/etc/hosts", 'cat ".."/x', 'cat src/"../.."/x', 'npx tsc --project=/etc/x', 'npx tsc "--project=../x"', 'git diff -O/etc/hosts', 'npx tsc --project=~/x']) {
      expect(code(c), c).toMatch(/^permission\.(pathOutside|expansion)$/);
    }
    for (const c of ['cat =(whoami)', 'ls *(/)', 'cat "a', "cat 'a", 'cat a\\']) expect(code(c), c).toBe('permission.compound');
  });

  it('sees writing flags joined to a value or quoted', () => {
    for (const c of ['git diff --output=x', 'git diff "--output=x"', "git diff '--output' x", 'pnpm test --watch=true', 'pnpm test --update=all']) {
      expect(commandVerdict(c, A, WT).reasonMsg?.code, c).toBe('permission.dangerousArgs');
    }
    expect(ok('pnpm test --watch=false')).toBe(true);
  });

  it('keeps allowing everyday quotes, revisions and globs', () => {
    for (const c of [
      'cat "src/my file.ts"',
      "git log --grep='cost $5 (total)'",
      'git log --grep="cost$"',
      'git log --format="%h %s"',
      'git log --format=%h/%s',
      'git diff HEAD~1',
      'git diff origin/main...HEAD',
      'git show HEAD^{tree}',
      'git show stash@{0}',
      'git show HEAD:src/a.ts',
      'ls src/*.ts',
      'ls .github/*.yml',
      'ls .github*',
      "pnpm vitest run -t 'adds users'",
      'git diff -- src/a.ts',
    ]) {
      expect(commandVerdict(c, A, WT), c).toEqual({ allow: true });
    }
  });

  it('agy: execute goes through the same policy and internal checklist tools are allowed', () => {
    const tool = { name: 'run_command', kind: 'execute', paths: [] };
    expect(decidePermission(tool, { CommandLine: 'npm test' }, WT, A).allow).toBe(true);
    expect(decidePermission(tool, { CommandLine: 'npm test' }, WT, []).allow).toBe(false);
    expect(decidePermission(tool, { CommandLine: 'npm install left-pad' }, WT, A).allow).toBe(false);
    expect(decidePermission({ name: 'update_steps', kind: 'other', paths: [] }, {}, WT, []).allow).toBe(true);
  });

  it('Claude Code rules: tests and git, not the file readers it already has tools for', () => {
    const rules = claudeBashRules(['pnpm test', 'git diff', 'cat']);
    expect(rules).toEqual(['Bash(pnpm test)', 'Bash(pnpm test *)', 'Bash(git diff)', 'Bash(git diff *)']);
  });
});
