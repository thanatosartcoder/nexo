import { BROWSER_SERVER, BROWSER_TOOLS } from '../browser-tools';
import { claudeBashRules } from '../commands';
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AdapterEvent, ModelInfo, ProviderAdapter, RunInput, StructuredRequest, UsageEvent } from '@hub/shared';
import { isWindows, stop } from '../platform';
import { probe, spawnLines } from '../process';
import { ClaudeStreamParser } from './parser';
import { RUN_CANCELLED } from '../agent-text';

export interface ClaudeCodeOptions {
  /** Path to the official `claude` binary (tests point this at fake-cli). */
  bin?: string;
  /** Extra env for the child, e.g. FAKE_CLI_FIXTURE in tests. */
  env?: NodeJS.ProcessEnv;
  /** File the Hub IA status line writes (scripts/claude-statusline.sh); null disables it. */
  usageFile?: string | null;
  /** Send the task through stdin: Windows limits the command line. Defaults to the system's way. */
  promptByStdin?: boolean;
}

type UsageWindow = { used_percentage?: number; resets_at?: number } | null | undefined;

/** Reads the usage the status line saved: free, no model request (ADR-0011). */
export function parseUsageFile(raw: string, now = Date.now()): AdapterEvent[] {
  const data = JSON.parse(raw) as { five_hour?: UsageWindow; seven_day?: UsageWindow };
  const out: AdapterEvent[] = [];
  for (const [w, window] of [
    [data.five_hour, '5h'],
    [data.seven_day, '7d'],
  ] as const) {
    if (!w || typeof w.used_percentage !== 'number') continue;
    // A window past its reset says nothing about the new one.
    if (typeof w.resets_at === 'number' && w.resets_at * 1000 <= now) continue;
    out.push({
      type: 'quota_hint',
      window,
      usedPct: Math.round(w.used_percentage * 10) / 10,
      resetsAt: typeof w.resets_at === 'number' ? new Date(w.resets_at * 1000).toISOString() : undefined,
      scope: 'account',
    });
  }
  return out;
}

const MODELS: ModelInfo[] = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'claude' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'claude' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'claude' },
];

/**
 * Runs the official Claude Code CLI headless (SPEC §5.1). Never touches its
 * OAuth tokens: the CLI authenticates itself with the user's subscription.
 */
export class ClaudeCodeAdapter implements ProviderAdapter {
  readonly id = 'claude-code' as const;
  readonly provider = 'claude' as const;
  private readonly bin: string;
  private readonly env?: NodeJS.ProcessEnv;
  private running = new Map<string, ChildProcess>();
  /** Runs the person stopped: Windows does not report the signal. */
  private cancelled = new Set<string>();
  /** Runs whose files are being written: there is no process to stop yet. */
  private starting = new Set<string>();
  private readonly usageFile: string | null;
  private readonly promptByStdin: boolean;
  private usageSeen = 0;
  /** Reading the quota is a local file read: cheap enough to do every minute. */
  readonly localQuota = true;

  constructor(opts: ClaudeCodeOptions = {}) {
    this.bin = opts.bin ?? 'claude';
    this.env = opts.env;
    this.promptByStdin = opts.promptByStdin ?? isWindows;
    this.usageFile = opts.usageFile === undefined ? join(homedir(), '.hub', 'claude-usage.json') : opts.usageFile;
  }

  /** Only reports when the status line wrote something new since the last read. */
  async readQuota(): Promise<AdapterEvent[]> {
    if (!this.usageFile) return [];
    try {
      const { mtimeMs } = await stat(this.usageFile);
      if (mtimeMs <= this.usageSeen) return [];
      this.usageSeen = mtimeMs;
      return parseUsageFile(await readFile(this.usageFile, 'utf8'));
    } catch {
      return [];
    }
  }

  async isInstalled(): Promise<boolean> {
    return (await probe(this.bin, ['--version'])).ok;
  }

  /** `claude auth status` is not relied on; a missing login shows up as a run error. */
  async isAuthenticated(): Promise<boolean> {
    return this.isInstalled();
  }

  async listModels(): Promise<ModelInfo[]> {
    return MODELS;
  }

