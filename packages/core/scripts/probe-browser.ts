// packages/core/scripts/probe-browser.ts — run by hand: tsx scripts/probe-browser.ts claude|gemini|opencode <model>
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AntigravityAdapter, ClaudeCodeAdapter, OpenCodeAdapter } from '@hub/adapters';
import { browserMcpServer, BrowserSessions } from '../src/browser-session';

const [which, model] = process.argv.slice(2);
if (!which || !model) throw new Error('usage: probe-browser.ts claude|gemini|opencode <model>');
const adapter = which === 'claude' ? new ClaudeCodeAdapter() : which === 'gemini' ? new AntigravityAdapter() : new OpenCodeAdapter();
const word = `NEXO-${Math.random().toString(36).slice(2, 8)}`;
const srv = createServer((_req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<button onclick="document.querySelector('p').textContent='${word}'">Show</button><p></p>`);
});
await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
const url = new URL(`http://127.0.0.1:${(srv.address() as AddressInfo).port}/`);
const dir = mkdtempSync(join(tmpdir(), 'nexo-probe-'));
// Outside the agent's cwd, as in the app.
const shots = mkdtempSync(join(tmpdir(), 'nexo-probe-shots-'));
const windows = new BrowserSessions();
await windows.open('probe', url, []);
const mcpConfigPath = join(dir, 'mcp.json');
writeFileSync(mcpConfigPath, JSON.stringify({ mcpServers: { browser: browserMcpServer(windows.endpoint('probe')!, shots) } }));
let text = '';
for await (const ev of adapter.run({
  runId: 'probe', model, cwd: dir, mcpConfigPath, browser: true,
  prompt: `Use the browser tools. Open ${url.href}, press the "Show" button, take a screenshot and reply with the word that appears.`,
})) {
  if (ev.type === 'text') text += ev.chunk;
  if (ev.type === 'tool') console.log('tool', ev.name);
  if (ev.type === 'done') text += ev.summary ?? '';
}
console.log(text.includes(word) ? 'OK: the agent used the browser' : `FAILED:\n${text}`, readdirSync(shots).filter((f) => f.endsWith('.png')));
await windows.close('probe');
srv.close();
