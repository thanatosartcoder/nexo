import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { slashed } from '../platform';
import type { AdapterEvent, AdapterId, ModelInfo, Provider, ProviderAdapter, RunInput } from '@hub/shared';
import { suggestCommandPrefix } from '../commands';
import { AcpClient } from './client';
import { msg, type Msg } from '@hub/shared';
import { AGENT, RUN_CANCELLED, RUN_LINES } from '../agent-text';

const NOT_IN_LIST = msg('permission.notInList');

export type Json = Record<string, unknown>;

export interface ToolInfo {
  name: string;
  kind?: string;
  title?: string;
  paths: string[];
}

export type Verdict = { allow: boolean; reason?: string; reasonMsg?: Msg; canAlwaysAllow?: boolean };

interface Active {
  client: AcpClient;
  sessionId?: string;
  cancelled: boolean;
}

/** Agents end the turn when a permission is rejected; nudge them to go on (antigravity/NOTES.md). */
const MAX_CONTINUATIONS = 2;
export const QUOTA_RE = /quota|rate.?limit|resource.?exhausted|429|limit reached|límite|insufficient.?(credit|balance)/i;

export function inside(root: string, p: string): boolean {
  const rel = relative(root, resolve(root, p));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export function toolPaths(update: Json): string[] {
  const locs = (update.locations as { path?: string }[] | undefined) ?? [];
  const paths = locs.map((l) => l.path).filter((p): p is string => typeof p === 'string');
  if (paths.length) return paths;
  const raw = (update.rawInput ?? {}) as Json;
  return Object.entries(raw)
    .filter(([k, v]) => /path|file/i.test(k) && typeof v === 'string')
    .map(([, v]) => v as string);
}

/** Agents often name the file only in `locations` or in the title ("File src/a.ts"): put it where `toolLine` looks. */
export function inputWithFile(info: ToolInfo, raw: Json): Json {
  if (info.kind !== 'read' && info.kind !== 'edit') return raw;
  const file = info.paths[0] ?? /^(?:File|Read|Write|Edit|Create) (\S.*)$/.exec(info.title ?? '')?.[1];
  return file && !raw.file_path ? { ...raw, file_path: file } : raw;
}

/** Minimal push/pull queue bridging ACP callbacks into an async iterator. */
class Queue<T> {
  private items: T[] = [];
  private wake?: () => void;
  private ended = false;
  push(item: T) {
    this.items.push(item);
    this.wake?.();
  }
  end() {
    this.ended = true;
    this.wake?.();
  }
  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      if (this.items.length) {
        yield this.items.shift()!;
        continue;
      }
      if (this.ended) return;
      await new Promise<void>((r) => (this.wake = r));
      this.wake = undefined;
    }
  }
}

export function usageEvent(u: Json): AdapterEvent {
  const n = (k: string) => (typeof u[k] === 'number' ? (u[k] as number) : 0);
  return {
    type: 'usage',
    input: n('inputTokens') + n('cachedWriteTokens'),
    output: n('outputTokens'),
    reasoning: n('thoughtTokens'),
    cached: n('cachedReadTokens'),
  };
}

/** Converts the orchestrator's mcp.json into ACP's mcpServers array. */
export function readMcpServers(path?: string): Json[] {
  if (!path) return [];
  const cfg = JSON.parse(readFileSync(path, 'utf8')) as {
    mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>;
  };
  return Object.entries(cfg.mcpServers ?? {}).map(([name, s]) => ({
    name,
    command: s.command,
    args: s.args ?? [],
    env: Object.entries(s.env ?? {}).map(([k, value]) => ({ name: k, value })),
  }));
}

/**
 * An official agent CLI driven through its Agent Client Protocol server. The
 * subclass says how to launch it, which model id to ask for and which tool
 * calls to allow; the run loop (streaming, permissions, nudges after a denial,
 * usage, cancel) is shared. The CLI authenticates itself: Hub IA never sees its
 * credentials.
 */
export abstract class AcpAgentAdapter implements ProviderAdapter {
  abstract readonly id: AdapterId;
  abstract readonly provider: Provider;
  protected readonly running = new Map<string, Active>();

  protected constructor(
    protected readonly bin: string,
    protected readonly env?: NodeJS.ProcessEnv,
  ) {}

  abstract isInstalled(): Promise<boolean>;
  abstract isAuthenticated(): Promise<boolean>;
  abstract listModels(): Promise<ModelInfo[]>;

