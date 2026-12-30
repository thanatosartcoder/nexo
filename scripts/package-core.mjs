#!/usr/bin/env node
// Bundles the orchestrator for the desktop app (ADR-0013):
//   apps/desktop/src-tauri/resources/core/
//     hub-core.mjs       the core (esbuild bundle of packages/core/src/bin.ts)
//     context-hub.mjs    the Context Hub MCP server
//     node_modules/      deps that stay outside the bundle: native (sqlite-vec, transformers) and
//                        the browser MCP server, run as its own process (@playwright/mcp)
// The app runs it with the user's Node (22.16+ for node:sqlite).
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/desktop/src-tauri/resources/core');
const fromHub = createRequire(join(root, 'packages/context-hub/package.json'));
const { build } = fromHub('esbuild');
/** Packages installed next to the bundle, and the workspace package whose exact version ships. */
const SHIPPED = { 'sqlite-vec': 'context-hub', '@huggingface/transformers': 'context-hub', '@playwright/mcp': 'core' };
const EXTERNAL = Object.keys(SHIPPED);

const version = (name) => {
  // Exact version installed in the workspace, so the app ships what the tests ran.
  const pkg = join(root, 'packages', SHIPPED[name], 'node_modules', name, 'package.json');
  return JSON.parse(readFileSync(pkg, 'utf8')).version;
};

/** npm and pnpm are .cmd files on Windows, which only a shell runs. The arguments are fixed: nothing from the user gets here. */
const pm = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

console.log('· Context Hub');
pm('pnpm', ['--filter', '@hub/context-hub', 'build'], root);
copyFileSync(join(root, 'packages/context-hub/dist/context-hub.mjs'), join(out, 'context-hub.mjs'));

console.log('· núcleo');
await build({
  entryPoints: [join(root, 'packages/core/src/bin.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outfile: join(out, 'hub-core.mjs'),
  external: EXTERNAL,
  // Aliased: a source module that imports `createRequire` itself would otherwise declare it twice.
  banner: { js: "import{createRequire as hubRequire}from'module';const require=hubRequire(import.meta.url);" },
  logLevel: 'warning',
});

console.log('· dependencias externas');
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify({ name: 'hub-core', private: true, type: 'module', dependencies: Object.fromEntries(EXTERNAL.map((n) => [n, version(n)])) }, null, 2) + '\n',
);
pm('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], out);
console.log('· recorte');
// Only this machine's platform and architecture ship: the app is built per platform.
const ort = join(out, 'node_modules/onnxruntime-node/bin/napi-v6');
if (existsSync(ort)) {
  for (const platform of readdirSync(ort)) {
    if (platform !== process.platform) rmSync(join(ort, platform), { recursive: true, force: true });
    else for (const arch of readdirSync(join(ort, platform))) if (arch !== process.arch) rmSync(join(ort, platform, arch), { recursive: true, force: true });
  }
}
// transformers runs on onnxruntime-node under Node; the browser runtime is dead weight.
for (const dead of ['@types', 'onnxruntime-web']) rmSync(join(out, 'node_modules', dead), { recursive: true, force: true });
const prune = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) prune(p);
    else if (name.endsWith('.map') || name.endsWith('.d.ts') || name.endsWith('.d.mts')) rmSync(p);
  }
};
prune(join(out, 'node_modules'));
console.log('· comprobación');
// The bundle must load: without a Context Hub it exits right after evaluating its modules, before touching anything.
// Killed if it does not: a core that really started would never exit.
const boot = spawnSync(process.execPath, [join(out, 'hub-core.mjs')], { env: { ...process.env, HUB_CONTEXT_HUB: join(out, 'missing') }, encoding: 'utf8', timeout: 60_000, killSignal: 'SIGKILL' });
if (!boot.stderr.includes('Context Hub not found')) throw new Error(`hub-core.mjs does not load:\n${boot.error ?? ''}\n${boot.stderr}`);
// The browser MCP server and Playwright's installer, resolved as browser-session.ts does from the bundle.
const mcp = createRequire(join(out, 'hub-core.mjs')).resolve('@playwright/mcp/package.json');
const playwright = createRequire(mcp).resolve('playwright/package.json');
for (const pkg of [mcp, playwright]) {
  const cli = join(dirname(pkg), 'cli.js');
  if (!pkg.startsWith(realpathSync(out)) || !existsSync(cli)) throw new Error(`Missing from the package: ${cli}`);
}
console.log(`listo: ${out}`);
