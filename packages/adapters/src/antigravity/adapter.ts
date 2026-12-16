import { commandVerdict } from '../commands';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AdapterEvent, ModelInfo, RunInput, StructuredRequest, UsageEvent } from '@hub/shared';
import { probe } from '../process';
import { AcpAgentAdapter, inside, type Json, type ToolInfo, type Verdict } from '../acp/agent';
import { parseAgyUsage } from './usage';

export interface AntigravityOptions {
  /** Path to the official `agy` binary (tests point this at fake-acp). */
  bin?: string;
  env?: NodeJS.ProcessEnv;
  /** Read the real quota with `agy -p /usage` after each run. Default true. */
  quotaCheck?: boolean;
}

const MODELS: ModelInfo[] = [
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', provider: 'gemini' },
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', provider: 'gemini' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini' },
];

const LEVEL = /-(low|medium|high|xhigh)$/;

/** The agy model id carries the effort level: gemini-4-neon + medium → gemini-4-neon-medium. */
export function agyModelId(model: string, effort?: string): string {
  return LEVEL.test(model) ? model : `${model}-${effort ?? 'medium'}`;
}

/** Built-in Antigravity progress/planning tools that never touch the filesystem or network. */
const SAFE_INTERNAL_TOOLS = new Set(['update_steps', 'todo_write']);

/** Hub IA's permission policy for agy (antigravity/NOTES.md). */
export function decidePermission(tool: ToolInfo, rawInput: Json, cwd: string, allowedCommands: readonly string[] = []): Verdict {
  if (SAFE_INTERNAL_TOOLS.has(tool.name) || tool.kind === 'think') {
    return { allow: true };
  }
  if (tool.name === 'call_mcp_tool') {
    return rawInput.ServerName === 'context-hub'
      ? { allow: true }
      : { allow: false, reason: `servidor MCP no autorizado (${String(rawInput.ServerName)})` };
  }
  if (tool.kind === 'execute') {
    // agy sends the command line in rawInput.CommandLine (fixtures/acp-*.jsonl); Cwd when it sets one.
    const cmd = String(rawInput.CommandLine ?? rawInput.command ?? '');
    const runCwd = typeof rawInput.Cwd === 'string' ? rawInput.Cwd : undefined;
    return commandVerdict(cmd, allowedCommands, cwd, runCwd);
  }
  if (!['read', 'edit', 'delete', 'move', 'search'].includes(tool.kind ?? '')) {
    return { allow: false, reason: `tipo de herramienta no permitido (${tool.kind ?? tool.name})` };
  }
  if (!tool.paths.length) return { allow: false, reason: 'herramienta sin rutas declaradas' };
  const root = resolve(cwd);
  const schemas = join(homedir(), '.gemini', 'antigravity-cli', 'mcp');
  const ok = tool.paths.every((p) => inside(root, p) || (tool.kind === 'read' && inside(schemas, p)));
  return ok ? { allow: true } : { allow: false, reason: 'ruta fuera del worktree de la tarea' };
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

  constructor(opts: AntigravityOptions = {}) {
    super(opts.bin ?? 'agy', opts.env);
    this.quotaCheck = opts.quotaCheck ?? true;
  }

  async isInstalled(): Promise<boolean> {
    return (await probe(this.bin, ['--version'])).ok;
  }

  /** A missing login shows up as an ACP error on session/new. */
  async isAuthenticated(): Promise<boolean> {
    return this.isInstalled();
  }

  async listModels(): Promise<ModelInfo[]> {
    return MODELS;
  }

  protected modelIdFor(input: RunInput): string {
    return agyModelId(input.model, input.effort);
  }

  protected decide(tool: ToolInfo, rawInput: Json, input: RunInput): Verdict {
    return decidePermission(tool, rawInput, input.cwd, input.allowedCommands);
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
    const args = ['-p', req.prompt, '--model', agyModelId(req.model, 'low'), '--output-format', 'json', '--json-schema', JSON.stringify(req.schema)];
    const res = await probe(this.bin, args, 90_000, req.cwd, this.env);
    if (!res.ok) throw new Error('agy no respondió a la clasificación');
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