  /** Arguments that start the ACP server. */
  protected acpArgs(): string[] {
    return ['acp'];
  }
  /** Extra environment for the agent process. */
  protected acpEnv(): NodeJS.ProcessEnv | undefined {
    return this.env;
  }
  protected abstract modelIdFor(input: RunInput): string;
  protected abstract decide(tool: ToolInfo, rawInput: Json, input: RunInput): Verdict;
  protected abstract toolLabel(tool: ToolInfo, rawInput: Json): string;
  /** Requests from the agent other than permissions (e.g. fs/write_text_file). */
  protected clientRequest(method: string, _params: Json): unknown {
    throw new Error(`unsupported method: ${method}`);
  }
  /** After a run that was not cancelled (e.g. read the quota). */
  protected async afterRun(_input: RunInput): Promise<AdapterEvent[]> {
    return [];
  }

  async *run(input: RunInput): AsyncIterable<AdapterEvent> {
    const q = new Queue<AdapterEvent>();
    const tools = new Map<string, ToolInfo>();
    const modelId = this.modelIdFor(input);
    let textBuf = '';
    let lastMessage = '';
    /** Denials since the agent last said anything. */
    let deniedSinceText: string[] = [];
    /** Session cost so far, when the agent reports it (OpenCode's usage_update). */
    let costUsd: number | undefined;

    const flushText = (all: boolean) => {
      const cut = all ? textBuf.length : textBuf.lastIndexOf('\n') + 1;
      if (cut <= 0) return;
      const chunk = textBuf.slice(0, cut);
      textBuf = textBuf.slice(cut);
      if (chunk.trim()) q.push({ type: 'text', chunk });
    };

    const onUpdate = (u: Json) => {
      switch (u.sessionUpdate) {
        case 'usage_update': {
          const cost = u.cost as { amount?: number; currency?: string } | undefined;
          if (typeof cost?.amount === 'number' && (cost.currency ?? 'USD') === 'USD') costUsd = cost.amount;
          break;
        }
        case 'agent_message_chunk': {
          const text = ((u.content ?? {}) as { text?: string }).text ?? '';
          textBuf += text;
          lastMessage += text;
          if (text.trim()) deniedSinceText = [];
          flushText(false);
          break;
        }
        case 'tool_call': {
          flushText(true);
          lastMessage = '';
          const raw = (u.rawInput ?? {}) as Json;
          const info: ToolInfo = {
            name: String(u.name ?? ''),
            kind: u.kind as string | undefined,
            title: u.title as string | undefined,
            paths: toolPaths(u),
          };
          tools.set(String(u.toolCallId), info);
          q.push({ type: 'tool', name: this.toolLabel(info, raw), input: inputWithFile(info, raw), id: String(u.toolCallId) });
          break;
        }
        case 'tool_call_update': {
          const info = tools.get(String(u.toolCallId));
          if (!info) break;
          if (u.locations) info.paths = toolPaths(u);
          if (u.status === 'completed' || u.status === 'failed') q.push({ type: 'tool_end', id: String(u.toolCallId) });
          if (u.status === 'completed' && info.kind === 'edit') {
            for (const p of info.paths) {
              const rel = relative(input.cwd, resolve(input.cwd, p));
              if (!rel.startsWith('..') && !isAbsolute(rel)) q.push({ type: 'file_changed', path: slashed(rel) });
            }
          } else if (u.status === 'failed') {
            flushText(true);
            q.push({ type: 'text', chunk: `${RUN_LINES.toolFailed(info.title ?? info.name)}\n` });
          }
          break;
        }
      }
    };

    const onRequest = async (method: string, params: Json): Promise<unknown> => {
      if (method !== 'session/request_permission') return this.clientRequest(method, params);
      const call = (params.toolCall ?? {}) as Json;
      const known = tools.get(String(call.toolCallId));
      const info: ToolInfo = {
        name: String(call.name ?? known?.name ?? ''),
        kind: (call.kind as string | undefined) ?? known?.kind,
        title: (call.title as string | undefined) ?? known?.title,
        paths: toolPaths(call).length ? toolPaths(call) : (known?.paths ?? []),
      };
      const raw = (call.rawInput ?? {}) as Json;
      let verdict = this.decide(info, raw, input);
      // agy labels MCP calls `execute`: a denied tool is not a shell command the person could approve.
      if (!verdict.allow && info.kind === 'execute' && info.name !== 'call_mcp_tool' && input.approveCommand) {
        const cmd = String(raw.CommandLine ?? raw.command ?? info.title ?? '').trim();
        if (cmd) {
          const suggestedPrefix = verdict.canAlwaysAllow ? suggestCommandPrefix(cmd) : undefined;
          flushText(true);
          q.push({ type: 'text', chunk: `${RUN_LINES.awaitingApproval(cmd)}\n` });
          const decision = await input.approveCommand({
            command: cmd,
            reason: verdict.reason ?? NOT_IN_LIST.message,
            reasonMsg: verdict.reasonMsg ?? NOT_IN_LIST,
            suggestedPrefix,
            canAlwaysAllow: Boolean(verdict.canAlwaysAllow && suggestedPrefix),
          });
          if (decision === 'once' || decision === 'always') {
            verdict = { allow: true };
            q.push({
              type: 'text',
              chunk: `${RUN_LINES.approved(decision === 'always', cmd)}\n`,
            });
          }
        }
      }
      const options = (params.options ?? []) as { optionId: string; kind: string }[];
      const pick = options.find((o) => o.kind === (verdict.allow ? 'allow_once' : 'reject_once'));
      if (!verdict.allow) {
        deniedSinceText.push(`${info.title ?? info.name} (${verdict.reason})`);
        flushText(true);
        q.push({ type: 'text', chunk: `${RUN_LINES.denied(info.title ?? info.name, verdict.reason)}\n` });
      }
      return pick ? { outcome: { outcome: 'selected', optionId: pick.optionId } } : { outcome: { outcome: 'cancelled' } };
    };

    const client = new AcpClient(
      this.bin,
      this.acpArgs(),
      { cwd: input.cwd, env: this.acpEnv() },
      (method, params) => {
        if (method === 'session/update') onUpdate((params.update ?? {}) as Json);
      },
      onRequest,
    );
    const active: Active = { client, cancelled: false };
    this.running.set(input.runId, active);

    const driver = (async () => {
      try {
        await client.request('initialize', {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        });
        const session = await client.request<{ sessionId: string }>('session/new', {
          cwd: input.cwd,
          mcpServers: readMcpServers(input.mcpConfigPath),
        });
        active.sessionId = session.sessionId;
        q.push({ type: 'session', sessionId: session.sessionId, model: modelId });
        await client.request('session/set_model', { sessionId: session.sessionId, modelId });

        let text = input.systemAppend ? `${input.systemAppend}\n\n---\n\n${input.prompt}` : input.prompt;
        const total: Json = {};
        let res: { stopReason?: string; usage?: Json } = {};
        for (let turn = 0; ; turn++) {
          deniedSinceText = [];
          res = await client.request<{ stopReason?: string; usage?: Json }>('session/prompt', {
            sessionId: session.sessionId,
            prompt: [{ type: 'text', text }],
          });
          flushText(true);
          for (const [k, v] of Object.entries(res.usage ?? {})) {
            if (typeof v === 'number') total[k] = ((total[k] as number | undefined) ?? 0) + v;
          }
          const stalled = res.stopReason === 'end_turn' && deniedSinceText.length > 0 && !active.cancelled;
          if (!stalled || turn >= MAX_CONTINUATIONS) break;
          q.push({ type: 'text', chunk: `${RUN_LINES.continuing}\n` });
          text = AGENT.continueAfterBlock(deniedSinceText);
        }
        if (Object.keys(total).length) q.push({ ...usageEvent(total), ...(costUsd !== undefined ? { costUsd } : {}) });

        if (res.stopReason === 'cancelled' || active.cancelled) {
          q.push({ type: 'error', message: RUN_CANCELLED, retryable: false });
          q.push({ type: 'done', ok: false });
        } else if (res.stopReason === 'end_turn') {
          q.push({ type: 'done', ok: true, summary: lastMessage.trim() || undefined });
        } else {
          q.push({ type: 'error', message: `the agent stopped: ${res.stopReason ?? 'unknown'}`, retryable: true });
          q.push({ type: 'done', ok: false });
        }
        // Skipped on cancel: a baton pass is waiting for this run to end.
        if (!active.cancelled) for (const e of await this.afterRun(input)) q.push(e);
      } catch (err) {
        flushText(true);
        if (active.cancelled) {
          q.push({ type: 'error', message: RUN_CANCELLED, retryable: false });
        } else {
          const message = (err instanceof Error ? err.message : String(err)) || client.stderrTail();
          q.push({ type: 'error', message, retryable: true, quotaExhausted: QUOTA_RE.test(message) || undefined });
        }
        q.push({ type: 'done', ok: false });
      } finally {
        this.running.delete(input.runId);
        client.kill();
        q.end();
      }
    })();

    yield* q;
    await driver;
  }

  async cancel(runId: string): Promise<void> {
    const a = this.running.get(runId);
    if (!a) return;
    a.cancelled = true;
    if (a.sessionId) a.client.notify('session/cancel', { sessionId: a.sessionId });
    // If the agent doesn't wind down promptly, stop the process.
    setTimeout(() => a.client.kill(), 3_000).unref();
  }
}
