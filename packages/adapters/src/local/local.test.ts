import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdapterEvent } from '@hub/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalAdapter } from './adapter';
import { LocalClient, modelMaxContext, parseNumCtx } from './client';
import { opencodeConfig } from '../opencode/adapter';

const root = fileURLToPath(new URL('../..', import.meta.url));
const FAKE = join(root, 'bin', 'fake-acp.mjs');
const collect = async (it: AsyncIterable<AdapterEvent>) => {
  const out: AdapterEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
};

let base = '';
let srv: Server;
let schemaSupported = true;
let lastAuth: string | undefined;
let ollama = false;
let showCalls: string[] = [];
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
      if (ollama && req.url === '/api/tags')
        return res.end(
          JSON.stringify({
            models: [
              { name: 'qwen3:14b', size: 9276198565, details: { parameter_size: '14.8B' } },
              { name: 'gemma4:31b-cloud', size: 342, details: {} },
              { name: 'gemma4:e4b', size: 9461576343, details: { parameter_size: '' } },
            ],
          }),
        );
      if (ollama && req.url === '/api/show') {
        const model = JSON.parse(body).model as string;
        showCalls.push(model);
        return res.end(
          JSON.stringify(
            model === 'gemma4:e4b'
              ? { capabilities: ['completion', 'tools'], parameters: 'temperature                    1\ntop_k                          64', model_info: { 'general.parameter_count': 8074934862, 'general.architecture': 'gemma4', 'gemma4.context_length': 131072 } }
              : { capabilities: ['completion', 'tools', 'thinking'], parameters: 'num_ctx                        16384\nstop                           "<|im_end|>"', model_info: { 'qwen3.context_length': 40960 } },
          ),
        );
      }
      if (ollama && req.url === '/api/ps') return res.end(JSON.stringify({ models: [{ name: 'gemma4:e4b', context_length: 32768 }] }));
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
  ollama = false;
  showCalls = [];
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

