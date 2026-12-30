import { inputWithFile } from '../acp/agent.js';
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AdapterEvent } from '@hub/shared';
import { AntigravityAdapter, agyModelId, decidePermission } from './adapter';
import { parseAgyUsage } from './usage';
import { FALLBACK_MODELS, parseAgyModels } from './models';

const root = fileURLToPath(new URL('../..', import.meta.url));
const fixture = (name: string) => join(root, 'fixtures', name);
const FAKE = join(root, 'bin', 'fake-acp.mjs');

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

function setup(env: NodeJS.ProcessEnv = {}) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'agy-')));
  const log = join(cwd, 'acp-log.jsonl');
  const mcp = join(cwd, 'mcp.json');
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: { 'context-hub': { command: '/usr/bin/node', args: ['hub.mjs', '--db', 'x'], env: { HUB_TASK_ID: 't1', HUB_MODEL: 'gemini-4-neon' } } },
    }),
  );
  const adapter = new AntigravityAdapter({ bin: FAKE, quotaCheck: false, env: { FAKE_ACP_LOG: log, ...env } });
  const sent = () =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { method?: string; params?: Record<string, unknown>; result?: { outcome?: { optionId?: string } } });
  return { cwd, mcp, adapter, sent };
}

describe('agyModelId', () => {
  it('appends the effort level unless the id already has one', () => {
    expect(agyModelId('gemini-4-neon')).toBe('gemini-4-neon-medium');
    expect(agyModelId('gemini-4-carbon', 'high')).toBe('gemini-4-carbon-high');
    expect(agyModelId('gemini-4-hydrogen-low', 'high')).toBe('gemini-4-hydrogen-low');
  });
});

describe('decidePermission', () => {
  const cwd = '/repo/.hub/worktrees/t1';
  it('allows only the Context Hub among MCP servers', () => {
    expect(decidePermission({ name: 'call_mcp_tool', paths: [] }, { ServerName: 'context-hub' }, cwd).allow).toBe(true);
    expect(decidePermission({ name: 'call_mcp_tool', paths: [] }, { ServerName: 'github' }, cwd).allow).toBe(false);
  });
  it('confines file tools to the worktree and denies the shell', () => {
    expect(decidePermission({ name: 'write_file', kind: 'edit', paths: [`${cwd}/src/a.ts`] }, {}, cwd).allow).toBe(true);
    expect(decidePermission({ name: 'write_file', kind: 'edit', paths: [`${cwd}/../../../x`] }, {}, cwd).allow).toBe(false);
    expect(decidePermission({ name: 'write_file', kind: 'edit', paths: [] }, {}, cwd).allow).toBe(false);
    expect(decidePermission({ name: 'run_command', kind: 'execute', paths: [] }, {}, cwd).allow).toBe(false); // no list = no shell
  });
});

describe('parseAgyUsage', () => {
  it('reads the Gemini group of the real /usage output', () => {
    const hints = parseAgyUsage(JSON.parse(readFileSync(fixture('agy-usage.json'), 'utf8')));
    expect(hints).toHaveLength(2);
    expect(hints.map((h) => h.type === 'quota_hint' && h.window).sort()).toEqual(['5h', '7d']);
    for (const h of hints) expect(h).toMatchObject({ type: 'quota_hint', scope: 'account' });
  });
});

describe('inputWithFile', () => {
  const info = (over: object) => ({ name: 'read_file', kind: 'read', title: undefined, paths: [], ...over }) as never;
  it('takes the file from the locations, then from the title', () => {
    expect(inputWithFile(info({ paths: ['/w/a.ts'], title: 'File b.ts' }), {})).toEqual({ file_path: '/w/a.ts' });
    expect(inputWithFile(info({ title: 'File src/b.ts' }), {})).toEqual({ file_path: 'src/b.ts' });
    expect(inputWithFile(info({ title: 'Thinking' }), {})).toEqual({});
  });
  it('leaves commands and searches alone', () => {
    const raw = { CommandLine: 'ls' };
    expect(inputWithFile(info({ kind: 'execute', paths: ['/w'] }), raw)).toBe(raw);
  });
});

