// packages/core/src/browser-session.test.ts
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserMcpServer, BrowserSessions, findBrowser, sweepStaleBrowsers } from './browser-session';
import { checkAddress, cleanHosts, parseTestUrl } from './browser-target';

let srv: Server;
let base: string;
beforeAll(async () => {
  srv = createServer((req, res) => {
    if (req.url === '/broken') res.statusCode = 503;
    if (req.url === '/login') res.setHeader('set-cookie', 'sid=1; HttpOnly; Path=/');
    res.setHeader('content-type', 'text/html');
    res.end(req.headers.cookie?.includes('sid=1') ? '<h1>PANEL</h1>' : '<h1>LOGIN</h1>');
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((r) => srv.close(r)));

describe('address to test', () => {
  it('accepts any http(s) host and nothing else', () => {
    expect(parseTestUrl(' https://acme.my-app.test/login ')?.hostname).toBe('acme.my-app.test');
    for (const bad of ['', 'file:///etc/passwd', 'javascript:alert(1)', 'my-app.test']) expect(parseTestUrl(bad)).toBeUndefined();
  });
  it('rejects credentials in the address and hosts that could change the browser rule', () => {
    for (const bad of ['http://ana:secret@a.test/', 'http://ana@a.test/', 'http://:secret@a.test/']) expect(parseTestUrl(bad)).toBeUndefined();
    for (const bad of ['http://*/', 'http://*.a.test/', 'http://a,b/', 'http://a;b/']) expect(parseTestUrl(bad)).toBeUndefined();
    for (const ok of ['http://localhost:5173', 'http://127.0.0.1/', 'http://[::1]:8080/', 'http://my_app.test/']) expect(parseTestUrl(ok)).toBeDefined();
  });
  it('keeps plain hosts and drops anything that could change the browser rule', () => {
    expect(cleanHosts(['fonts.googleapis.com', '*.cdn.test', 'localhost:5173', 'https://a.test/x', 'a.test, MAP * 1.2.3.4', 'a b', '*'])).toEqual([
      'fonts.googleapis.com', '*.cdn.test', 'localhost', 'a.test',
    ]);
  });
  it('tells a working app from a broken or stopped one', async () => {
    expect(await checkAddress(new URL(base))).toBeUndefined();
    expect((await checkAddress(new URL(`${base}/broken`)))?.code).toBe('browser.httpError');
    expect((await checkAddress(new URL('http://127.0.0.1:1')))?.code).toBe('browser.unreachable');
  });
});

describe.skipIf(!findBrowser())('BrowserSessions (real browser)', () => {
  it('shares the session the person opened, blocks other hosts and cleans up', async () => {
    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('nexo-browser-')));
    const out = mkdtempSync(join(tmpdir(), 'nexo-shots-'));
    const s = new BrowserSessions({ headless: true });
    try {
      await s.open('t1', new URL(`${base}/login`), []);
      expect(await s.isOpen('t1')).toBe(true);
      const endpoint = s.endpoint('t1')!;
      await s.open('t1', new URL(`${base}/login`), []);
      expect(s.endpoint('t1')).toBe(endpoint);

      const client = new Client({ name: 'test', version: '1' });
      await client.connect(new StdioClientTransport(browserMcpServer(endpoint, out)));
      const call = async (name: string, args: Record<string, unknown> = {}) => JSON.stringify(await client.callTool({ name, arguments: args }));
      // A link to a snapshot file is useless to an agent that may not read outside its worktree.
      expect(await call('browser_navigate', { url: base })).not.toContain('.yml');
      expect(await call('browser_snapshot')).toContain('PANEL');
      expect(await call('browser_navigate', { url: 'https://example.com' })).toContain('ERR_NAME_NOT_RESOLVED');
      await call('browser_navigate', { url: base });
      await call('browser_take_screenshot', { filename: 'named.png' });
      expect(existsSync(join(out, 'named.png'))).toBe(true);
      // The pinned server refuses paths outside its folders; an upgrade must not silently lose that.
      expect(await call('browser_take_screenshot', { filename: '../escape.png' })).toContain('outside allowed roots');
      expect(existsSync(join(out, '..', 'escape.png'))).toBe(false);
      await client.close();
      expect(await s.isOpen('t1')).toBe(true);

      // The person closes the window: Chrome stays alive on macOS, but there is nothing to use.
      const tabs = (await (await fetch(`${endpoint}/json/list`)).json()) as { id: string; type: string }[];
      for (const t of tabs.filter((x) => x.type === 'page')) await fetch(`${endpoint}/json/close/${t.id}`);
      await expect.poll(() => s.isOpen('t1')).toBe(false);
      await s.open('t1', new URL(`${base}/login`), []);
      expect(await s.isOpen('t1')).toBe(true);
    } finally {
      await s.close('t1');
      rmSync(out, { recursive: true, force: true });
    }
    expect(s.endpoint('t1')).toBeUndefined();
    expect(readdirSync(tmpdir()).filter((n) => n.startsWith('nexo-browser-') && !before.has(n))).toEqual([]);
  }, 60_000);

  it('leaves no window behind when closed while it is still opening', async () => {
    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('nexo-browser-')));
    const s = new BrowserSessions({ headless: true });
    const left = () => readdirSync(tmpdir()).filter((n) => n.startsWith('nexo-browser-') && !before.has(n));

    try {
      const opening = s.open('t1', new URL(base), []);
      await s.close('t1');
      await opening;
      expect(s.endpoint('t1')).toBeUndefined();
      expect(left()).toEqual([]);

      // The core shutting down cannot wait: the window in flight is killed and its open() fails.
      const cut = s.open('t2', new URL(base), []);
      s.closeAll();
      await expect(cut).rejects.toMatchObject({ msg: { code: 'browser.openFailed' } });
      expect(left()).toEqual([]);
    } finally {
      s.closeAll();
    }
  }, 60_000);

  it('reaches an app on an IPv6 address', async () => {
    const v6 = createServer((_req, res) => res.end('<title>V6</title>'));
    await new Promise<void>((r) => v6.listen(0, '::1', r));
    const s = new BrowserSessions({ headless: true });
    try {
      await s.open('t1', new URL(`http://[::1]:${(v6.address() as AddressInfo).port}/`), []);
      const titles = async () => ((await (await fetch(`${s.endpoint('t1')}/json/list`)).json()) as { title: string }[]).map((t) => t.title);
      await expect.poll(titles).toContain('V6');
    } finally {
      await s.close('t1');
      v6.closeAllConnections();
      await new Promise((r) => v6.close(r));
    }
  }, 60_000);

  it('kills a window that is still closing when the core exits', async () => {
    const before = new Set(readdirSync(tmpdir()).filter((n) => n.startsWith('nexo-browser-')));
    const s = new BrowserSessions({ headless: true });
    let pid: number | undefined;
    try {
      await s.open('t1', new URL(base), []);
      const dir = join(tmpdir(), readdirSync(tmpdir()).find((n) => n.startsWith('nexo-browser-') && !before.has(n))!);
      const { browser } = JSON.parse(readFileSync(join(dir, 'nexo.json'), 'utf8')) as { browser: number };
      pid = browser;
      process.kill(browser, 'SIGSTOP'); // A browser slow to quit: SIGTERM stays pending.
      const closing = s.close('t1');
      await expect.poll(() => s.endpoint('t1')).toBeUndefined();
      s.closeAll();
      expect(existsSync(dir)).toBe(false);
      await expect.poll(() => running(browser), { timeout: 1_000 }).toBe(false);
      await closing;
    } finally {
      // Never leave a stopped browser behind, whatever failed.
      if (pid && running(pid)) process.kill(pid, 'SIGKILL');
      s.closeAll();
    }
  }, 60_000);
});

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('windows left behind', () => {
  const oldTmp = process.env.TMPDIR;
  const children: ChildProcess[] = [];
  let root: string;

  beforeAll(() => {
    // The sweep reads the whole temp folder: give it one of its own.
    root = mkdtempSync(join(tmpdir(), 'nexo-sweep-'));
    process.env.TMPDIR = root;
  });
  afterAll(() => {
    for (const c of children) c.kill('SIGKILL');
    if (oldTmp === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = oldTmp;
    rmSync(root, { recursive: true, force: true });
  });

  /** An idle process whose command line holds `args`, standing in for a browser. */
  async function idle(...args: string[]): Promise<ChildProcess> {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', '--', ...args], { stdio: 'ignore' });
    children.push(child);
    await new Promise((r, reject) => child.once('spawn', r).once('error', reject));
    return child;
  }

  async function deadPid(): Promise<number> {
    const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
    await new Promise((r) => child.once('exit', r));
    return child.pid!;
  }

  function profile(name: string): string {
    const dir = join(root, `nexo-browser-${name}`);
    mkdirSync(dir);
    return dir;
  }
  const own = (dir: string, owner: number, browser: number) => writeFileSync(join(dir, 'nexo.json'), JSON.stringify({ owner, browser }));

  it('leaves alone the window of a core that is still running', async () => {
    const dir = profile('live');
    const browser = await idle(`--user-data-dir=${dir}`);
    own(dir, process.pid, browser.pid!);
    sweepStaleBrowsers();
    expect(existsSync(dir)).toBe(true);
    expect(running(browser.pid!)).toBe(true);
  });

  it('closes the window of a core that is gone', async () => {
    const dir = profile('stale');
    const browser = await idle(`--user-data-dir=${dir}`);
    const gone = new Promise((r) => browser.once('exit', (_code, signal) => r(signal)));
    own(dir, await deadPid(), browser.pid!);
    sweepStaleBrowsers();
    expect(existsSync(dir)).toBe(false);
    expect(await gone).toBe('SIGKILL');
  });

  it('never kills a process that is not that browser, even with its pid', async () => {
    const dir = profile('reused');
    const other = await idle();
    own(dir, await deadPid(), other.pid!);
    sweepStaleBrowsers();
    expect(existsSync(dir)).toBe(false);
    expect(running(other.pid!)).toBe(true);
    expect(other.signalCode).toBeNull();
    expect(other.killed).toBe(false);
  });
});
