import { isCloudModel, type LocalModelDetails } from '@hub/shared';

/**
 * Minimal OpenAI-compatible client for a local model server (Ollama, LM Studio, llama.cpp…).
 * `baseUrl` points at the `/v1` root. The api key is only ever sent as a bearer token; never log it.
 */
export class LocalClient {
  private readonly base: string;
  /** Ollama's own API lives at the server root, without the `/v1` suffix. */
  private readonly root: string;
  private readonly f: typeof fetch;
  private readonly timeoutMs: number;
  private readonly apiKey?: string;

  constructor(opts: { baseUrl: string; apiKey?: string; fetch?: typeof fetch; timeoutMs?: number }) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.root = this.base.replace(/\/v1$/, '');
    this.f = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 2000;
    this.apiKey = opts.apiKey || undefined;
  }

  private async req(path: string, init: RequestInit = {}, timeoutMs = this.timeoutMs, base = this.base): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return this.f(`${base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
  }

  async listModels(): Promise<{ id: string }[]> {
    const res = await this.req('/models');
    if (!res.ok) throw new Error(`local /models ${res.status}`);
    const d = (await res.json()) as { data?: { id?: unknown }[] };
    return (d.data ?? []).filter((m): m is { id: string } => typeof m.id === 'string').map((m) => ({ id: m.id }));
  }

  async ping(): Promise<{ ok: boolean; ms: number }> {
    const t0 = Date.now();
    try {
      await this.listModels();
      return { ok: true, ms: Date.now() - t0 };
    } catch {
      return { ok: false, ms: Date.now() - t0 };
    }
  }

  /**
   * One JSON answer. Asks for `json_schema` first; when the server rejects it (4xx) it retries once with a
   * plain "reply with JSON" prompt. `schemaUsed` tells which path produced the answer.
   * Only `message.content` is read: reasoning models put their thinking in a separate field.
   */
  async chatJson(req: {
    model: string;
    prompt: string;
    schema: object;
    timeoutMs?: number;
  }): Promise<{ text: string; schemaUsed: boolean; usage?: { input: number; output: number } }> {
    const call = (withSchema: boolean) =>
      this.req(
        '/chat/completions',
        {
          method: 'POST',
          body: JSON.stringify({
            model: req.model,
            messages: [{ role: 'user', content: withSchema ? req.prompt : `${req.prompt}\n\nReply with a single JSON object only.` }],
            ...(withSchema ? { response_format: { type: 'json_schema', json_schema: { name: 'result', schema: req.schema } } } : {}),
          }),
        },
        req.timeoutMs ?? 120_000,
      );
    let schemaUsed = true;
    let res = await call(true);
    if (res.status === 400 || res.status === 422) {
      schemaUsed = false;
      res = await call(false);
    }
    if (!res.ok) throw new Error(`local chat ${res.status}`);
    const d = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = d.choices?.[0]?.message?.content ?? '';
    const usage = d.usage ? { input: d.usage.prompt_tokens ?? 0, output: d.usage.completion_tokens ?? 0 } : undefined;
    return usage ? { text, schemaUsed, usage } : { text, schemaUsed };
  }

  /** Context length of each model Ollama has loaded right now (`/api/ps`). Empty on any failure. */
  async loadedContexts(): Promise<Map<string, number>> {
    const loaded = new Map<string, number>();
    try {
      const res = await this.req('/api/ps', undefined, this.timeoutMs, this.root);
      if (res.ok) {
        for (const m of ((await res.json()) as { models?: { name?: unknown; context_length?: unknown }[] }).models ?? []) {
          if (typeof m.name === 'string' && typeof m.context_length === 'number') loaded.set(m.name, m.context_length);
        }
      }
    } catch {
      /* no loaded-context info */
    }
    return loaded;
  }

  /**
   * Model details from Ollama's own API (`/api/tags`, `/api/show`, `/api/ps`).
   * `undefined` means the server is not Ollama. Per-model lookups that fail only leave fields out.
   */
  async ollamaDetails(): Promise<LocalModelDetails[] | undefined> {
    const root = (path: string, init?: RequestInit) => this.req(path, init, this.timeoutMs, this.root);
    let tags: { name?: unknown; size?: unknown; details?: { parameter_size?: unknown } }[];
    try {
      const res = await root('/api/tags');
      if (!res.ok) return undefined;
      tags = ((await res.json()) as { models?: typeof tags }).models ?? [];
    } catch {
      return undefined;
    }
    const loaded = await this.loadedContexts();
    const round1 = (n: number) => Math.round(n * 10) / 10;
    const parseParams = (s: unknown): number | undefined => {
      const m = typeof s === 'string' ? /^([\d.]+)\s*([BMK])$/i.exec(s.trim()) : null;
      if (!m) return undefined;
      const n = Number(m[1]);
      const unit = m[2]!.toUpperCase();
      return round1(unit === 'B' ? n : unit === 'M' ? n / 1000 : n / 1e6);
    };
    const out: LocalModelDetails[] = [];
    for (const t of tags) {
      if (typeof t.name !== 'string') continue;
      const id = t.name;
      const size = typeof t.size === 'number' ? t.size : undefined;
      if (isCloudModel(id, size)) {
        out.push({ id, cloud: true });
        continue;
      }
      let paramsB = parseParams(t.details?.parameter_size);
      let tools: boolean | undefined;
      let configuredContext: number | undefined;
      let maxContext: number | undefined;
      try {
        const res = await root('/api/show', { method: 'POST', body: JSON.stringify({ model: id }) });
        if (res.ok) {
          const s = (await res.json()) as { capabilities?: unknown; parameters?: unknown; model_info?: Record<string, unknown> };
          if (Array.isArray(s.capabilities)) tools = s.capabilities.includes('tools');
          const count = s.model_info?.['general.parameter_count'];
          if (paramsB === undefined && typeof count === 'number') paramsB = round1(count / 1e9);
          configuredContext = parseNumCtx(s.parameters);
          maxContext = modelMaxContext(s.model_info);
        }
      } catch {
        /* leave tools/params unknown */
      }
      const ctx = loaded.get(id);
      out.push({
        id,
        ...(size !== undefined ? { sizeGb: round1(size / 2 ** 30) } : {}),
        ...(paramsB !== undefined ? { paramsB } : {}),
        ...(ctx !== undefined ? { loadedContext: ctx } : {}),
        ...(configuredContext !== undefined ? { configuredContext } : {}),
        ...(maxContext !== undefined ? { maxContext } : {}),
        ...(tools !== undefined ? { tools } : {}),
        cloud: false,
      });
    }
    return out;
  }
}

/** `num_ctx` from the Modelfile parameters text of `/api/show` (one "name   value" pair per line). */
export function parseNumCtx(parameters: unknown): number | undefined {
  if (typeof parameters !== 'string') return undefined;
  const m = /^\s*num_ctx\s+(\d+)\s*$/m.exec(parameters);
  const n = m ? Number(m[1]) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * The trained maximum context: `<general.architecture>.context_length`, or else any `*.context_length` key
 * that is not a vision tower or CLIP encoder (those describe the image side, not the text context).
 */
export function modelMaxContext(info: Record<string, unknown> | undefined): number | undefined {
  if (!info) return undefined;
  const arch = info['general.architecture'];
  const direct = typeof arch === 'string' ? info[`${arch}.context_length`] : undefined;
  if (typeof direct === 'number') return direct;
  for (const [k, v] of Object.entries(info)) {
    if (k.endsWith('.context_length') && !/vision|clip/i.test(k) && typeof v === 'number') return v;
  }
  return undefined;
}
