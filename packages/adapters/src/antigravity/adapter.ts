import { BROWSER_SERVER, isBrowserTool } from '../browser-tools';
import { commandVerdict } from '../commands';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AdapterEvent, ModelInfo, RunInput, StructuredRequest, UsageEvent } from '@hub/shared';
import { probe } from '../process';
import { AcpAgentAdapter, inside, type Json, type ToolInfo, type Verdict } from '../acp/agent';
import { parseAgyUsage } from './usage';
import { AGENT } from '../agent-text';
import { FALLBACK_MODELS, agyModelId, parseAgyModels } from './models';

export { agyModelId };

const MODELS_TTL_MS = 60 * 60 * 1000;

export interface AntigravityOptions {
  /** Path to the official `agy` binary (tests point this at fake-acp). */
  bin?: string;
  env?: NodeJS.ProcessEnv;
  /** Read the real quota with `agy -p /usage` after each run. Default true. */
  quotaCheck?: boolean;
  /** Clock for the model-list cache (tests). */
  now?: () => number;
}

/** Built-in Antigravity progress/planning tools that never touch the filesystem or network. */
const SAFE_INTERNAL_TOOLS = new Set(['update_steps', 'todo_write']);

/** Hub IA's permission policy for agy (antigravity/NOTES.md). */
export function decidePermission(
  tool: ToolInfo,
  rawInput: Json,
  cwd: string,
  allowedCommands: readonly string[] = [],
  browser = false,
): Verdict {
  if (SAFE_INTERNAL_TOOLS.has(tool.name) || tool.kind === 'think') {
    return { allow: true };
  }
  if (tool.name === 'call_mcp_tool') {
    if (rawInput.ServerName === 'context-hub') return { allow: true };
    if (browser && rawInput.ServerName === BROWSER_SERVER) {
      const name = String(rawInput.ToolName ?? '');
      return isBrowserTool(name) ? { allow: true } : { allow: false, reason: AGENT.deny.tool(name) };
    }
    return { allow: false, reason: AGENT.deny.mcpServer(String(rawInput.ServerName)) };
  }
  if (tool.kind === 'execute') {
    // agy sends the command line in rawInput.CommandLine (fixtures/acp-*.jsonl); Cwd when it sets one.
    const cmd = String(rawInput.CommandLine ?? rawInput.command ?? '');
    const runCwd = typeof rawInput.Cwd === 'string' ? rawInput.Cwd : undefined;
    return commandVerdict(cmd, allowedCommands, cwd, runCwd);
  }
  if (!['read', 'edit', 'delete', 'move', 'search'].includes(tool.kind ?? '')) {
    return { allow: false, reason: AGENT.deny.toolKind(tool.kind ?? tool.name) };
  }
  if (!tool.paths.length) return { allow: false, reason: AGENT.deny.noPaths };
  const root = resolve(cwd);
  const schemas = join(homedir(), '.gemini', 'antigravity-cli', 'mcp');
  const ok = tool.paths.every((p) => inside(root, p) || (tool.kind === 'read' && inside(schemas, p)));
  return ok ? { allow: true } : { allow: false, reason: AGENT.deny.outsideWorktree };
}

/**
 * Runs the official Antigravity CLI through its Agent Client Protocol server
 * (`agy acp`), which is the only mode that accepts per-session MCP servers.
 * Never touches its OAuth credentials: agy authenticates itself.
 */
export class AntigravityAdapter extends AcpAgentAdapter {
  readonly id = 'antigravity' as const;
  readonly provider = 'gemini' as const;
  private readonly quotaCheck: boolean;
  private readonly now: () => number;
  private cache?: { at: number; models: ModelInfo[] };
  /** Effort variants of the last successful parse; independent of the TTL. */
  private variants?: Map<string, string[]>;
  private inflight?: Promise<ModelInfo[]>;

  constructor(opts: AntigravityOptions = {}) {
    super(opts.bin ?? 'agy', opts.env);
    this.quotaCheck = opts.quotaCheck ?? true;
    this.now = opts.now ?? Date.now;
  }

  async isInstalled(): Promise<boolean> {
    return (await probe(this.bin, ['--version'])).ok;
  }

  /** A missing login shows up as an ACP error on session/new. */
  async isAuthenticated(): Promise<boolean> {
    return this.isInstalled();
  }

  /**
   * Gemini models from `agy models`, cached for 1 h. A failed or empty answer returns FALLBACK_MODELS
   * without caching it, so the next call asks agy again. Concurrent cold calls share one probe.
   */
  listModels(): Promise<ModelInfo[]> {
    if (this.cache && this.now() - this.cache.at < MODELS_TTL_MS) return Promise.resolve(this.cache.models);
    this.inflight ??= this.fetchModels().finally(() => (this.inflight = undefined));
    return this.inflight;
  }

  private async fetchModels(): Promise<ModelInfo[]> {
    const res = await probe(this.bin, ['models'], 20_000, undefined, this.env);
    const parsed = res.ok ? parseAgyModels(res.stdout) : undefined;
    if (!parsed?.models.length) return FALLBACK_MODELS;
    this.variants = parsed.variants;
    this.cache = { at: this.now(), models: parsed.models };
    return parsed.models;
  }

  /** Expires the cached list so the next listModels() asks agy again (`models.refresh`). The last good variants are kept. */
  clearModelCache(): void {
    this.cache = undefined;
  }

  protected modelIdFor(input: RunInput): string {
    return agyModelId(input.model, input.effort, this.variants);
  }

  protected decide(tool: ToolInfo, rawInput: Json, input: RunInput): Verdict {
    return decidePermission(tool, rawInput, input.cwd, input.allowedCommands, input.browser);
  }

  protected toolLabel(tool: ToolInfo, raw: Json): string {
    if (tool.name === 'call_mcp_tool') return `mcp__${String(raw.ServerName)}__${String(raw.ToolName)}`;
    return tool.name || tool.title || 'herramienta';
  }

  protected async afterRun(input: RunInput): Promise<AdapterEvent[]> {
    return this.quotaCheck ? this.readQuota(input.cwd) : [];
  }

  /** `agy -p --json-schema` may wrap the object in prose: the router parses the text. */
  async structured(req: StructuredRequest): Promise<{ output: unknown; usage?: UsageEvent }> {
    const args = ['-p', req.prompt, '--model', agyModelId(req.model, 'low', this.variants), '--output-format', 'json', '--json-schema', JSON.stringify(req.schema)];
    const res = await probe(this.bin, args, 90_000, req.cwd, this.env);
    if (!res.ok) throw new Error('agy did not answer the classification');
    const d = JSON.parse(res.stdout) as {
      response?: string;
      usage?: { input_tokens?: number; output_tokens?: number; thinking_tokens?: number; cache_read_tokens?: number };
    };
    const u = d.usage ?? {};
    return {
      output: d.response,
      usage: { type: 'usage', input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, reasoning: u.thinking_tokens ?? 0, cached: u.cache_read_tokens ?? 0 },
    };
  }

  /** Real per-group quota from `agy -p /usage` (best-effort). */
  async readQuota(cwd: string): Promise<AdapterEvent[]> {
    const res = await probe(this.bin, ['-p', '/usage', '--output-format', 'json'], 20_000, cwd, this.env);
    if (!res.ok) return [];
    try {
      return parseAgyUsage(JSON.parse(res.stdout));
    } catch {
      return [];
    }
  }
}
