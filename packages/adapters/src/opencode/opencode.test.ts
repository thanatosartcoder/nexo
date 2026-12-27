import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { AdapterEvent } from '@hub/shared';
import { LOCAL_PROVIDER_ID, OPENCODE_PERMISSIONS, opencodeConfig, OpenCodeAdapter, decideOpencode, opencodeLabel, parseOpencodeModels } from './adapter';

const root = fileURLToPath(new URL('../..', import.meta.url));
const FAKE = join(root, 'bin', 'fake-acp.mjs');

async function collect(it: AsyncIterable<AdapterEvent>): Promise<AdapterEvent[]> {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

describe('OpenCode models', () => {
  it('parses `opencode models` and labels each group', () => {
    const models = parseOpencodeModels('opencode/deepseek-v4.1-flash-free\nopencode-go/glm-5.4\nminimax-coding-plan/MiniMax-M3.1-Flash\n\nnot a model\n');
    expect(models.map((m) => [m.id, m.label, m.provider])).toEqual([
      ['opencode/deepseek-v4.1-flash-free', 'Deepseek V4.1 Flash (free) · OpenCode Zen', 'opencode'],
      ['opencode-go/glm-5.4', 'Glm 5.4 · OpenCode Go', 'opencode'],
      ['minimax-coding-plan/MiniMax-M3.1-Flash', 'MiniMax M3.1 Flash · MiniMax', 'opencode'],
    ]);
    expect(opencodeLabel('acme/x')).toBe('X · acme');
  });
});

describe('opencodeConfig', () => {
  it('keeps the ask-everything policy and injects the local provider', () => {
    expect(opencodeConfig()).toBe(OPENCODE_PERMISSIONS);
    expect(JSON.parse(opencodeConfig())).toEqual({ permission: { '*': 'ask' } });
    const c = JSON.parse(opencodeConfig({ baseUrl: 'http://localhost:11434/v1', models: ['qwen2.5-coder:14b'] }));
    expect(c.permission).toEqual({ '*': 'ask' });
    expect(c.provider[LOCAL_PROVIDER_ID]).toEqual({
      npm: '@ai-sdk/openai-compatible',
      name: 'Local',
      options: { baseURL: 'http://localhost:11434/v1' },
      models: { 'qwen2.5-coder:14b': { name: 'qwen2.5-coder:14b', tool_call: true } },
    });
  });
  it('passes the api key only when set', () => {
    expect(JSON.parse(opencodeConfig({ baseUrl: 'u', apiKey: 'k', models: [] })).provider[LOCAL_PROVIDER_ID].options).toEqual({ baseURL: 'u', apiKey: 'k' });
  });
});

describe('decideOpencode', () => {
  const cwd = '/repo/.hub/worktrees/t1';
  const tool = (kind: string, title: string, paths: string[] = []) => ({ name: '', kind, title, paths });
  it('allows safe commands, worktree files and the Context Hub', () => {
    expect(decideOpencode(tool('execute', 'ls src'), { command: 'ls src' }, cwd, ['ls']).allow).toBe(true);
    expect(decideOpencode(tool('edit', 'x', [`${cwd}/src/a.ts`]), {}, cwd).allow).toBe(true);
    expect(decideOpencode(tool('search', 'grep'), { pattern: 'x' }, cwd).allow).toBe(true);
    expect(decideOpencode(tool('other', 'context-hub_write_handoff'), {}, cwd).allow).toBe(true);
  });
  it('denies other commands, paths outside, other MCP servers, skills and the web', () => {
    expect(decideOpencode(tool('execute', 'rm -rf /'), { command: 'rm -rf /' }, cwd, ['ls']).allow).toBe(false);
    expect(decideOpencode(tool('edit', 'x', ['/etc/hosts']), {}, cwd).allow).toBe(false);
    expect(decideOpencode(tool('other', 'github_create_issue'), {}, cwd).allow).toBe(false);
    expect(decideOpencode(tool('other', 'skill'), {}, cwd).allow).toBe(false);
    expect(decideOpencode(tool('fetch', 'https://example.com'), {}, cwd).allow).toBe(false);
  });
});

describe('OpenCodeAdapter', () => {
  it('runs through ACP with every tool set to ask, and applies the Hub policy', async () => {
    const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'oc-')));
    const log = join(cwd, 'acp-log.jsonl');
    const adapter = new OpenCodeAdapter({
      bin: FAKE,
      env: { FAKE_ACP_LOG: log, FAKE_ACP_FIXTURE: join(root, 'fixtures', 'opencode-edit.jsonl'), FAKE_ACP_ENV: 'OPENCODE_CONFIG_CONTENT' },
    });
    const events = await collect(
      adapter.run({ runId: 'r1', prompt: 'crea resta', model: 'opencode/deepseek-v4.1-flash-free', cwd, allowedCommands: ['ls'] }),
    );
    const sent = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
    expect(sent[0]).toEqual({ env: { OPENCODE_CONFIG_CONTENT: OPENCODE_PERMISSIONS } });
    expect(sent.find((m) => m.method === 'session/set_model').params.modelId).toBe('opencode/deepseek-v4.1-flash-free');
    const answers = sent.filter((m) => m.result?.outcome).map((m) => m.result.outcome.optionId);
    expect(answers).toEqual(['once', 'once', 'reject', 'once']);
    expect(sent.some((m) => m.result === null && m.id)).toBe(true); // fs/write_text_file acknowledged
    expect(events.filter((e) => e.type === 'tool').map((e) => (e as { name: string }).name)).toEqual([
      'bash',
      'mcp__context-hub__get_project_context',
      'webfetch',
      'write',
    ]);
    expect(events).toContainEqual({ type: 'file_changed', path: 'src/resta.ts' });
    expect(events).toContainEqual({ type: 'usage', input: 131, output: 23, reasoning: 0, cached: 35072, costUsd: 0.0042 });
    expect(events.at(-1)).toMatchObject({ type: 'done', ok: true, summary: 'Creé src/resta.ts.' });
  });

  it('lists models with `opencode models`', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oc-m-'));
    const file = join(dir, 'models.txt');
    writeFileSync(file, 'minimax-coding-plan/MiniMax-M3\n');
    const adapter = new OpenCodeAdapter({ bin: FAKE, env: { FAKE_MODELS: file } });
    expect(await adapter.listModels()).toEqual([{ id: 'minimax-coding-plan/MiniMax-M3', label: 'MiniMax M3 · MiniMax', provider: 'opencode' }]);
  });
});
