import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AdapterEvent } from '@hub/shared';
import { AntigravityAdapter, agyModelId, decidePermission } from './adapter';
import { parseAgyUsage } from './usage';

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
    expect(events.filter((e) => e.type === 'file_changed')).toHaveLength(1);
    expect(events.some((e) => e.type === 'text' && e.chunk.includes('permiso denegado (Run npm test)'))).toBe(true);
    expect(events.some((e) => e.type === 'text' && e.chunk.includes('ruta fuera del worktree'))).toBe(true);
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
    expect((prompts[1]!.params as { prompt: { text: string }[] }).prompt[0]!.text).toContain('Hub IA bloqueó por política: ls');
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
    expect(events).toContainEqual({ type: 'error', message: 'Ejecución cancelada', retryable: false });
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
