import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { AntigravityAdapter, ClaudeCodeAdapter, LocalAdapter, OpenCodeAdapter } from '@hub/adapters';
import { LocalEmbedder } from '@hub/context-hub';
import type { HubSettings } from '@hub/shared';
import { openGlobalDb } from '@hub/db';
import { BrowserSessions, sweepStaleBrowsers } from './browser-session';
import { serve } from './server';
import { coreToken, TOKEN_FILE } from './token';
import { Workspace } from './workspace';

/**
 * Sidecar entry:  pnpm core -- --repo <path> [--port 4317] [--global-db <path>]
 * Env: HUB_NO_EMBED=1 to run keyword-only memory; HUB_EMBED_MODEL to pick the model.
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const repoPath = resolve(arg('repo') ?? process.cwd());
const port = Number(arg('port') ?? process.env.HUB_PORT ?? 4317);
const globalDbPath = resolve(arg('global-db') ?? process.env.HUB_GLOBAL_DB ?? join(homedir(), '.hub-ia', 'global.sqlite'));
// One cache for every project: the embedding model is ~120 MB (ADR-0004).
const modelsDir = process.env.HUB_MODELS_DIR ?? join(homedir(), '.hub-ia', 'models');
const contextHubEntry =
  process.env.HUB_CONTEXT_HUB ?? fileURLToPath(new URL('../../context-hub/dist/context-hub.mjs', import.meta.url));

// Node's own SQLite has full-text search since 22.16: without it, memory cannot work.
try {
  const probe = new DatabaseSync(':memory:');
  probe.exec('CREATE VIRTUAL TABLE t USING fts5(x)');
  probe.close();
} catch {
  console.error(`Nexo needs Node 22.16 or newer (or 24+): ${process.version} has no full-text search in node:sqlite.`);
  process.exit(1);
}

if (!existsSync(contextHubEntry)) {
  console.error(`Context Hub not found at ${contextHubEntry}. Run: pnpm --filter @hub/context-hub build`);
  process.exit(1);
}

const embedder = process.env.HUB_NO_EMBED ? undefined : new LocalEmbedder(modelsDir, process.env.HUB_EMBED_MODEL);
const globalDb = openGlobalDb(globalDbPath);
// Local AI settings are machine-wide and live in the global DB next to the router settings, so the adapter
// reads them straight from there (no dependency on a per-repo orchestrator). Read on every call: edits apply at once.
const localSettings = () => {
  try {
    const row = globalDb.prepare("SELECT value FROM settings WHERE key = 'router'").get() as { value: string } | undefined;
    return row ? (JSON.parse(row.value) as Partial<HubSettings>).local : undefined;
  } catch {
    return undefined;
  }
};
// Windows left by a core that was killed.
sweepStaleBrowsers();
const browser = new BrowserSessions();
const workspace = new Workspace({
  browser,
  initialRepo: repoPath,
  globalDb,
  modelsDir,
  contextHubEntry,
  embedder,
  adapters: [new ClaudeCodeAdapter(), new AntigravityAdapter(), new OpenCodeAdapter(), new LocalAdapter({
      settings: localSettings,
      // Cache the model list in the global router settings (no event: the orchestrator emits after a refresh).
      onModels: (models, fromUrl) => {
        try {
          const row = globalDb.prepare("SELECT value FROM settings WHERE key = 'router'").get() as { value: string } | undefined;
          const cur = row ? (JSON.parse(row.value) as Partial<HubSettings>) : {};
          // A list that lands after the URL changed belongs to the old server: never cache it under the new one.
          if (!cur.local?.baseUrl || cur.local.baseUrl !== fromUrl) return;
          const next = { ...cur, local: { ...cur.local, models, modelsAt: Date.now() } };
          globalDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('router', JSON.stringify(next));
        } catch {
          // Cache only.
        }
      },
    })],
});

await workspace.init();
serve(workspace, port, coreToken());
const snap = workspace.snapshot();
const models = snap.models.map((m) => m.label);
const repoList = (snap.repos ?? []).map((r) => r.name).join(', ');
console.log(
  `hub core · repos [${repoList || repoPath}] · ws://127.0.0.1:${port} (token in ${process.env.HUB_TOKEN ? 'HUB_TOKEN' : TOKEN_FILE}) · models: ${models.join(', ') || 'none'}`,
);

const shutdown = () => {
  workspace.close();
  globalDb.close();
  browser.closeAll();
  process.exit(0);
};

// SIGTERM from the desktop shell (or Ctrl-C): stop timers and leave the DB consistent.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, shutdown);
}

// Windows has no SIGTERM: there the desktop shell closes our stdin instead.
if (process.env.HUB_STOP_ON_STDIN_END) process.stdin.on('end', shutdown).resume();

// Launched by the desktop shell: exit if the app dies without stopping us (crash, kill -9).
const parentPid = Number(process.env.HUB_PARENT_PID);
if (parentPid > 0) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      console.error('hub core · the desktop app is gone; shutting down.');
      shutdown();
    }
  }, 2_000).unref();
}
