import type { Msg } from './messages';
import type { Provider } from './types';

/** 'antigravity' replaces 'gemini-cli' for individual Google plans (antigravity/NOTES.md). */
export type AdapterId = 'claude-code' | 'antigravity' | 'gemini-cli' | 'opencode' | 'local';
export type Effort = 'low' | 'medium' | 'high';

export interface ModelInfo {
  id: string;
  label: string;
  provider: Provider;
}

export interface CommandApprovalRequest {
  command: string;
  /** English (agents read it too); `reasonMsg` is its code for the permission prompt. */
  reason: string;
  reasonMsg?: Msg;
  suggestedPrefix?: string;
  canAlwaysAllow: boolean;
}

export type CommandApprovalDecision = 'once' | 'always' | 'deny';

export interface RunInput {
  runId: string;
  prompt: string;
  model: string;
  /** Worktree the agent works in. */
  cwd: string;
  /** MCP config pointing at the Context Hub. */
  mcpConfigPath?: string;
  /** Extra system instructions (role, handoff bootstrap). */
  systemAppend?: string;
  maxTokens?: number;
  effort?: Effort;
  /** Command prefixes the agent may run in the worktree (ADR-0008); none = no shell. */
  allowedCommands?: string[];
  /** The run may use the `browser` MCP server (Fase 27). */
  browser?: boolean;
  /** Optional interactive approval hook for commands outside `allowedCommands` (Plan 4, Fase 11.1). */
  approveCommand?: (req: CommandApprovalRequest) => Promise<CommandApprovalDecision>;
}

/** SPEC §5, extended with what the real CLIs report (see adapters/<id>/NOTES.md). */
export type AdapterEvent =
  | { type: 'session'; sessionId: string; model: string; cliVersion?: string }
  | { type: 'text'; chunk: string }
  /** `id` pairs it with its `tool_end`, when the CLI gives one. */
  | { type: 'tool'; name: string; input: unknown; id?: string }
  | { type: 'tool_end'; id: string }
  | { type: 'file_changed'; path: string }
  | {
      type: 'usage';
      input: number;
      output: number;
      reasoning?: number;
      cached?: number;
      /** API-price equivalent, when the CLI reports it. */
      costUsd?: number;
    }
  | {
      type: 'quota_hint';
      window: '5h' | '7d';
      usedPct: number;
      resetsAt?: string;
      /** 'account' = shared across all models of the subscription. */
      scope: 'account' | 'model';
      /** The account is past its limit and running on paid extra usage. */
      overage?: boolean;
    }
  | { type: 'done'; ok: boolean; summary?: string }
  | { type: 'error'; message: string; retryable: boolean; quotaExhausted?: boolean; /** The local server stopped answering: the run can switch to the next model. */ unreachable?: boolean };

export type UsageEvent = Extract<AdapterEvent, { type: 'usage' }>;

/** One-shot JSON answer without tools (used by the router's classifier). */
export interface StructuredRequest {
  prompt: string;
  model: string;
  schema: object;
  cwd: string;
}

export interface ProviderAdapter {
  id: AdapterId;
  provider: Provider;
  isInstalled(): Promise<boolean>;
  isAuthenticated(): Promise<boolean>;
  listModels(): Promise<ModelInfo[]>;
  /** Optional: forget a cached model list so the next listModels() is fresh (`models.refresh`). */
  clearModelCache?(): void;
  run(input: RunInput): AsyncIterable<AdapterEvent>;
  cancel(runId: string): Promise<void>;
  /** Optional: structured answer from a cheap model, no tools. */
  structured?(req: StructuredRequest): Promise<{ output: unknown; usage?: UsageEvent }>;
  /** Optional: read the real quota outside of a run. */
  readQuota?(cwd: string): Promise<AdapterEvent[]>;
  /** readQuota only reads local files: the core may call it every minute. */
  readonly localQuota?: boolean;
}
