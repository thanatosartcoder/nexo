/**
 * Minimal OpenAI-compatible client for a local model server (Ollama, LM Studio, llama.cpp…).
 * `baseUrl` points at the `/v1` root. The api key is only ever sent as a bearer token; never log it.
 */
export class LocalClient {
  private readonly base: string;
  private readonly f: typeof fetch;
  private readonly timeoutMs: number;
  private readonly apiKey?: string;

  constructor(opts: { baseUrl: string; apiKey?: string; fetch?: typeof fetch; timeoutMs?: number }) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.f = opts.fetch ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 2000;
    this.apiKey = opts.apiKey || undefined;
  }

  private async req(path: string, init: RequestInit = {}, timeoutMs = this.timeoutMs): Promise<Response> {
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;
    return this.f(`${this.base}${path}`, { ...init, headers, signal: AbortSignal.timeout(timeoutMs) });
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
}
