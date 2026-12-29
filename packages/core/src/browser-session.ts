import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { HubError, msg } from '@hub/shared';

const require = createRequire(import.meta.url);
const PREFIX = 'nexo-browser-';
const OWNER_FILE = 'nexo.json';
const START_MS = 20_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The window of each task whose flow uses the browser (Fase 27). */
export interface BrowserWindows {
  open(taskId: string, url: URL, hosts: string[]): Promise<void>;
  isOpen(taskId: string): Promise<boolean>;
  endpoint(taskId: string): string | undefined;
  close(taskId: string): Promise<void>;
  closeAll(): void;
}

/** Where Playwright keeps its browsers, read as its installer does: `0` means inside its own package. */
function playwrightRoot(): string {
  const set = process.env.PLAYWRIGHT_BROWSERS_PATH;
  if (set === '0') {
    const playwright = createRequire(mcpPackage()).resolve('playwright/package.json');
    return join(dirname(createRequire(playwright).resolve('playwright-core/package.json')), '.local-browsers');
  }
  if (set) return resolve(process.env.INIT_CWD || process.cwd(), set);
  return join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright');
}

export function playwrightChromium(): string | undefined {
  const root = playwrightRoot();
  if (!existsSync(root)) return undefined;
  const builds = readdirSync(root)
    .filter((n) => /^chromium-\d+$/.test(n))
    .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)));
  const inside = [
    'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac-x64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
    'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
    'chrome-linux64/chrome',
    'chrome-linux/chrome',
  ];
  return builds.flatMap((b) => inside.map((p) => join(root, b, p))).find((p) => existsSync(p));
}

