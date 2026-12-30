import { win32 } from 'node:path';
import { msg } from '@hub/shared';
import { DANGEROUS_ARGS, DANGEROUS_ASSIGN, deny, words, type CommandVerdict } from './command-rules';

const CHAINING = /[;&|<>\n\r]/;
/**
 * The agent's shell may be cmd, PowerShell or Git Bash, so anything one of them treats as special needs the person:
 * variables, escapes, subexpressions, single quotes (plain text for cmd), and the typographic quotes and dashes
 * PowerShell accepts as `"` and `-`.
 */
const SPECIAL = /[%!$^`(){}@'\u2018-\u201F\u2013-\u2015]|\\"/;
/** Home, a glob that can match `..`, and names made of dots and spaces, which Windows shortens. */
const SPECIAL_PATH = /(^|[=,:])~|(^|[\\/=,:])(\.{1,2}[*?[]|(?!\.{1,2}([\\/]|$))[. ]{2,}([\\/]|$))/;

/** `npm`, `NPM.cmd` and `vendor\bin\pest` as the allowlist writes them. */
function programName(w: string): string {
  return w.toLowerCase().replace(/\\/g, '/').replace(/\.(exe|cmd|bat|ps1)$/, '');
}

/** Everything in an argument that may be a path: PowerShell lists (`a,b`) and values of `-Name:value`, `--name=value`, `-Xvalue`. */
function pathParts(arg: string): string[] {
  const value = arg.startsWith('-') ? arg.replace(/^-+[\w-]*[:=]?/, '') : arg;
  return [value, ...value.split(/[,;=]/)].filter(Boolean);
}

function inside(root: string, p: string): boolean {
  const rel = win32.relative(root, win32.resolve(root, p));
  return rel === '' || (!rel.startsWith('..') && !win32.isAbsolute(rel));
}

export function windowsVerdict(cmd: string, allowed: readonly string[], cwd: string, runCwd?: string): CommandVerdict {
  const c = cmd.trim();
  if (!c) return deny(msg('permission.emptyCommand'), false);
  if (CHAINING.test(c) || (c.split('"').length - 1) % 2) return deny(msg('permission.compound'), false);
  const parsed = (c.match(/(?:"[^"]*"|[^\s"])+/g) ?? []).map((w) => w.replaceAll('"', ''));
  if (DANGEROUS_ARGS.test(` ${c} `) || parsed.some((p) => DANGEROUS_ARGS.test(p) || DANGEROUS_ASSIGN.test(p))) {
    return deny(msg('permission.dangerousArgs'), false);
  }
  const root = win32.resolve(cwd);
  if (runCwd && !inside(root, runCwd)) return deny(msg('permission.outsideCwd'), false);
  const special = SPECIAL.test(c) ? c : parsed.slice(1).find((p) => SPECIAL_PATH.test(p));
  if (special) return deny(msg('permission.expansion', { arg: special }), false);
  // A drive (`D:x`) needs no slash, so every argument is checked.
  for (const part of parsed.slice(1).flatMap(pathParts)) {
    if (!inside(root, part)) return deny(msg('permission.pathOutside', { path: part }), false);
  }
  const typed = words(c);
  const match = allowed.some((entry) => {
    const e = words(entry);
    return e.length > 0 && e.every((part, i) => (i ? typed[i] === part : programName(typed[0]!) === programName(part)));
  });
  return match ? { allow: true } : deny(msg('permission.notAllowed', { command: typed.slice(0, 3).join(' ') }), true);
}
