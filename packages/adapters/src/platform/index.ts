import { execFile, spawn, type ChildProcess, type ExecFileOptions, type SpawnOptions } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { resolveWindows, type Program } from './windows';

export const isWindows = process.platform === 'win32';

/** A bare name in a repo would otherwise run a program with that name placed inside it. */
if (isWindows) process.env.NoDefaultCurrentDirectoryInExePath ??= '1';

/** On Unix the system looks the name up, as always; on Windows Nexo does. */
function resolve(bin: string): Program {
  if (!isWindows) return { file: bin, args: [] };
  const p = resolveWindows(bin);
  // A process that fails with the reason: callers already know how to report that.
  return p.error ? { file: process.execPath, args: ['-e', 'process.stderr.write(process.argv[1]); process.exit(127)', p.error] } : p;
}

/** Repo paths always use `/`, like git's: that is what Nexo stores and compares. */
export function slashed(p: string): string {
  return isWindows ? p.replaceAll('\\', '/') : p;
}

/** Starts a CLI. Never goes through a shell. */
export function launch(bin: string, args: string[], opts: SpawnOptions): ChildProcess {
  const p = resolve(bin);
  return spawn(p.file, [...p.args, ...args], isWindows ? { ...opts, windowsHide: true } : opts);
}

/** Runs a CLI to the end; rejects like `execFile` when it fails. */
export async function execProgram(bin: string, args: string[], opts: ExecFileOptions = {}): Promise<{ stdout: string; stderr: string }> {
  const p = resolve(bin);
  const { stdout, stderr } = await promisify(execFile)(p.file, [...p.args, ...args], { ...opts, encoding: 'utf8', ...(isWindows ? { windowsHide: true } : {}) });
  return { stdout, stderr };
}

/** Stops a process; on Windows, where signals don't exist, with everything it started. */
export function stop(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (!isWindows) {
    child.kill(signal);
    return;
  }
  if (child.pid === undefined || child.exitCode !== null) return;
  const taskkill = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
  spawn(taskkill, ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
}

/** Where a program is, for Doctor. */
export function locate(bin: string): string | undefined {
  if (isWindows) {
    const p = resolveWindows(bin);
    return p.error ? undefined : (p.args[0] ?? p.file);
  }
  const candidates = bin.includes('/') ? [bin] : (process.env.PATH ?? '').split(delimiter).filter((d) => d.startsWith('/')).map((d) => join(d, bin));
  return candidates
    .find((p) => statSync(p, { throwIfNoEntry: false })?.isFile());
}
