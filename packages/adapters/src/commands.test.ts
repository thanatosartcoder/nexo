import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWED_COMMANDS as A, claudeBashRules, commandVerdict } from './commands';
import { decidePermission } from './antigravity/adapter';

const WT = '/repo/.hub/worktrees/task_1';
const ok = (cmd: string, cwd?: string) => commandVerdict(cmd, A, WT, cwd).allow;

describe('command allowlist (ADR-0008)', () => {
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
