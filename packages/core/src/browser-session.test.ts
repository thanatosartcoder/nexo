// packages/core/src/browser-session.test.ts
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { browserMcpServer, BrowserSessions, findBrowser } from './browser-session';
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
      await call('browser_navigate', { url: base });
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
});
