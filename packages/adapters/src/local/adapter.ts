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
import { LocalAgent } from '../opencode/adapter';

/** Connection-level failures reported by OpenCode/ACP when the local server stops answering. */
const UNREACHABLE_RE = /ECONNREFUSED|connection refused|fetch failed|ProviderHeaderTimeout/i;

/** Local OpenAI-compatible server as a provider. Settings are read on every call, so edits apply at once. */
export class LocalAdapter implements ProviderAdapter {
  readonly id = 'local' as const;
  readonly provider = 'local' as const;
  private lastOk = false;
  private lastAt = 0;
  private pending?: Promise<boolean>;
  /** The health cache belongs to one baseUrl; a different one starts from scratch. */
  private cacheUrl?: string;
  private readonly agents = new Map<string, LocalAgent>();

  constructor(
    private readonly o: {
      settings: () => LocalSettings | undefined;
      fetch?: typeof fetch;
      opencodeBin?: string;
      env?: NodeJS.ProcessEnv;
      now?: () => number;
      /**
       * Called with the fresh model list whenever the server answers (core caches it in the settings).
       * `baseUrl` is the server the list came from, so a list that lands after a URL change can be dropped.
       */
      onModels?: (models: { id: string; label: string }[], baseUrl: string) => void;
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
    // A ping for a URL that is no longer current must not touch the new URL's health cache.
    const url = this.cacheUrl;
    const pending = (this.pending ??= c.ping().then((r) => {
      if (url !== this.cacheUrl) return r.ok;
      this.lastOk = r.ok;
      this.lastAt = this.now();
      if (this.pending === pending) this.pending = undefined;
      return r.ok;
    }));
    return pending;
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
    const url = this.cacheUrl!;
    const info = (id: string): ModelInfo => ({ id: `local/${id}`, label: `${id} · Local`, provider: 'local' });
    try {
      const ids = (await c.listModels()).map((m) => m.id);
      this.o.onModels?.(ids.map((id) => ({ id, label: `${id} · Local` })), url);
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

  /** Agent mode: OpenCode with the local server injected as a provider (opencode/NOTES.md). */
  async *run(input: RunInput): AsyncIterable<AdapterEvent> {
    const settings = this.o.settings();
    const baseUrl = settings?.baseUrl;
    if (!baseUrl) throw new HubError(msg('local.notConfigured'));
    const opts = { bin: this.o.opencodeBin, env: this.o.env };
    if (!(await new LocalAgent(opts, () => ({ baseUrl, models: [] })).isInstalled())) throw new HubError(msg('local.needsOpencode'));
    // Every known local id is injected; the live list is cheap, the cache is the fallback.
    const live = await this.client()
      ?.listModels()
      .then((l) => l.map((m) => m.id))
      .catch(() => undefined);
    const ids = new Set(live ?? (settings.models ?? []).map((m) => m.id));
    ids.add(input.model.replace(/^local\//, ''));
    const agent = new LocalAgent(opts, () => ({ baseUrl, apiKey: settings.apiKey, models: [...ids] }));
    this.agents.set(input.runId, agent);
    const unreachable = () => new HubError(msg('local.unreachable', { url: baseUrl }));
    try {
      for await (const ev of agent.run(input)) {
        if (ev.type === 'error' && UNREACHABLE_RE.test(ev.message)) yield { ...ev, message: unreachable().message, unreachable: true };
        else yield ev;
      }
    } catch (err) {
      throw err instanceof Error && UNREACHABLE_RE.test(err.message) ? unreachable() : err;
    } finally {
      this.agents.delete(input.runId);
    }
  }

  async cancel(runId: string): Promise<void> {
    await this.agents.get(runId)?.cancel(runId);
  }
}
