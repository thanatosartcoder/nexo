import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalAdapter } from './adapter';
import { LocalClient } from './client';

let base = '';
let srv: Server;
let schemaSupported = true;
let lastAuth: string | undefined;
let chatBodies: { model?: string; response_format?: unknown }[] = [];

const listen = async () => {
  srv = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      lastAuth = req.headers.authorization;
      res.setHeader('content-type', 'application/json');
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }] }));
      if (req.url === '/v1/chat/completions') {
        const b = JSON.parse(body);
        chatBodies.push(b);
        if (b.response_format?.type === 'json_schema' && !schemaSupported) {
          res.statusCode = 400;
          return res.end('{"error":"no schema"}');
        }
        return res.end(JSON.stringify({ choices: [{ message: { content: '{"level":2}', reasoning: 'ignored' } }], usage: { prompt_tokens: 10, completion_tokens: 3 } }));
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/v1`;
};

beforeEach(async () => {
  schemaSupported = true;
  lastAuth = undefined;
  chatBodies = [];
  await listen();
});
afterEach(() => {
  srv.close();
});

describe('LocalClient', () => {
  it('lists models', async () => {
    expect(await new LocalClient({ baseUrl: base }).listModels()).toEqual([{ id: 'qwen2.5-coder:14b' }, { id: 'llama3.2' }]);
  });
  it('chatJson uses json_schema and reports usage', async () => {
    const r = await new LocalClient({ baseUrl: base }).chatJson({ model: 'llama3.2', prompt: 'x', schema: { type: 'object' } });
    expect(r).toEqual({ text: '{"level":2}', schemaUsed: true, usage: { input: 10, output: 3 } });
  });
  it('retries once without the schema when the server rejects it', async () => {
    schemaSupported = false;
    const r = await new LocalClient({ baseUrl: base }).chatJson({ model: 'llama3.2', prompt: 'x', schema: { type: 'object' } });
    expect(r.text).toBe('{"level":2}');
    expect(r.schemaUsed).toBe(false);
    expect(chatBodies).toHaveLength(2);
    expect(chatBodies[1]!.response_format).toBeUndefined();
  });
  it('does not retry on a 5xx or an auth error', async () => {
    const f = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    let calls = 0;
    const counting = ((...a: Parameters<typeof fetch>) => (calls++, f(...a))) as typeof fetch;
    await expect(new LocalClient({ baseUrl: base, fetch: counting }).chatJson({ model: 'm', prompt: 'x', schema: {} })).rejects.toThrow();
    expect(calls).toBe(1);
  });
  it('times out and reports a dead server', async () => {
    const c = new LocalClient({ baseUrl: 'http://127.0.0.1:9/v1', timeoutMs: 300 });
    expect((await c.ping()).ok).toBe(false);
    await expect(c.listModels()).rejects.toThrow();
  });
  it('sends the api key as a bearer token', async () => {
    await new LocalClient({ baseUrl: base, apiKey: 'k' }).listModels();
    expect(lastAuth).toBe('Bearer k');
    await new LocalClient({ baseUrl: base }).listModels();
    expect(lastAuth).toBeUndefined();
  });
});

describe('LocalAdapter', () => {
  it('lists models with the local/ prefix', async () => {
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base }) });
    expect(await a.listModels()).toEqual([
      { id: 'local/qwen2.5-coder:14b', label: 'qwen2.5-coder:14b · Local', provider: 'local' },
      { id: 'local/llama3.2', label: 'llama3.2 · Local', provider: 'local' },
    ]);
  });
  it('without a baseUrl there is no provider and no requests', async () => {
    const calls: string[] = [];
    const a = new LocalAdapter({ settings: () => ({ baseUrl: '' }), fetch: (async (u: string) => (calls.push(u), new Response('{}'))) as unknown as typeof fetch });
    expect(await a.isInstalled()).toBe(false);
    expect(await a.listModels()).toEqual([]);
    expect(calls).toEqual([]);
  });
  it('isInstalled means configured, even when the server is down; models come from the cache', async () => {
    await new Promise<void>((r) => srv.close(() => r()));
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base, models: [{ id: 'llama3.2', label: 'llama3.2 · Local' }] }) });
    expect(await a.isInstalled()).toBe(true);
    expect(a.online()).toBe(false);
    expect((await a.listModels()).map((m) => m.id)).toEqual(['local/llama3.2']);
    expect(await new LocalAdapter({ settings: () => ({ baseUrl: base }) }).listModels()).toEqual([]);
  });
  it('reports the fresh list through onModels', async () => {
    const seen: unknown[] = [];
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base }), onModels: (m) => seen.push(m) });
    await a.listModels();
    expect(seen).toEqual([[{ id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b · Local' }, { id: 'llama3.2', label: 'llama3.2 · Local' }]]);
  });
  it('drops the health cache when the baseUrl changes', async () => {
    let url = base;
    const a = new LocalAdapter({ settings: () => ({ baseUrl: url }) });
    await a.isInstalled();
    expect(a.online()).toBe(true);
    url = 'http://127.0.0.1:9/v1';
    expect(a.online()).toBe(false);
  });
  it('structured strips the prefix and maps usage', async () => {
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base }) });
    const r = await a.structured({ prompt: 'x', model: 'local/llama3.2', schema: { type: 'object' }, cwd: '/' });
    expect(r).toEqual({ output: '{"level":2}', usage: { type: 'usage', input: 10, output: 3, reasoning: 0, cached: 0 } });
    expect(chatBodies[0]!.model).toBe('llama3.2');
  });
  it('online() is false before the first check, true after, and refreshes every 30 s', async () => {
    let t = 1_000_000;
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base }), now: () => t });
    expect(a.online()).toBe(false);
    await a.isInstalled();
    expect(a.online()).toBe(true);
    await new Promise<void>((r) => srv.close(() => r()));
    t += 31_000;
    expect(a.online()).toBe(true); // the stale value is returned while the refresh runs
    await a.isInstalled();
    expect(a.online()).toBe(false);
  });
});
