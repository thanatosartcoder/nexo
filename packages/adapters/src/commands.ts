import { isAbsolute, relative, resolve } from 'node:path';
import { msg, type Msg } from '@hub/shared';

/**
 * Safe commands agents may run inside the task worktree (ADR-0008). Entries are
 * command prefixes matched word by word; everything else is denied.
 */
export const DEFAULT_ALLOWED_COMMANDS = [
  // Tests, types and lint of common stacks.
  'npm test',
  'npm run test',
  'npm run lint',
  'npm run typecheck',
  'pnpm test',
  'pnpm run test',
  'pnpm lint',
  'pnpm typecheck',
  'pnpm vitest run',
  'pnpm exec vitest run',
  'pnpm exec tsc',
  'npx vitest run',
  'npx tsc',
  'yarn test',
  'bun test',
  'node --test',
  'pytest',
  'python -m pytest',
  'cargo test',
  'cargo check',
  'go test',
  'go vet',
  'vendor/bin/pest',
  'vendor/bin/phpunit',
  'vendor/bin/phpstan',
  'vendor/bin/pint --test',
  // Read-only git and file inspection.
  'git status',
  'git diff',
  'git log',
  'git show',
  'git rev-parse',
  'git branch --show-current',
  'git branch --list',
  'git merge-base',
  'git ls-files',
  'ls',
  'pwd',
  'cat',
  'head',
  'tail',
  'wc',
];

/** Chaining, pipes, redirection, substitution and background jobs. */
const SHELL_META = /[;&|<>`\n\r]|\$\(|\$\{/;

/** Arguments that would make an allowed tool write or delete. */
const DANGEROUS_ARGS = /(^|\s)(-delete|-exec|-execdir|--output|--force|-f|--follow|--hard|--no-verify|--watch|--write|--fix|-u|--update)(\s|$)/;

function words(cmd: string): string[] {
  return cmd.trim().split(/\s+/).filter(Boolean);
}

function inside(root: string, p: string): boolean {
  const rel = relative(root, resolve(root, p));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** Suggests a clean, safe command prefix for the allowlist (e.g. "git rev-parse HEAD" -> "git rev-parse"). */
export function suggestCommandPrefix(cmd: string): string {
  const w = words(cmd);
  if (w.length === 0) return '';
  if (w.length === 1) return w[0]!;
  const [a, b, c] = w;
  if ((a === 'npm' || a === 'pnpm' || a === 'yarn' || a === 'bun') && b === 'run' && c) return `${a} ${b} ${c}`;
  if ((a === 'pnpm' || a === 'npx') && (b === 'exec' || b === '--filter') && c) return `${a} ${b} ${c}`;
  if (a === 'php' && b === 'artisan' && c && !c.startsWith('-')) return `${a} ${b} ${c}`;
  if (a === 'python' && b === '-m' && c) return `${a} ${b} ${c}`;
  if (a === 'composer' && b && !b.startsWith('-')) return `${a} ${b}`;
  if (a === 'git' && b && !b.startsWith('-')) return `${a} ${b}`;
  if (b && !b.startsWith('-') && !b.includes('/') && !b.includes('.')) return `${a} ${b}`;
  return a!;
}

/** A command decision: `reason` is English (agents read it), `reasonMsg` its code for the permission prompt. */
export interface CommandVerdict {
  allow: boolean;
  reason?: string;
  reasonMsg?: Msg;
  canAlwaysAllow?: boolean;
}

function deny(m: Msg, canAlwaysAllow: boolean): CommandVerdict {
  return { allow: false, reason: m.message, reasonMsg: m, canAlwaysAllow };
}

export function commandVerdict(
  cmd: string,
  allowed: readonly string[],
  cwd: string,
  runCwd?: string,
): CommandVerdict {
  const c = cmd.trim();
  if (!c) return deny(msg('permission.emptyCommand'), false);
  if (SHELL_META.test(c)) {
    return deny(msg('permission.compound'), false);
  }
  if (DANGEROUS_ARGS.test(` ${c} `)) return deny(msg('permission.dangerousArgs'), false);
  if (runCwd && !inside(resolve(cwd), runCwd)) return deny(msg('permission.outsideCwd'), false);
  const w = words(c);
  // Paths must stay inside the worktree (no ../ escapes, no absolute paths elsewhere).
  for (const arg of w.slice(1)) {
    if (arg.startsWith('-')) continue;
    if ((arg.includes('/') || arg === '..') && !inside(resolve(cwd), arg)) return deny(msg('permission.pathOutside', { path: arg }), false);
  }
  const match = allowed.some((entry) => {
    const e = words(entry);
    return e.length > 0 && e.every((part, i) => w[i] === part);
  });
  return match
    ? { allow: true }
    : deny(msg('permission.notAllowed', { command: w.slice(0, 3).join(' ') }), true);
}

/** File inspection: Claude Code has its own Read/Glob/Grep tools for these, confined to the worktree. */
const READ_ONLY = new Set(['ls', 'pwd', 'cat', 'head', 'tail', 'wc']);

/**
 * Claude Code rules for the same list ("Bash(git diff *)", see `claude --help`).
 * Claude Code itself refuses compound commands that only match by prefix.
 */
export function claudeBashRules(allowed: readonly string[]): string[] {
  return allowed
    .map((a) => a.trim())
    .filter((a) => a && !READ_ONLY.has(a))
    .flatMap((a) => [`Bash(${a})`, `Bash(${a} *)`]);
}
