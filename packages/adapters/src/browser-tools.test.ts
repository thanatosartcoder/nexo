import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { ProviderAdapter } from '@hub/shared';
import { AntigravityAdapter, decidePermission } from './antigravity/adapter';
import { BROWSER_TOOLS } from './browser-tools';
import { ClaudeCodeAdapter } from './claude-code/adapter';
import { OpenCodeAdapter, decideOpencode } from './opencode/adapter';

const DENIED = ['browser_run_code_unsafe', 'browser_evaluate', 'browser_file_upload', 'browser_drop', 'browser_close', 'browser_network_request'];
const cwd = '/repo/.hub/worktrees/t1';
const agy = (tool: string, browser?: boolean) =>
  decidePermission({ name: 'call_mcp_tool', kind: 'execute', paths: [] }, { ServerName: 'browser', ToolName: tool }, cwd, [], browser).allow;
const oc = (tool: string, browser?: boolean) => decideOpencode({ name: '', kind: 'other', title: `browser_${tool}`, paths: [] }, {}, cwd, [], browser).allow;
const input = { runId: 'r', prompt: 'p', model: 'm', cwd, mcpConfigPath: '/x/mcp.json' };

const FAKE = fileURLToPath(new URL('../bin/fake-acp.mjs', import.meta.url));

/** Replays one permission request through a real adapter run and returns the option it picked. */
async function replay(make: (env: NodeJS.ProcessEnv) => ProviderAdapter, toolCall: object, browser?: boolean) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'browser-')));
  const script = join(dir, 'script.jsonl');
  const log = join(dir, 'log.jsonl');
  const options = [{ optionId: 'allow', kind: 'allow_once' }, { optionId: 'deny', kind: 'reject_once' }];
  writeFileSync(script, `${JSON.stringify({ permission: { toolCall, options } })}\n`);
  let asked = 0;
  const approveCommand = async () => (asked++, 'once' as const);
  const adapter = make({ FAKE_ACP_FIXTURE: script, FAKE_ACP_LOG: log });
  for await (const _ of adapter.run({ runId: 'r', prompt: 'p', model: 'm', cwd: dir, browser, approveCommand }));
  const picked = readFileSync(log, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => (JSON.parse(l) as { result?: { outcome?: { optionId?: string } } }).result?.outcome?.optionId)
    .find(Boolean);
  return { picked, asked };
}

describe('browser tools', () => {
  it('allows the list only when the step uses the browser', () => {
    for (const tool of BROWSER_TOOLS) {
      expect(agy(tool, true)).toBe(true);
      expect(oc(tool, true)).toBe(true);
      expect(agy(tool)).toBe(false);
      expect(oc(tool)).toBe(false);
    }
  });
  it('lets the agent search the page', () => {
    expect(agy('browser_find', true)).toBe(true);
    expect(oc('browser_find', true)).toBe(true);
    expect(new ClaudeCodeAdapter({ usageFile: null }).buildArgs({ ...input, browser: true })).toContain('mcp__browser__browser_find');
  });
  it('never allows code execution, uploads, closing or request headers', () => {
    for (const tool of DENIED) {
      expect(BROWSER_TOOLS).not.toContain(tool);
      expect(agy(tool, true)).toBe(false);
      expect(oc(tool, true)).toBe(false);
    }
  });
  it('passes each tool to Claude by name', () => {
    const adapter = new ClaudeCodeAdapter({ usageFile: null });
    const on = adapter.buildArgs({ ...input, browser: true });
    expect(on).toContain('mcp__browser__browser_navigate');
    expect(on).not.toContain('mcp__browser');
    expect(on.join(' ')).not.toContain('browser_evaluate');
    expect(adapter.buildArgs(input).join(' ')).not.toContain('mcp__browser');
  });
  it('applies the run flag during agy sessions and never offers a denied tool as a command', async () => {
    const make = (env: NodeJS.ProcessEnv) => new AntigravityAdapter({ bin: FAKE, quotaCheck: false, env });
    const call = (ToolName: string) => ({ toolCallId: '1', name: 'call_mcp_tool', title: ToolName, kind: 'execute', rawInput: { ServerName: 'browser', ToolName } });
    expect(await replay(make, call('browser_click'), true)).toEqual({ picked: 'allow', asked: 0 });
    expect(await replay(make, call('browser_click'))).toEqual({ picked: 'deny', asked: 0 });
    expect(await replay(make, call('browser_evaluate'), true)).toEqual({ picked: 'deny', asked: 0 });
  });
  it('applies the run flag during OpenCode sessions', async () => {
    const make = (env: NodeJS.ProcessEnv) => new OpenCodeAdapter({ bin: FAKE, env });
    const call = { toolCallId: '1', kind: 'other', title: 'browser_browser_click', rawInput: {} };
    expect((await replay(make, call, true)).picked).toBe('allow');
    expect((await replay(make, call)).picked).toBe('deny');
  });
});
