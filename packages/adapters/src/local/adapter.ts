import {
  HubError,
  msg,
  type AdapterEvent,
  type LocalSettings,
  type ModelInfo,
  type ProviderAdapter,
  type RunInput,
  type StructuredRequest,
  type UsageEvent,
} from '@hub/shared';
import { LocalClient } from './client';

/** Local OpenAI-compatible server as a provider. Settings are read on every call, so edits apply at once. */
export class LocalAdapter implements ProviderAdapter {
  readonly id = 'local' as const;
  readonly provider = 'local' as const;
  private lastOk = false;
  private lastAt = 0;
  private pending?: Promise<boolean>;

  constructor(
    private readonly o: {
      settings: () => LocalSettings | undefined;
      fetch?: typeof fetch;
      opencodeBin?: string;
      env?: NodeJS.ProcessEnv;
      now?: () => number;
    },
  ) {}

  private client(): LocalClient | undefined {
    const s = this.o.settings();
    return s?.baseUrl ? new LocalClient({ baseUrl: s.baseUrl, apiKey: s.apiKey, fetch: this.o.fetch }) : undefined;
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }

  private check(): Promise<boolean> {
    const c = this.client();
    if (!c) {
      this.lastOk = false;
      this.lastAt = this.now();
      return Promise.resolve(false);
    }
    this.pending ??= c.ping().then((r) => {
      this.lastOk = r.ok;
      this.lastAt = this.now();
      this.pending = undefined;
      return r.ok;
    });
    return this.pending;
  }

  /** Last health result; a stale one (>30 s) triggers an async refresh while the old value is returned. */
  online(): boolean {
    if (this.now() - this.lastAt > 30_000) void this.check();
    return this.lastOk;
  }

  isInstalled(): Promise<boolean> {
    return this.check();
  }

  isAuthenticated(): Promise<boolean> {
    return this.check();
  }

  async listModels(): Promise<ModelInfo[]> {
    const c = this.client();
    if (!c) return [];
    try {
      return (await c.listModels()).map((m) => ({ id: `local/${m.id}`, label: `${m.id} · Local`, provider: 'local' as const }));
    } catch {
      return [];
    }
  }

  async structured(req: StructuredRequest): Promise<{ output: unknown; usage?: UsageEvent }> {
    const c = this.client();
    if (!c) throw new HubError(msg('local.notConfigured'));
    const r = await c.chatJson({ model: req.model.replace(/^local\//, ''), prompt: req.prompt, schema: req.schema });
    return {
      output: r.text,
      usage: r.usage ? { type: 'usage', input: r.usage.input, output: r.usage.output, reasoning: 0, cached: 0 } : undefined,
    };
  }

  // Task 6 implements the agent loop; until then local models cannot take agent tasks.
  // eslint-disable-next-line require-yield
  async *run(_input: RunInput): AsyncIterable<AdapterEvent> {
    throw new HubError(msg('local.agentUnavailable'));
  }

  async cancel(_runId: string): Promise<void> {}
}
