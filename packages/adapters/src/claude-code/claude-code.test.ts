import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AdapterEvent, RunInput } from '@hub/shared';
import { ClaudeCodeAdapter, parseUsageFile } from './adapter';
import { ClaudeStreamParser } from './parser';

const root = fileURLToPath(new URL('../..', import.meta.url));
const fixture = (name: string) => join(root, 'fixtures', name);
const FAKE = join(root, 'bin', 'fake-cli.mjs');

function parseFixture(name: string, cwd = '/repo'): AdapterEvent[] {
  const p = new ClaudeStreamParser(cwd);
  return readFileSync(fixture(name), 'utf8').split('\n').flatMap((l) => p.push(l));
}

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('ClaudeStreamParser', () => {
  it('flags paid overage without treating the run as failed (real event, 2026-12-14)', () => {
    const events = parseFixture('claude-overage.jsonl');
    expect(events).toContainEqual(expect.objectContaining({ type: 'quota_hint', window: '5h', usedPct: 100, overage: true }));
    expect(events.find((e) => e.type === 'quota_hint' && e.window === '7d')).not.toHaveProperty('overage');
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
    expect(events.some((e) => e.type === 'error')).toBe(false);
  });

  it('parses the real recorded run', () => {
    const events = parseFixture('claude-simple.jsonl');
    expect(events[0]).toMatchObject({ type: 'session', model: 'claude-haiku-5-5' });
    expect(events).toContainEqual({ type: 'text', chunk: 'ok' });
    expect(events).toContainEqual(expect.objectContaining({ type: 'quota_hint', window: '5h', usedPct: 52, scope: 'account' }));
    expect(events).toContainEqual(expect.objectContaining({ type: 'quota_hint', window: '7d', usedPct: 75 }));
    const usage = events.find((e) => e.type === 'usage');
    expect(usage).toMatchObject({ output: 4, cached: 12539, input: 15987 });
    expect(events.at(-1)).toEqual({ type: 'done', ok: true, summary: 'ok' });
  });

  it('reports changed files relative to the worktree, once per write tool', () => {
    const events = parseFixture('claude-edit.jsonl');
    const files = events.filter((e) => e.type === 'file_changed').map((e) => (e as { path: string }).path);
    expect(files).toEqual(['src/reportes/export-csv.ts', 'src/reportes/csv.spec.ts']);
    expect(events.filter((e) => e.type === 'tool')).toHaveLength(3);
    // The end carries the id its start had.
    expect(events.find((e) => e.type === 'tool')).toMatchObject({ id: 'toolu_1' });
    expect(events).toContainEqual({ type: 'tool_end', id: 'toolu_1' });
    // Only the final result's usage is reported, so tokens are not double counted.
    expect(events.filter((e) => e.type === 'usage')).toHaveLength(1);
    expect(events.find((e) => e.type === 'usage')).toMatchObject({ reasoning: 120, costUsd: 0.0421 });
  });

  it('flags a quota-exhausted error as not retryable', () => {
    const events = parseFixture('claude-limit.jsonl');
    expect(events).toContainEqual(expect.objectContaining({ type: 'error', quotaExhausted: true, retryable: false }));
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: false });
  });

  it('surfaces failed tool calls in the output', () => {
    const line = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', is_error: true, content: 'Permission denied' }] } });
    expect(new ClaudeStreamParser('/repo').push(line)).toEqual([{ type: 'text', chunk: '✖ tool failed: Permission denied\n' }]);
  });

  it('keeps non-JSON stdout as text', () => {
    expect(new ClaudeStreamParser('/repo').push('hola')).toEqual([{ type: 'text', chunk: 'hola\n' }]);
  });
});

describe('ClaudeCodeAdapter with fake-cli', () => {
  it('asks for structured output without tools', async () => {
    const argsOut = join(mkdtempSync(join(tmpdir(), 'cc-')), 'args.json');
    const a = new ClaudeCodeAdapter({ bin: FAKE, env: { FAKE_CLI_FIXTURE: fixture('claude-structured.json'), FAKE_CLI_ARGS_OUT: argsOut } });
    const r = await a.structured({ prompt: 'clasifica', model: 'claude-haiku-5-5', schema: { type: 'object' }, cwd: tmpdir() });
    expect(r.output).toEqual({ level: 4, reasons: ['toca pagos'], estimatedTokens: 120000 });
    expect(r.usage).toMatchObject({ input: 4695, output: 884, costUsd: 0.0014 });
    const args = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    expect(args).toEqual(expect.arrayContaining(['--json-schema', '{"type":"object"}', '--tools', '']));
  });

  const tmp = mkdtempSync(join(tmpdir(), 'hub-cc-'));

  it('runs the binary with the documented flags and streams events', async () => {
    const argsOut = join(tmp, 'args.json');
    const adapter = new ClaudeCodeAdapter({
      bin: FAKE,
      promptByStdin: false,
      env: { FAKE_CLI_FIXTURE: fixture('claude-edit.jsonl'), FAKE_CLI_ARGS_OUT: argsOut },
    });
    const events = await collect(
      adapter.run({ runId: 'r1', prompt: 'haz algo', model: 'claude-sonnet-5-5', cwd: tmp, mcpConfigPath: '/tmp/mcp.json', effort: 'medium' }),
    );
    const args = JSON.parse(readFileSync(argsOut, 'utf8')) as string[];
    expect(args.slice(0, 4)).toEqual(['-p', 'haz algo', '--model', 'claude-sonnet-5-5']);
    expect(args).toEqual(expect.arrayContaining(['--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--allowedTools', 'mcp__context-hub', '--effort', 'medium']));
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
  });

  it('reports a crash without a result line as a retryable error', async () => {
    const adapter = new ClaudeCodeAdapter({ bin: FAKE, env: { FAKE_CLI_EXIT: '2', FAKE_CLI_STDERR: 'boom' } });
    const events = await collect(adapter.run({ runId: 'r2', prompt: 'x', model: 'haiku', cwd: tmp }));
    expect(events).toEqual([
      { type: 'error', message: 'boom', retryable: true },
      { type: 'done', ok: false },
    ]);
  });

  it('cancel stops the process', async () => {
    const adapter = new ClaudeCodeAdapter({ bin: FAKE, env: { FAKE_CLI_HANG: '1' } });
    const run = collect(adapter.run({ runId: 'r3', prompt: 'x', model: 'haiku', cwd: tmp }));
    await new Promise((r) => setTimeout(r, 300));
    await adapter.cancel('r3');
    const events = await run;
    expect(events[0]).toMatchObject({ type: 'error', message: 'Run cancelled', retryable: false });
  });

  it('isInstalled is false for a missing binary', async () => {
    expect(await new ClaudeCodeAdapter({ bin: '/nope/claude' }).isInstalled()).toBe(false);
  });
});

