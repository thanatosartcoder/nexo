import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { openDb } from '@hub/db';
import { LocalEmbedder } from './embedder';
import { Memory } from './memory';
import { CodeIndex } from './code-index';
import { createContextHubServer } from './server';
import { ContextStore } from './store';

/**
 * stdio entry the CLIs launch through their MCP config:
 *   node context-hub.mjs --db <hub.sqlite> --repo <path> [--models <cacheDir>]
 * Env: HUB_TASK_ID, HUB_MODEL, HUB_BROWSER_DIR (set per run by the orchestrator).
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const repo = arg('repo') ?? process.cwd();
const db = openDb(arg('db') ?? join(repo, '.hub', 'hub.sqlite'));
const memory = new Memory(db, process.env.HUB_NO_EMBED ? undefined : new LocalEmbedder(arg('models')));
const store = new ContextStore(db, memory, repo);
const server = createContextHubServer(store, memory, {
  taskId: process.env.HUB_TASK_ID || undefined,
  model: process.env.HUB_MODEL || undefined,
  runId: process.env.HUB_RUN_ID || undefined,
  workflowRunId: process.env.HUB_WORKFLOW_RUN_ID || undefined,
  prReview: process.env.HUB_PR_REVIEW === '1',
  publish: process.env.HUB_PUBLISH === '1',
  browserDir: process.env.HUB_BROWSER_DIR || undefined,
}, new CodeIndex(db));

await server.connect(new StdioServerTransport());
