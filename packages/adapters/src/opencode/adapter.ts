import { BROWSER_SERVER, isBrowserTool } from '../browser-tools';
import { commandVerdict } from '../commands';
import { resolve } from 'node:path';
import type { ModelInfo, RunInput } from '@hub/shared';
import { probe } from '../process';
import { AcpAgentAdapter, inside, type Json, type ToolInfo, type Verdict } from '../acp/agent';
import { AGENT } from '../agent-text';

export interface OpenCodeOptions {
  /** Path to the official `opencode` binary (tests point this at fake-acp). */
  bin?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * By default OpenCode runs every tool without asking (opencode/NOTES.md). Hub IA
 * makes it ask for everything, so its own policy decides: commands from the safe
 * list, files inside the worktree, and the Context Hub. Passed inline: the user's
 * own opencode config is not touched.
 */
export const OPENCODE_PERMISSIONS = JSON.stringify({ permission: { '*': 'ask' } });

/** Provider id under which Nexo injects the local OpenAI-compatible server into OpenCode. */
export const LOCAL_PROVIDER_ID = 'nexo-local';

export interface InjectedProvider {
  baseUrl: string;
  apiKey?: string;
  models: string[];
}

/** JSON for `OPENCODE_CONFIG_CONTENT`: the ask-everything policy, plus the local provider when given. */
export function opencodeConfig(local?: InjectedProvider): string {
  const permission = { '*': 'ask' };
  if (!local) return JSON.stringify({ permission });
  return JSON.stringify({
    permission,
    provider: {
      [LOCAL_PROVIDER_ID]: {
        npm: '@ai-sdk/openai-compatible',
        name: 'Local',
        options: { baseURL: local.baseUrl, ...(local.apiKey ? { apiKey: local.apiKey } : {}) },
        models: Object.fromEntries(local.models.map((id) => [id, { name: id, tool_call: true }])),
      },
    },
  });
}

const GROUPS: Record<string, string> = {
  opencode: 'OpenCode Zen',
  'opencode-go': 'OpenCode Go',
  'minimax-coding-plan': 'MiniMax',
};

/** "minimax-coding-plan/MiniMax-M3.1-Flash" → "MiniMax M3.1 Flash · MiniMax". */
export function opencodeLabel(id: string): string {
  const [group = '', ...rest] = id.split('/');
  const name = rest
    .join('/')
    .replace(/-free$/, '')
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  const free = id.endsWith('-free') ? ' (free)' : '';
  return `${name}${free} · ${GROUPS[group] ?? group}`;
}

/** `opencode models` prints one provider/model id per line. */
export function parseOpencodeModels(stdout: string): ModelInfo[] {
  return stdout
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[\w.-]+\/[\w.:/-]+$/.test(l))
    .map((id) => ({ id, label: opencodeLabel(id), provider: 'opencode' as const }));
}

/** Hub IA's permission policy for OpenCode tool calls (opencode/NOTES.md). */
export function decideOpencode(
  tool: ToolInfo,
  rawInput: Json,
  cwd: string,
  allowedCommands: readonly string[] = [],
  browser = false,
): Verdict {
  const title = tool.title ?? tool.name;
  if (tool.kind === 'execute') {
    const cmd = String(rawInput.command ?? '');
    const runCwd = typeof rawInput.cwd === 'string' ? rawInput.cwd : undefined;
    return commandVerdict(cmd, allowedCommands, cwd, runCwd);
  }
  if (tool.kind === 'other' || !tool.kind) {
    // MCP tools arrive as "<server>_<tool>".
    if (title.startsWith('context-hub_')) return { allow: true };
    if (browser && title.startsWith(`${BROWSER_SERVER}_`) && isBrowserTool(title.slice(BROWSER_SERVER.length + 1))) return { allow: true };
    return { allow: false, reason: AGENT.deny.tool(title) };
  }
  if (!['read', 'edit', 'delete', 'move', 'search'].includes(tool.kind)) {
    return { allow: false, reason: AGENT.deny.toolKind(String(tool.kind)) };
  }
  // grep/glob without a path search the session directory: the worktree.
  if (!tool.paths.length) return tool.kind === 'search' ? { allow: true } : { allow: false, reason: AGENT.deny.noPaths };
  const root = resolve(cwd);
  return tool.paths.every((p) => inside(root, p)) ? { allow: true } : { allow: false, reason: AGENT.deny.outsideWorktree };
}

/**
 * OpenCode (SPEC §5.3) through its ACP server (`opencode acp`), the same
 * protocol as Antigravity (ADR-0014). It reaches the providers the user signed
 * into with `opencode providers login` (API keys, Zen, Go); Hub IA never reads
 * those credentials.
 */
export class OpenCodeAdapter extends AcpAgentAdapter {
  readonly id = 'opencode' as const;
  readonly provider = 'opencode' as const;
  private models?: Promise<ModelInfo[]>;

  constructor(opts: OpenCodeOptions = {}) {
    super(opts.bin ?? 'opencode', opts.env);
  }

  async isInstalled(): Promise<boolean> {
    return (await probe(this.bin, ['--version'], 15_000, undefined, this.env)).ok;
  }

  /** Each provider inside OpenCode has its own login; a missing one fails the run with a clear error. */
  async isAuthenticated(): Promise<boolean> {
    return this.isInstalled();
  }

  /** Every model OpenCode can reach; Ajustes chooses which ones Hub IA offers. */
  listModels(): Promise<ModelInfo[]> {
    this.models ??= probe(this.bin, ['models'], 30_000, undefined, this.env).then((r) => (r.ok ? parseOpencodeModels(r.stdout) : []));
    return this.models;
  }

  protected acpEnv(): NodeJS.ProcessEnv {
    return { ...this.env, OPENCODE_CONFIG_CONTENT: opencodeConfig() };
  }

  protected modelIdFor(input: RunInput): string {
    return input.model;
  }

  protected decide(tool: ToolInfo, rawInput: Json, input: RunInput): Verdict {
    return decideOpencode(tool, rawInput, input.cwd, input.allowedCommands, input.browser);
  }

  protected toolLabel(tool: ToolInfo): string {
    const title = tool.title ?? tool.name;
    if (title.startsWith('context-hub_')) return `mcp__context-hub__${title.slice('context-hub_'.length)}`;
    return title || 'herramienta';
  }

  /** OpenCode writes files itself and then tells the client: nothing to do. */
  protected clientRequest(method: string, params: Json): unknown {
    if (method === 'fs/write_text_file') return null;
    return super.clientRequest(method, params);
  }
}

/** OpenCode pointed at the local server: same loop and policy, models served by the injected provider. */
export class LocalAgent extends OpenCodeAdapter {
  constructor(
    opts: OpenCodeOptions,
    private readonly injected: () => InjectedProvider,
  ) {
    super(opts);
  }

  protected acpEnv(): NodeJS.ProcessEnv {
    return { ...this.env, OPENCODE_CONFIG_CONTENT: opencodeConfig(this.injected()) };
  }

  protected modelIdFor(input: RunInput): string {
    return `${LOCAL_PROVIDER_ID}/${input.model.replace(/^local\//, '')}`;
  }
}