  /** `systemFile` holds the extra instructions when they don't go in the command line. */
  buildArgs(input: RunInput, systemFile?: string): string[] {
    const args = [
      '-p',
      ...(this.promptByStdin ? [] : [input.prompt]),
      '--model',
      input.model,
      '--output-format',
      'stream-json',
      '--verbose',
      '--permission-mode',
      'acceptEdits',
      '--permission-prompts',
      'none',
    ];
    // Without an approval surface, anything not allowed explicitly is denied (ADR-0005, ADR-0008).
    const allowed = [
      ...(input.mcpConfigPath ? ['mcp__context-hub'] : []),
      ...(input.browser ? BROWSER_TOOLS.map((t) => `mcp__${BROWSER_SERVER}__${t}`) : []),
      ...claudeBashRules(input.allowedCommands ?? []),
    ];
    if (input.mcpConfigPath) args.push('--mcp-config', input.mcpConfigPath, '--strict-mcp-config');
    if (allowed.length) args.push('--allowedTools', ...allowed);
    if (input.effort) args.push('--effort', input.effort);
    if (systemFile) args.push('--append-system-prompt-file', systemFile);
    else if (input.systemAppend) args.push('--append-system-prompt', input.systemAppend);
    return args;
  }

  async *run(input: RunInput): AsyncIterable<AdapterEvent> {
    const parser = new ClaudeStreamParser(input.cwd);
    if (this.promptByStdin) this.starting.add(input.runId);
    const dir = this.promptByStdin && input.systemAppend ? await mkdtemp(join(tmpdir(), 'nexo-claude-')) : undefined;
    const systemFile = dir && join(dir, 'system.txt');
    try {
      if (systemFile) await writeFile(systemFile, input.systemAppend!, { mode: 0o600 });
      this.starting.delete(input.runId);
      if (this.cancelled.delete(input.runId)) {
        yield { type: 'error', message: RUN_CANCELLED, retryable: false };
        yield { type: 'done', ok: false };
        return;
      }
      for await (const item of spawnLines({
        bin: this.bin,
        args: this.buildArgs(input, systemFile),
        cwd: input.cwd,
        env: this.env,
        stdin: this.promptByStdin ? input.prompt : undefined,
        onSpawn: (child) => this.running.set(input.runId, child),
      })) {
        if (item.kind === 'line') {
          yield* parser.push(item.line);
          continue;
        }
        this.running.delete(input.runId);
        const stopped = this.cancelled.delete(input.runId);
        if (!parser.done) {
          const cancelled = stopped || item.signal === 'SIGTERM';
          yield {
            type: 'error',
            message: cancelled ? RUN_CANCELLED : item.stderr.trim() || `claude exited with code ${item.code}`,
            retryable: !cancelled,
          };
          yield { type: 'done', ok: false };
        }
      }
    } finally {
      this.starting.delete(input.runId);
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  }

  async cancel(runId: string): Promise<void> {
    const child = this.running.get(runId);
    if (!child && !this.starting.has(runId)) return;
    this.cancelled.add(runId);
    if (child) stop(child);
  }

  /** `claude -p --output-format json --json-schema` puts the object in `structured_output`. */
  async structured(req: StructuredRequest): Promise<{ output: unknown; usage?: UsageEvent }> {
    const args = ['-p', ...(this.promptByStdin ? [] : [req.prompt]), '--model', req.model, '--output-format', 'json', '--json-schema', JSON.stringify(req.schema), '--tools', ''];
    const res = await probe(this.bin, args, 90_000, req.cwd, this.env, this.promptByStdin ? req.prompt : undefined);
    if (!res.ok) throw new Error('claude did not answer the classification');
    const d = JSON.parse(res.stdout.trim().split('\n').at(-1)!) as {
      structured_output?: unknown;
      result?: string;
      total_cost_usd?: number;
      usage?: { input_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number; output_tokens?: number };
    };
    const u = d.usage ?? {};
    return {
      output: d.structured_output ?? d.result,
      usage: {
        type: 'usage',
        input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        output: u.output_tokens ?? 0,
        cached: u.cache_read_input_tokens ?? 0,
        costUsd: d.total_cost_usd,
      },
    };
  }
}