describe('AntigravityAdapter (fake agy acp)', () => {
  it('runs a full session: MCP per session, permissions, files, usage', async () => {
    const { cwd, mcp, adapter, sent } = setup({ FAKE_ACP_FIXTURE: fixture('acp-edit.jsonl') });
    const events = await collect(
      adapter.run({ runId: 'r1', prompt: 'haz un pdf', model: 'gemini-4-neon', cwd, mcpConfigPath: mcp, systemAppend: 'Eres un agente.' }),
    );

    expect(events[0]).toEqual({ type: 'session', sessionId: 'sess-fake-1', model: 'gemini-4-neon-medium' });
    // Chunks are joined into whole lines; thoughts are not shown.
    expect(events).toContainEqual({ type: 'text', chunk: 'Reviso el contexto del proyecto.\n' });
    expect(events.some((e) => e.type === 'text' && e.chunk.includes('pensando'))).toBe(false);
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool', name: 'mcp__context-hub__get_project_context' }));
    expect(events).toContainEqual({ type: 'file_changed', path: 'src/reportes/pdf.ts' });
    // Finished and failed tools both end.
    expect(events.filter((e) => e.type === 'tool_end').map((e) => e.id)).toEqual(expect.arrayContaining(['c1', 'c2', 'c3']));
    expect(events.filter((e) => e.type === 'file_changed')).toHaveLength(1);
    expect(events.some((e) => e.type === 'text' && e.chunk.includes('permission denied (Run npm test)'))).toBe(true);
    expect(events.some((e) => e.type === 'text' && e.chunk.includes("path outside the task's worktree"))).toBe(true);
    expect(events).toContainEqual({ type: 'usage', input: 27373, output: 246, reasoning: 159, cached: 10663 });
    expect(events.at(-1)).toEqual({ type: 'done', ok: true, summary: 'Creé src/reportes/pdf.ts con aPdf(filas).' });

    const msgs = sent();
    const newSession = msgs.find((m) => m.method === 'session/new')!;
    expect(newSession.params).toMatchObject({
      cwd,
      mcpServers: [{ name: 'context-hub', command: '/usr/bin/node', args: ['hub.mjs', '--db', 'x'], env: [{ name: 'HUB_TASK_ID', value: 't1' }, { name: 'HUB_MODEL', value: 'gemini-4-neon' }] }],
    });
    expect(msgs.find((m) => m.method === 'session/set_model')!.params).toMatchObject({ modelId: 'gemini-4-neon-medium' });
    const prompt = msgs.find((m) => m.method === 'session/prompt')!.params as { prompt: { text: string }[] };
    expect(prompt.prompt[0]!.text).toMatch(/^Eres un agente\.[\s\S]*haz un pdf$/);
    // Permission replies, in order: MCP allow, in-tree edit allow, shell deny, out-of-tree deny.
    expect(msgs.filter((m) => m.result?.outcome).map((m) => m.result!.outcome!.optionId)).toEqual(['allow', 'allow', 'deny', 'deny']);
  });

  it('nudges the agent to continue when agy ends the turn after a denial', async () => {
    const { cwd, adapter, sent } = setup({ FAKE_ACP_FIXTURE: fixture('acp-stall.jsonl') });
    const events = await collect(adapter.run({ runId: 'r6', prompt: 'crea nota.txt', model: 'gemini-4-neon', cwd }));
    const prompts = sent().filter((m) => m.method === 'session/prompt');
    expect(prompts).toHaveLength(2);
    expect((prompts[1]!.params as { prompt: { text: string }[] }).prompt[0]!.text).toContain('Nexo blocked by policy: ls');
    expect(events).toContainEqual({ type: 'file_changed', path: 'nota.txt' });
    // Usage of both turns is reported once, summed.
    expect(events.filter((e) => e.type === 'usage')).toEqual([{ type: 'usage', input: 3000, output: 30, reasoning: 10, cached: 500 }]);
    expect(events.at(-1)).toEqual({ type: 'done', ok: true, summary: 'Creé nota.txt sin usar la terminal.' });
  });

  it('cancels through session/cancel', async () => {
    const { cwd } = setup();
    const hang = join(cwd, 'hang.jsonl');
    writeFileSync(hang, JSON.stringify({ hang: true }) + '\n');
    const a = new AntigravityAdapter({ bin: FAKE, quotaCheck: false, env: { FAKE_ACP_FIXTURE: hang } });
    const run = collect(a.run({ runId: 'r2', prompt: 'x', model: 'gemini-4-neon', cwd }));
    await new Promise((r) => setTimeout(r, 300));
    await a.cancel('r2');
    const events = await run;
    expect(events).toContainEqual({ type: 'error', message: 'Run cancelled', retryable: false });
    expect(events.at(-1)).toEqual({ type: 'done', ok: false });
  });

  it('reports a session error (e.g. not signed in) and flags quota errors', async () => {
    const { cwd, adapter } = setup({ FAKE_ACP_FAIL_NEW: 'Authentication required' });
    const events = await collect(adapter.run({ runId: 'r3', prompt: 'x', model: 'gemini-4-neon', cwd }));
    expect(events[0]).toMatchObject({ type: 'error', message: 'Authentication required', retryable: true });
    expect(events.at(-1)).toEqual({ type: 'done', ok: false });

    const limit = join(cwd, 'limit.jsonl');
    writeFileSync(limit, JSON.stringify({ error: { code: -32000, message: 'RESOURCE_EXHAUSTED: quota exceeded' } }) + '\n');
    const b = new AntigravityAdapter({ bin: FAKE, quotaCheck: false, env: { FAKE_ACP_FIXTURE: limit } });
    const ev2 = await collect(b.run({ runId: 'r4', prompt: 'x', model: 'gemini-4-neon', cwd }));
    expect(ev2).toContainEqual(expect.objectContaining({ type: 'error', quotaExhausted: true }));
  });

  it('reads the real quota after a run when enabled', async () => {
    const { cwd } = setup();
    const a = new AntigravityAdapter({ bin: FAKE, env: { FAKE_USAGE: fixture('agy-usage.json'), FAKE_ACP_FIXTURE: fixture('acp-edit.jsonl') } });
    const events = await collect(a.run({ runId: 'r5', prompt: 'x', model: 'gemini-4-neon', cwd }));
    expect(events.filter((e) => e.type === 'quota_hint')).toHaveLength(2);
  });

  it('returns structured output (prose included) for the classifier', async () => {
    const { cwd } = setup();
    const a = new AntigravityAdapter({ bin: FAKE, env: { FAKE_USAGE: fixture('agy-structured.json') } });
    const r = await a.structured({ prompt: 'x', model: 'gemini-4-hydrogen', schema: {}, cwd });
    expect(r.output).toContain('"level":4');
    expect(r.usage).toMatchObject({ input: 14877, output: 259, reasoning: 159, cached: 10472 });
  });
});

