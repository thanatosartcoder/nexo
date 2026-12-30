import { existsSync, readFileSync } from 'node:fs';
import { win32 } from 'node:path';

/** What to launch for a CLI name; `error` when there is nothing safe to launch. */
export interface Program {
  file: string;
  /** Arguments that go before the caller's (the script, when node runs it). */
  args: string[];
  error?: string;
}

export interface WinFs {
  exists(p: string): boolean;
  read(p: string): string;
}

const realFs: WinFs = { exists: existsSync, read: (p) => readFileSync(p, 'utf8') };

/** Environment names ignore case on Windows, but a copied `process.env` does not. */
function envVar(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const key = Object.keys(env).find((k) => k.toLowerCase() === name.toLowerCase());
  return key ? env[key] : undefined;
}

/** `Path` first, then the folders installers use. Relative entries are dropped: they would look inside the repo. */
export function windowsDirs(env: NodeJS.ProcessEnv): string[] {
  const under = (name: string, ...rest: string[]) => {
    const base = envVar(env, name);
    return base ? [win32.join(base, ...rest)] : [];
  };
  const own = (envVar(env, 'Path') ?? '').split(';').map((d) => d.trim().replace(/^"|"$/g, ''));
  const usual = [...under('APPDATA', 'npm'), ...under('LOCALAPPDATA', 'Programs'), ...under('USERPROFILE', '.local', 'bin'), ...under('ProgramFiles', 'nodejs')];
  return [...new Set([...own, ...usual].filter((d) => /^([a-z]:[\\/]|\\\\)/i.test(d)))];
}

const DP0 = String.raw`"%(?:~dp0|dp0%)\\?([^"%]+)"\s+%\*`;
/** The last line of npm's and pnpm's shims: node plus a script, or a program. */
const NODE_SHIM = new RegExp(String.raw`(?:"%_prog%"|"%(?:~dp0|dp0%)\\node\.exe"|\bnode(?:\.exe)?)\s+` + DP0, 'i');
const EXE_SHIM = new RegExp(String.raw`(?:^|[&@(])\s*"%(?:~dp0|dp0%)\\?([^"%]+\.exe)"\s+%\*`, 'im');

function program(path: string, fs: WinFs, node: string): Program {
  const ext = win32.extname(path).toLowerCase();
  if (/^\.[cm]?js$/.test(ext)) return { file: node, args: [path] };
  if (ext !== '.cmd') return { file: path, args: [] };
  // cmd.exe would interpret the text of a task (`&`, `|`, `%`), so the shim is read, never run.
  const text = fs.read(path);
  const script = NODE_SHIM.exec(text)?.[1];
  if (script) return { file: node, args: [win32.join(win32.dirname(path), script)] };
  const exe = EXE_SHIM.exec(text)?.[1];
  if (exe) return { file: win32.join(win32.dirname(path), exe), args: [] };
  return { file: '', args: [], error: `Nexo does not know how to start ${path}` };
}

export function resolveWindows(bin: string, env: NodeJS.ProcessEnv = process.env, fs: WinFs = realFs, node = process.execPath): Program {
  const byPath = /[\\/]/.test(bin);
  const names = win32.extname(bin) ? [bin] : [`${bin}.exe`, `${bin}.cmd`];
  for (const dir of byPath ? [''] : windowsDirs(env)) {
    for (const name of names) {
      const p = byPath ? name : win32.join(dir, name);
      if (fs.exists(p)) return program(p, fs, node);
    }
  }
  return { file: '', args: [], error: `${bin} was not found on this computer` };
}
