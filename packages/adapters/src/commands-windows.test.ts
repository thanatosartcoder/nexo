import { describe, expect, it } from 'vitest';
import { DEFAULT_ALLOWED_COMMANDS as A, commandVerdict } from './commands';

const WT = 'C:\\repo\\.hub\\worktrees\\task_1';
const on = (c: string, cwd?: string) => commandVerdict(c, A, WT, cwd, 'win32');
const code = (c: string) => on(c).reasonMsg?.code;

describe('command allowlist on Windows', () => {
  it('allows everyday commands, however the program is written', () => {
    for (const c of ['pnpm test', 'npm.cmd test', 'NPM test', 'npx tsc --noEmit', 'git diff --stat', 'git diff HEAD~1', 'git diff origin/main...HEAD', 'git show HEAD:src/a.ts', 'cat src\\a.ts', 'cat src/a.ts', 'cat "src\\my file.ts"', 'vendor\\bin\\pest tests\\Unit', `cat ${WT}\\src\\a.ts`, 'pnpm test --watch=false']) {
      expect(on(c), c).toEqual({ allow: true });
    }
    expect(on('pnpm test', `${WT}\\packages\\a`).allow).toBe(true);
  });

  it('asks for paths outside the worktree', () => {
    for (const c of ['cat C:\\Users\\a\\.ssh\\config', 'cat c:/Users/a/x', 'cat D:x', 'cat \\Windows\\x', 'cat \\\\server\\share\\x', 'cat \\\\.\\C:\\x', 'cat ..\\..\\x', 'cat ../x', 'cat "C:\\a b"', 'cat a,C:\\x', 'cat -Path:C:\\x', 'cat -LiteralPath C:\\x', 'npx tsc --project=C:\\x', 'git diff -OC:\\x']) {
      expect(code(c), c).toBe('permission.pathOutside');
    }
    expect(on('pnpm test', 'C:\\Windows').reasonMsg?.code).toBe('permission.outsideCwd');
  });

  it('asks when cmd, PowerShell or Git Bash could change the argument', () => {
    for (const c of ['cat %USERPROFILE%\\x', 'cat !X!', 'cat $env:USERPROFILE\\x', 'cat $HOME', 'cat ~\\x', 'cat ~', 'cat ^x', 'cat `x', 'cat (Get-Item x)', 'cat @x', 'cat {a}', "cat 'C:\\x'", 'cat “C:\\x”', 'cat –Path:C:\\x', 'cat .*\\x', 'cat ...\\x', 'cat "a\\" b\\""']) {
      expect(on(c).allow, c).toBe(false);
      expect(code(c), c).toBe('permission.expansion');
    }
  });

  it('keeps the common rules', () => {
    for (const c of ['dir & calc', 'cat a | b', 'cat a > b', 'cat "a', 'cat "a \\"b"']) expect(code(c), c).toBe('permission.compound');
    for (const c of ['git diff --output=x', 'git push --force', 'tail -f a']) expect(code(c), c).toBe('permission.dangerousArgs');
    for (const c of ['pnpm testx', 'del src', 'npm.ps2 test']) expect(code(c), c).toBe('permission.notAllowed');
  });
});