describe('Claude quota from the status line file', () => {
  it('maps both windows and skips one past its reset', () => {
    const now = Date.parse('2026-12-14T20:00:00Z');
    const raw = JSON.stringify({
      five_hour: { used_percentage: 67.44, resets_at: Date.parse('2026-12-14T19:00:00Z') / 1000 },
      seven_day: { used_percentage: 94.1, resets_at: Date.parse('2026-12-16T17:00:00Z') / 1000 },
      updated_at: now / 1000,
    });
    expect(parseUsageFile(raw, now)).toEqual([{ type: 'quota_hint', window: '7d', usedPct: 94.1, resetsAt: '2026-12-16T17:00:00.000Z', scope: 'account' }]);
  });

  it('reads the file only when the status line wrote something new', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hub-usage-'));
    const file = join(dir, 'claude-usage.json');
    const later = Math.floor(Date.now() / 1000) + 3600;
    writeFileSync(file, JSON.stringify({ five_hour: { used_percentage: 12, resets_at: later } }));
    const adapter = new ClaudeCodeAdapter({ bin: FAKE, usageFile: file });
    expect(await adapter.readQuota()).toMatchObject([{ window: '5h', usedPct: 12 }]);
    expect(await adapter.readQuota()).toEqual([]);
    expect(await new ClaudeCodeAdapter({ bin: FAKE, usageFile: join(dir, 'nope.json') }).readQuota()).toEqual([]);
  });
});

describe('how Claude gets the task', () => {
  const input = { runId: 'r1', prompt: 'Fix "it" & go', model: 'claude-haiku-5-5', cwd: tmpdir(), systemAppend: 'Be brief', allowedCommands: ['pnpm test'], effort: 'low' } as RunInput;

  it('keeps the exact arguments on macOS and Linux', () => {
    expect(new ClaudeCodeAdapter({ usageFile: null, promptByStdin: false }).buildArgs(input)).toEqual([
      '-p', 'Fix "it" & go', '--model', 'claude-haiku-5-5', '--output-format', 'stream-json', '--verbose',
      '--permission-mode', 'acceptEdits', '--permission-prompts', 'none',
      '--allowedTools', 'Bash(pnpm test)', 'Bash(pnpm test *)', '--effort', 'low', '--append-system-prompt', 'Be brief',
    ]);
  });

  it('on Windows sends it through stdin and the extra instructions in a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexo-stdin-'));
    const prompt = `${'long & | % ^ "task" ñ\n'.repeat(3_000)}end`;
    const adapter = new ClaudeCodeAdapter({
      bin: FAKE, usageFile: null, promptByStdin: true,
      env: { FAKE_CLI_FIXTURE: fixture('claude-simple.jsonl'), FAKE_CLI_ARGS_OUT: join(dir, 'args.json'), FAKE_CLI_STDIN_OUT: join(dir, 'stdin.txt') },
    });
    const events = await collect(adapter.run({ ...input, prompt }));
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
    expect(readFileSync(join(dir, 'stdin.txt'), 'utf8')).toBe(prompt);
    const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')) as string[];
    expect(args.slice(0, 2)).toEqual(['-p', '--model']);
    expect(args).not.toContain('--append-system-prompt');
    const file = args[args.indexOf('--append-system-prompt-file') + 1]!;
    // Read by the CLI at start; removed when the run ends.
    expect(existsSync(file)).toBe(false);
  });

  it('stops a run cancelled while it is still getting ready', async () => {
    const adapter = new ClaudeCodeAdapter({ bin: FAKE, usageFile: null, promptByStdin: true, env: { FAKE_CLI_HANG: '1' } });
    const events: AdapterEvent[] = [];
    const run = (async () => {
      for await (const e of adapter.run({ runId: 'early', prompt: 'x', cwd: tmpdir(), model: 'claude-haiku-5-5', systemAppend: 'y' } as RunInput)) events.push(e);
    })();
    await adapter.cancel('early');
    await run;
    expect(events).toMatchObject([{ type: 'error', retryable: false }, { type: 'done', ok: false }]);
  }, 5_000);
});
