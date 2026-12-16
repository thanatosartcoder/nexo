import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AntigravityAdapter, ClaudeCodeAdapter, OpenCodeAdapter } from '@hub/adapters';
import { LocalEmbedder } from '@hub/context-hub';
import { openGlobalDb } from '@hub/db';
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

if (!existsSync(contextHubEntry)) {
  console.error(`No encuentro el Context Hub en ${contextHubEntry}. Ejecuta: pnpm --filter @hub/context-hub build`);
  process.exit(1);
}

const embedder = process.env.HUB_NO_EMBED ? undefined : new LocalEmbedder(modelsDir, process.env.HUB_EMBED_MODEL);
const globalDb = openGlobalDb(globalDbPath);
const workspace = new Workspace({
  initialRepo: repoPath,
  globalDb,
  modelsDir,
  contextHubEntry,
  embedder,
  adapters: [new ClaudeCodeAdapter(), new AntigravityAdapter(), new OpenCodeAdapter()],
});

await workspace.init();
serve(workspace, port, coreToken());
const snap = workspace.snapshot();
const models = snap.models.map((m) => m.label);
const repoList = (snap.repos ?? []).map((r) => r.name).join(', ');
console.log(
  `hub core · repos [${repoList || repoPath}] · ws://127.0.0.1:${port} (token en ${process.env.HUB_TOKEN ? 'HUB_TOKEN' : TOKEN_FILE}) · modelos: ${models.join(', ') || 'ninguno'}`,
);

const shutdown = () => {
  workspace.close();
  globalDb.close();
  process.exit(0);
};

// SIGTERM from the desktop shell (or Ctrl-C): stop timers and leave the DB consistent.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, shutdown);
}

// Launched by the desktop shell: exit if the app dies without stopping us (crash, kill -9).
const parentPid = Number(process.env.HUB_PARENT_PID);
if (parentPid > 0) {
  setInterval(() => {
    try {
      process.kill(parentPid, 0);
    } catch {
      console.error('hub core · la app de escritorio ya no existe; cierro.');
      shutdown();
    }
  }, 2_000).unref();
}
