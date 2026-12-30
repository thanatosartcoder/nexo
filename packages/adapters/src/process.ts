import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { launch, stop } from './platform';

export interface SpawnLinesOptions {
  bin: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Text for the CLI's standard input. */
  stdin?: string;
  onSpawn?: (child: ChildProcess) => void;
}

export type ProcessItem =
  | { kind: 'line'; line: string }
  | { kind: 'exit'; code: number | null; signal: NodeJS.Signals | null; stderr: string };

/** Writes `text` and closes; a CLI that exits early must not crash the core with EPIPE. */
function feed(child: ChildProcess, text: string | undefined): void {
  if (text === undefined) return;
  child.stdin?.on('error', () => undefined);
  child.stdin?.end(text);
}

/**
 * Runs a CLI with pipes (headless JSON output doesn't need a PTY) and yields
 * stdout line by line, then a final exit item with the captured stderr tail.
 */
export async function* spawnLines(opts: SpawnLinesOptions): AsyncGenerator<ProcessItem> {
  const child = launch(opts.bin, opts.args, {
    cwd: opts.cwd,
    env: { ...process.env, ...opts.env },
    stdio: [opts.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
  });
  opts.onSpawn?.(child);
  feed(child, opts.stdin);

  let stderr = '';
  child.stderr?.on('data', (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-8_000);
  });

  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.on('close', (code, signal) => resolve({ code, signal }));
    child.on('error', (err) => {
      stderr += String(err);
      resolve({ code: -1, signal: null });
    });
  });

  if (child.stdout) {
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    for await (const line of rl) yield { kind: 'line', line };
  }
  const { code, signal } = await exited;
  yield { kind: 'exit', code, signal, stderr };
}

/** Resolves true if `bin args` exits 0 within the timeout. */
export function probe(bin: string, args: string[], timeoutMs = 5_000, cwd?: string, env?: NodeJS.ProcessEnv, stdin?: string): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    const child = launch(bin, args, { cwd, env: { ...process.env, ...env }, stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
    feed(child, stdin);
    const timer = setTimeout(() => {
      stop(child);
      resolve({ ok: false, stdout });
    }, timeoutMs);
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ ok: false, stdout });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stdout });
    });
  });
}
