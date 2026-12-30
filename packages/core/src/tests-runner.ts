import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stop } from '@hub/adapters';

export interface TestRunResult {
  ok: boolean;
  durationMs: number;
  tail: string;
}

const DEFAULT_TIMEOUT_MS = 5 * 60_000;
const TAIL_LINES = 60;

/**
 * Suggests a project test command from package.json or composer.json.
 * Purely a suggestion shown in Ajustes: Hub IA never runs it until the user confirms it (Fase 7.3).
 */
export function detectTestCommand(repoPath: string): string | undefined {
  const pkgPath = join(repoPath, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      const script = pkg.scripts?.test?.trim();
      if (script && !/no test specified/i.test(script)) {
        if (existsSync(join(repoPath, 'pnpm-lock.yaml'))) return 'pnpm test';
        if (existsSync(join(repoPath, 'yarn.lock'))) return 'yarn test';
        return 'npm test';
      }
    } catch {
      // Malformed package.json.
    }
  }
  const composerPath = join(repoPath, 'composer.json');
  if (existsSync(composerPath)) {
    try {
      const composer = JSON.parse(readFileSync(composerPath, 'utf8')) as { scripts?: Record<string, unknown> };
      if (composer.scripts?.test) return 'composer test';
    } catch {
      // Malformed composer.json.
    }
    if (existsSync(join(repoPath, 'artisan'))) return 'php artisan test';
    if (existsSync(join(repoPath, 'phpunit.xml')) || existsSync(join(repoPath, 'phpunit.xml.dist'))) return 'vendor/bin/phpunit';
  }
  return undefined;
}

/** Runs the user-confirmed project test command in the worktree, capped at 5 minutes. */
export function runProjectTests(command: string, cwd: string, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<TestRunResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(command, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: string[] = [];
    let bytes = 0;
    const cap = 512 * 1024;
    const push = (buf: Buffer) => {
      const s = buf.toString('utf8');
      chunks.push(s);
      bytes += s.length;
      while (bytes > cap && chunks.length > 1) bytes -= chunks.shift()!.length;
    };
    child.stdout?.on('data', push);
    child.stderr?.on('data', push);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      stop(child);
      setTimeout(() => stop(child, 'SIGKILL'), 3000).unref?.();
    }, timeoutMs);
    timer.unref?.();

    const finish = (code: number | null, errMsg?: string) => {
      clearTimeout(timer);
      const durationMs = Date.now() - start;
      let text = chunks.join('').trim();
      if (timedOut) text = `${text}\n[Timed out after ${Math.round(timeoutMs / 1000)} s]`.trim();
      if (errMsg) text = `${text}\n${errMsg}`.trim();
      const tail = text ? text.split('\n').slice(-TAIL_LINES).join('\n') : '';
      resolve({ ok: !timedOut && code === 0, durationMs, tail });
    };

    child.on('error', (err) => finish(1, err.message));
    child.on('close', (code) => finish(code));
  });
}