/** Google Chrome or Chromium if installed, else the Chromium that Playwright downloads. */
export function findBrowser(): string | undefined {
  const mac = ['Google Chrome', 'Chromium'].flatMap((n) => ['/Applications', join(homedir(), 'Applications')].map((d) => `${d}/${n}.app/Contents/MacOS/${n}`));
  const linux = (process.env.PATH ?? '').split(delimiter).flatMap((d) => ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser'].map((n) => join(d, n)));
  return (process.platform === 'darwin' ? mac : linux).find((p) => existsSync(p)) ?? playwrightChromium();
}

const mcpPackage = () => require.resolve('@playwright/mcp/package.json');

/**
 * MCP entry that drives an open window. It runs from the output folder, with the client's roots ignored, so
 * screenshots land there even when the agent names them, never in the worktree. Snapshots are only returned by
 * `browser_snapshot`, inline: the default links to a file that an agent may not read from outside its worktree.
 */
export function browserMcpServer(endpoint: string, outputDir: string): { command: string; args: string[] } {
  mkdirSync(outputDir, { recursive: true });
  const cli = join(dirname(mcpPackage()), 'cli.js');
  return {
    command: '/bin/sh',
    args: ['-c', 'cd "$0" && exec "$@"', outputDir, process.execPath, cli, '--cdp-endpoint', endpoint, '--output-dir', outputDir, '--ignore-roots', '--snapshot-mode', 'none'],
  };
}

/** Downloads Playwright's Chromium. `--no-remove` keeps the browsers other projects use. */
export async function installChromium(): Promise<void> {
  const cli = join(dirname(createRequire(mcpPackage()).resolve('playwright/package.json')), 'cli.js');
  await promisify(execFile)(process.execPath, [cli, 'install', 'chromium', '--no-shell', '--no-remove'], { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Removes a throwaway profile. Never throws: it also runs from event handlers and on exit. */
function discard(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  } catch {
    // A browser helper still writing: it is in the temp folder, the OS clears it.
  }
}

/** Ends a window's process and removes its profile. */
async function end({ child, dir }: Launch): Promise<void> {
  // Without a pid the spawn failed and there is no exit to wait for.
  if (child.pid && child.exitCode === null && !child.signalCode) {
    const gone = new Promise<void>((r) => child.once('exit', () => r()));
    child.kill('SIGTERM');
    await Promise.race([gone, sleep(3_000)]);
    if (child.exitCode === null && !child.signalCode) {
      child.kill('SIGKILL');
      await gone;
    }
  }
  discard(dir);
}

/** Windows left behind by a core that was killed: closed only if that core is gone and the process is that browser. */
export function sweepStaleBrowsers(): void {
  for (const name of readdirSync(tmpdir()).filter((n) => n.startsWith(PREFIX))) {
    const dir = join(tmpdir(), name);
    try {
      const { owner, browser } = JSON.parse(readFileSync(join(dir, OWNER_FILE), 'utf8')) as { owner: number; browser: number };
      if (alive(owner)) continue;
      if (alive(browser)) {
        const cmd = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(browser)], { encoding: 'utf8' });
        if (cmd.includes(dir)) process.kill(browser, 'SIGKILL');
      }
      discard(dir);
    } catch {
      // Not ours, or already gone.
    }
  }
}

interface Launch {
  child: ChildProcess;
  dir: string;
}

interface Session extends Launch {
  endpoint: string;
  rule: string;
  /** Origin it was opened on: another one is another app. */
  origin: string;
}

export class BrowserSessions implements BrowserWindows {
  private readonly sessions = new Map<string, Session>();
  private readonly opening = new Map<string, Promise<void>>();
  /** Every window from launch until its process has ended and its profile is gone, for `closeAll`. */
  private readonly live = new Set<Launch>();

  constructor(private readonly opts: { headless?: boolean } = {}) {}

  endpoint(taskId: string): string | undefined {
    return this.sessions.get(taskId)?.endpoint;
  }

  /** Ids of its pages. */
  private async pages(s: Session): Promise<string[]> {
    try {
      const res = await fetch(`${s.endpoint}/json/list`, { signal: AbortSignal.timeout(2_000) });
      return ((await res.json()) as { id: string; type: string }[]).filter((t) => t.type === 'page').map((t) => t.id);
    } catch {
      return [];
    }
  }

  async isOpen(taskId: string): Promise<boolean> {
    const s = this.sessions.get(taskId);
    return !!s && (await this.pages(s)).length > 0;
  }

  /** Opens the task's window, or brings to the front the one it already has on that origin. Concurrent calls share one launch. */
  open(taskId: string, url: URL, hosts: string[]): Promise<void> {
    const pending = this.opening.get(taskId);
    if (pending) return pending;
    const p = this.doOpen(taskId, url, hosts).finally(() => this.opening.delete(taskId));
    this.opening.set(taskId, p);
    return p;
  }

  private async doOpen(taskId: string, url: URL, hosts: string[]): Promise<void> {
    // The browser itself refuses every other host, whatever the agent tries.
    // It matches IPv6 addresses without their brackets.
    const own = url.hostname.replace(/^\[|\]$/g, '');
    const rule = ['MAP * ~NOTFOUND', ...new Set([own, ...hosts])].map((h, i) => (i ? `EXCLUDE ${h}` : h)).join(' , ');
    const current = this.sessions.get(taskId);
    if (current?.rule === rule && current.origin === url.origin) {
      const [page] = await this.pages(current);
      if (page) {
        // It may be hidden behind others. Not worth failing for: the window is there.
        await fetch(`${current.endpoint}/json/activate/${page}`, { signal: AbortSignal.timeout(2_000) }).catch(() => undefined);
        return;
      }
      const res = await fetch(`${current.endpoint}/json/new?${encodeURIComponent(url.href)}`, { method: 'PUT' }).catch(() => undefined);
      if (res?.ok) return;
    }
    if (current) await this.stop(taskId);

    const bin = findBrowser();
    if (!bin) throw new HubError(msg('browser.noBrowser'));
    const dir = mkdtempSync(join(tmpdir(), PREFIX)); // 0700
    const child = spawn(
      bin,
      [
        `--user-data-dir=${dir}`,
        '--remote-debugging-port=0',
        // A proxy resolves names itself, which would get around the resolver rule.
        '--no-proxy-server',
        `--host-resolver-rules=${rule}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-sync',
        '--use-mock-keychain',
        ...(this.opts.headless ? ['--headless=new'] : ['--new-window']),
        url.href,
      ],
      { stdio: 'ignore' },
    );
    let failure: string | undefined;
    const launch: Launch = { child, dir };
    this.live.add(launch);
    child.once('error', (err) => (failure = err.message));
    child.once('exit', (code) => {
      failure ??= `exit ${code}`;
      if (this.sessions.get(taskId)?.child === child) this.sessions.delete(taskId);
      discard(dir);
      if (!existsSync(dir)) this.live.delete(launch);
    });
    try {
      if (child.pid) writeFileSync(join(dir, OWNER_FILE), JSON.stringify({ owner: process.pid, browser: child.pid }));
      const portFile = join(dir, 'DevToolsActivePort');
      const deadline = Date.now() + START_MS;
      while (!failure && Date.now() < deadline) {
        const port = existsSync(portFile) ? Number(readFileSync(portFile, 'utf8').split('\n')[0]) : 0;
        if (port) {
          const s: Session = { child, dir, rule, origin: url.origin, endpoint: `http://127.0.0.1:${port}` };
          if ((await this.pages(s)).length > 0) {
            this.sessions.set(taskId, s);
            return;
          }
        }
        await sleep(150);
      }
      throw new HubError(msg('browser.openFailed', { detail: failure ?? 'timeout' }));
    } catch (err) {
      await end(launch);
      this.live.delete(launch); // A failed spawn never emits `exit`.
      throw err;
    }
  }

  /** Waits for a window that is still opening, so none appears after the task is closed. */
  async close(taskId: string): Promise<void> {
    await this.opening.get(taskId)?.catch(() => {});
    await this.stop(taskId);
  }

  private async stop(taskId: string): Promise<void> {
    const s = this.sessions.get(taskId);
    if (!s) return;
    this.sessions.delete(taskId);
    await end(s);
  }

  /** Synchronous: the core exits right after. */
  closeAll(): void {
    for (const s of this.live) {
      s.child.kill('SIGKILL');
      discard(s.dir);
    }
    this.sessions.clear();
  }
}
