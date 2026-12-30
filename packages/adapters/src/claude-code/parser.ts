import { isAbsolute, relative } from 'node:path';
import { slashed } from '../platform';
import type { AdapterEvent } from '@hub/shared';
import { RUN_LINES } from '../agent-text';

/** Tools whose input.file_path means the agent changed that file. */
const WRITE_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

const LIMIT_TEXT = /usage limit|rate limit|limit reached|limit will reset/i;

interface ContentBlock {
  id?: string;
  type: string;
  text?: string;
  name?: string;
  input?: Record<string, unknown>;
}

interface UnifiedWindow {
  utilization?: number;
  resetsAt?: number;
  status?: string;
}

/**
 * Turns Claude Code `--output-format stream-json` lines into AdapterEvents.
 * Format documented in ./NOTES.md (verified against Claude Code 2.1.346).
 */
export class ClaudeStreamParser {
  private limitRejected = false;
  private finished = false;

  constructor(private readonly cwd: string) {}

  get done(): boolean {
    return this.finished;
  }

  push(line: string): AdapterEvent[] {
    const trimmed = line.trim();
    if (!trimmed) return [];
    let e: Record<string, any>;
    try {
      e = JSON.parse(trimmed);
    } catch {
      // Non-JSON noise on stdout: surface it as plain text so nothing is lost.
      return [{ type: 'text', chunk: trimmed + '\n' }];
    }

    switch (e.type) {
      case 'system':
        if (e.subtype === 'init') {
          return [{ type: 'session', sessionId: e.session_id, model: e.model, cliVersion: e.claude_code_version }];
        }
        return [];
      case 'assistant':
        return this.assistant(e.message?.content ?? []);
      case 'user':
        return this.toolResults(e.message?.content);
      case 'rate_limit_event':
        return this.rateLimit(e.rate_limit_info ?? {});
      case 'result':
        return this.result(e);
      default:
        return [];
    }
  }

  private assistant(content: ContentBlock[]): AdapterEvent[] {
    const out: AdapterEvent[] = [];
    for (const block of content) {
      if (block.type === 'text' && block.text) {
        out.push({ type: 'text', chunk: block.text });
      } else if (block.type === 'tool_use' && block.name) {
        out.push({ type: 'tool', name: block.name, input: block.input, ...(block.id ? { id: block.id } : {}) });
        const file = block.input?.file_path ?? block.input?.notebook_path;
        if (WRITE_TOOLS.has(block.name) && typeof file === 'string') {
          out.push({ type: 'file_changed', path: this.rel(file) });
        }
      }
    }
    return out;
  }

  /** The end of each tool, and its error if any: denied permissions and MCP errors would otherwise go unnoticed. */
  private toolResults(content: unknown): AdapterEvent[] {
    if (!Array.isArray(content)) return [];
    return content
      .filter((b) => b?.type === 'tool_result')
      .flatMap((b): AdapterEvent[] => {
        const end: AdapterEvent[] = typeof b.tool_use_id === 'string' ? [{ type: 'tool_end', id: b.tool_use_id }] : [];
        if (!b.is_error) return end;
        const raw = typeof b.content === 'string' ? b.content : JSON.stringify(b.content);
        return [...end, { type: 'text', chunk: `${RUN_LINES.toolFailed(raw.slice(0, 300))}\n` }];
      });
  }

  private rateLimit(info: { status?: string; isUsingOverage?: boolean; unifiedWindows?: Record<string, UnifiedWindow> }): AdapterEvent[] {
    if (info.status === 'rejected' && !info.isUsingOverage) this.limitRejected = true;
    const out: AdapterEvent[] = [];
    const windows: [string, '5h' | '7d'][] = [
      ['five_hour', '5h'],
      ['seven_day', '7d'],
    ];
    for (const [key, window] of windows) {
      const w = info.unifiedWindows?.[key];
      if (!w || typeof w.utilization !== 'number') continue;
      if (w.status === 'rejected' && !info.isUsingOverage) this.limitRejected = true;
      out.push({
        type: 'quota_hint',
        window,
        usedPct: Math.round(w.utilization * 1000) / 10,
        resetsAt: w.resetsAt ? new Date(w.resetsAt * 1000).toISOString() : undefined,
        scope: 'account',
        // Past the limit with extra usage enabled: the run goes on, billed separately.
        ...(info.isUsingOverage && w.status === 'rejected' ? { overage: true } : {}),
      });
    }
    return out;
  }

  private result(e: Record<string, any>): AdapterEvent[] {
    this.finished = true;
    const u = e.usage ?? {};
    const out: AdapterEvent[] = [
      {
        type: 'usage',
        input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
        output: u.output_tokens ?? 0,
        reasoning: u.output_tokens_details?.thinking_tokens ?? 0,
        cached: u.cache_read_input_tokens ?? 0,
        costUsd: typeof e.total_cost_usd === 'number' ? e.total_cost_usd : undefined,
      },
    ];
    const text = typeof e.result === 'string' ? e.result : '';
    if (e.is_error || e.subtype !== 'success') {
      const quotaExhausted = this.limitRejected || LIMIT_TEXT.test(text);
      out.push({
        type: 'error',
        message: text || `Claude Code ended with ${e.subtype}`,
        retryable: !quotaExhausted,
        quotaExhausted,
      });
      out.push({ type: 'done', ok: false, summary: text });
    } else {
      out.push({ type: 'done', ok: true, summary: text });
    }
    return out;
  }

  private rel(file: string): string {
    if (!isAbsolute(file)) return slashed(file);
    const r = relative(this.cwd, file);
    return r.startsWith('..') || isAbsolute(r) ? file : slashed(r);
  }
}