describe('agy models', () => {
  const out = readFileSync(new URL('./fixtures/agy-models.txt', import.meta.url), 'utf8');

  it('groups effort variants and drops orchestrators and Claude', () => {
    const { models, variants } = parseAgyModels(out);
    expect(models).toEqual([
      { id: 'gemini-4-neon', label: 'Gemini Neon', provider: 'gemini' },
      { id: 'gemini-4-carbon', label: 'Gemini Carbon', provider: 'gemini' },
      { id: 'gemini-helium', label: 'Gemini Helium', provider: 'gemini' },
      { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen', provider: 'gemini' },
    ]);
    expect(variants.get('gemini-4-carbon')).toEqual(['medium', 'high', 'low']);
  });
  it('picks the nearest existing effort variant', () => {
    const { variants } = parseAgyModels(out);
    expect(agyModelId('gemini-4-carbon', 'xhigh', variants)).toBe('gemini-4-carbon-high');
    expect(agyModelId('gemini-4-neon', 'low', variants)).toBe('gemini-4-neon-low');
    expect(agyModelId('gemini-4-neon', undefined, variants)).toBe('gemini-4-neon-medium');
    expect(agyModelId('gemini-4-neon-high')).toBe('gemini-4-neon-high');
  });
  it('returns no models for empty or broken output', () => {
    expect(parseAgyModels('').models).toEqual([]);
    expect(parseAgyModels('garbage\nno tabs here').models).toEqual([]);
  });

  const PRINT_MODELS = `process.stdout.write(readFileSync(${JSON.stringify(fileURLToPath(new URL('./fixtures/agy-models.txt', import.meta.url)))}));`;
  function fakeBin(body: string) {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agy-models-')));
    const bin = join(dir, 'agy.mjs');
    writeFileSync(bin, `#!/usr/bin/env node\nimport { appendFileSync, existsSync, readFileSync } from 'node:fs';\n${body}\n`, { mode: 0o755 });
    return { bin, dir };
  }

  it('lists from the command, caches for an hour and refetches after clearModelCache', async () => {
    const { bin, dir } = fakeBin(`appendFileSync(process.argv[1] + '.calls', 'x\\n');\n${PRINT_MODELS}`);
    let t = 0;
    const adapter = new AntigravityAdapter({ bin, quotaCheck: false, now: () => t });
    const calls = () => readFileSync(join(dir, 'agy.mjs.calls'), 'utf8').split('\n').filter(Boolean).length;
    expect((await adapter.listModels()).map((m) => m.id)).toContain('gemini-helium');
    t = 30 * 60_000;
    await adapter.listModels();
    expect(calls()).toBe(1);
    t = 61 * 60_000;
    await adapter.listModels();
    expect(calls()).toBe(2);
    adapter.clearModelCache();
    await adapter.listModels();
    expect(calls()).toBe(3);
  });
  it('falls back when the command fails or lists no Gemini model', async () => {
    const failing = new AntigravityAdapter({ bin: fakeBin('process.exit(1);').bin, quotaCheck: false });
    expect(await failing.listModels()).toEqual(FALLBACK_MODELS);
    const empty = new AntigravityAdapter({ bin: fakeBin('console.log("Fetching available models...");').bin, quotaCheck: false });
    expect(await empty.listModels()).toEqual(FALLBACK_MODELS);
    expect(FALLBACK_MODELS.map((m) => m.label)).toEqual(['Gemini Neon', 'Gemini Carbon', 'Gemini Hydrogen']);
  });
  it('does not cache a failure: the next call re-reads agy and keeps variants across expiry', async () => {
    const { bin, dir } = fakeBin(`if (!existsSync(process.argv[1] + '.ok')) process.exit(1);\n${PRINT_MODELS}`);
    let t = 0;
    const adapter = new AntigravityAdapter({ bin, quotaCheck: false, now: () => t });
    expect(await adapter.listModels()).toEqual(FALLBACK_MODELS);
    writeFileSync(join(dir, 'agy.mjs.ok'), '');
    expect((await adapter.listModels()).map((m) => m.id)).toContain('gemini-helium');
    // Expiry and clearModelCache keep the last good variants.
    t = 2 * 60 * 60_000;
    adapter.clearModelCache();
    const modelIdFor = (adapter as unknown as { modelIdFor(i: unknown): string }).modelIdFor.bind(adapter);
    expect(modelIdFor({ model: 'gemini-4-carbon', effort: 'xhigh' })).toBe('gemini-4-carbon-high');
  });
  it('shares one probe between concurrent cold calls', async () => {
    const { bin, dir } = fakeBin(`appendFileSync(process.argv[1] + '.calls', 'x\\n');\n${PRINT_MODELS}`);
    const adapter = new AntigravityAdapter({ bin, quotaCheck: false });
    await Promise.all([adapter.listModels(), adapter.listModels(), adapter.listModels()]);
    expect(readFileSync(join(dir, 'agy.mjs.calls'), 'utf8').split('\n').filter(Boolean)).toHaveLength(1);
  });
});
