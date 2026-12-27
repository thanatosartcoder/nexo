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
  /** The health cache belongs to one baseUrl; a different one starts from scratch. */
  private cacheUrl?: string;

  constructor(
    private readonly o: {
      settings: () => LocalSettings | undefined;
      fetch?: typeof fetch;
      opencodeBin?: string;
      env?: NodeJS.ProcessEnv;
      now?: () => number;
      /** Called with the fresh model list whenever the server answers (core caches it in the settings). */
      onModels?: (models: { id: string; label: string }[]) => void;
    },
  ) {}

  private syncUrl(): void {
    const url = this.o.settings()?.baseUrl;
    if (url !== this.cacheUrl) {
      this.cacheUrl = url;
      this.pending = undefined;
      this.lastOk = false;
      this.lastAt = 0;
    }
  }

  private client(): LocalClient | undefined {
    this.syncUrl();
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
    this.syncUrl();
    if (this.now() - this.lastAt > 30_000) void this.check();
    return this.lastOk;
  }

  /** Configured, not reachable: an unreachable server shows up as `offline`, not as a missing model. */
  async isInstalled(): Promise<boolean> {
    const configured = !!this.o.settings()?.baseUrl;
    if (configured) await this.check();
    return configured;
  }

  isAuthenticated(): Promise<boolean> {
    return this.isInstalled();
  }

  async listModels(): Promise<ModelInfo[]> {
    const c = this.client();
    if (!c) return [];
    const info = (id: string): ModelInfo => ({ id: `local/${id}`, label: `${id} · Local`, provider: 'local' });
    try {
      const ids = (await c.listModels()).map((m) => m.id);
      this.o.onModels?.(ids.map((id) => ({ id, label: `${id} · Local` })));
      return ids.map(info);
    } catch {
      return (this.o.settings()?.models ?? []).map((m) => info(m.id));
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