describe('LocalClient Ollama details', () => {
  it('reads size, parameters, tools and loaded context, and skips cloud models', async () => {
    ollama = true;
    expect(await new LocalClient({ baseUrl: base }).ollamaDetails()).toEqual([
      { id: 'qwen3:14b', sizeGb: 8.6, paramsB: 14.8, configuredContext: 16384, maxContext: 40960, tools: true, cloud: false },
      { id: 'gemma4:31b-cloud', cloud: true },
      { id: 'gemma4:e4b', sizeGb: 8.8, paramsB: 8.1, loadedContext: 32768, maxContext: 131072, tools: true, cloud: false },
    ]);
    expect(showCalls).not.toContain('gemma4:31b-cloud');
  });
  it('modelMaxContext prefers the architecture key and skips vision/clip keys in the fallback', () => {
    expect(modelMaxContext({ 'general.architecture': 'gemma4', 'gemma4.vision.context_length': 1024, 'gemma4.context_length': 131072 })).toBe(131072);
    expect(modelMaxContext({ 'mllama.vision.context_length': 1024, 'clip.context_length': 77, 'mllama.context_length': 8192 })).toBe(8192);
    expect(modelMaxContext({ 'clip.context_length': 77 })).toBeUndefined();
    expect(modelMaxContext(undefined)).toBeUndefined();
    expect(parseNumCtx('temperature 1\nnum_ctx                        16384')).toBe(16384);
    expect(parseNumCtx('temperature 1')).toBeUndefined();
  });
  it('loadedContexts reads /api/ps and is empty when the server is not Ollama', async () => {
    ollama = true;
    expect(await new LocalClient({ baseUrl: base }).loadedContexts()).toEqual(new Map([['gemma4:e4b', 32768]]));
    ollama = false;
    expect(await new LocalClient({ baseUrl: base }).loadedContexts()).toEqual(new Map());
  });
  it('returns undefined for a server that is not Ollama', async () => {
    expect(await new LocalClient({ baseUrl: base }).ollamaDetails()).toBeUndefined();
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
    const a = new LocalAdapter({ settings: () => ({ baseUrl: base }), onModels: (m, url) => seen.push([m, url]) });
    await a.listModels();
    expect(seen).toEqual([[[{ id: 'qwen2.5-coder:14b', label: 'qwen2.5-coder:14b · Local' }, { id: 'llama3.2', label: 'llama3.2 · Local' }], base]]);
  });
  it('a ping for the old baseUrl that lands after a change does not mark the new one healthy', async () => {
    let url = base;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    // The old server answers only after the URL has changed; the new one never answers.
    const f = (async (u: string, init?: RequestInit) => {
      if (u.startsWith(base)) {
        await gate;
        return fetch(u, init);
      }
      throw new Error('fetch failed');
    }) as unknown as typeof fetch;
    const a = new LocalAdapter({ settings: () => ({ baseUrl: url }), fetch: f });
    const old = a.isInstalled();
    url = 'http://127.0.0.1:9/v1';
    expect(a.online()).toBe(false);
    release();
    await old;
    expect(a.online()).toBe(false);
    // The new URL's own check still runs and is not blocked by the old one.
    await a.isInstalled();
    expect(a.online()).toBe(false);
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

  describe('agent mode through OpenCode', () => {
    const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), 'local-agent-')));
    const input = (cwd: string) => ({ runId: 'r1', prompt: 'hi', model: 'local/qwen2.5-coder:14b', cwd, allowedCommands: [] as string[] });

    it('launches OpenCode with the local provider injected and selects nexo-local/<id>', async () => {
      const cwd = tmp();
      const log = join(cwd, 'acp-log.jsonl');
      const a = new LocalAdapter({
        settings: () => ({ baseUrl: base, apiKey: 'k' }),
        opencodeBin: FAKE,
        env: { FAKE_ACP_LOG: log, FAKE_ACP_FIXTURE: join(root, 'fixtures', 'opencode-edit.jsonl'), FAKE_ACP_ENV: 'OPENCODE_CONFIG_CONTENT' },
      });
      const events = await collect(a.run(input(cwd)));
      const sent = readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
      expect(sent[0]).toEqual({ env: { OPENCODE_CONFIG_CONTENT: opencodeConfig({ baseUrl: base, apiKey: 'k', models: ['qwen2.5-coder:14b', 'llama3.2'] }) } });
      expect(sent.find((m) => m.method === 'session/set_model').params.modelId).toBe('nexo-local/qwen2.5-coder:14b');
      expect(events.at(-1)).toMatchObject({ type: 'done', ok: true });
    });

    it('falls back to the cached model list when the server does not answer', async () => {
      const cwd = tmp();
      const log = join(cwd, 'acp-log.jsonl');
      await new Promise<void>((r) => srv.close(() => r()));
      const a = new LocalAdapter({
        settings: () => ({ baseUrl: base, models: [{ id: 'llama3.2', label: 'x' }] }),
        opencodeBin: FAKE,
        env: { FAKE_ACP_LOG: log, FAKE_ACP_FIXTURE: join(root, 'fixtures', 'opencode-edit.jsonl'), FAKE_ACP_ENV: 'OPENCODE_CONFIG_CONTENT' },
      });
      await collect(a.run(input(cwd)));
      const first = JSON.parse(readFileSync(log, 'utf8').split('\n')[0]!);
      expect(first.env.OPENCODE_CONFIG_CONTENT).toBe(opencodeConfig({ baseUrl: base, models: ['llama3.2', 'qwen2.5-coder:14b'] }));
    });

    it('asks for OpenCode when it is not installed', async () => {
      const a = new LocalAdapter({ settings: () => ({ baseUrl: base }), opencodeBin: join(tmp(), 'no-such-opencode') });
      await expect(collect(a.run(input(tmp())))).rejects.toMatchObject({ msg: { code: 'local.needsOpencode' } });
    });

    it('turns a connection failure into local.unreachable', async () => {
      const cwd = tmp();
      const fixture = join(cwd, 'down.jsonl');
      writeFileSync(fixture, JSON.stringify({ error: { code: -32603, message: 'fetch failed: ECONNREFUSED 127.0.0.1:11434' } }) + '\n');
      const a = new LocalAdapter({ settings: () => ({ baseUrl: base }), opencodeBin: FAKE, env: { FAKE_ACP_FIXTURE: fixture } });
      const events = await collect(a.run(input(cwd)));
      expect(events).toContainEqual({ type: 'error', message: `The local server at ${base} is not responding.`, retryable: true, unreachable: true });
      // Other failures keep their own text.
      writeFileSync(fixture, JSON.stringify({ error: { code: -32603, message: 'model not found' } }) + '\n');
      const other = await collect(a.run(input(cwd)));
      expect(other.find((e) => e.type === 'error')).toMatchObject({ message: expect.stringContaining('model not found') });
      expect(other.find((e) => e.type === 'error')).not.toHaveProperty('unreachable');
    });
  });
});
