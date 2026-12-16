#!/usr/bin/env node
// Bundles the orchestrator for the desktop app (ADR-0013):
//   apps/desktop/src-tauri/resources/core/
//     hub-core.mjs       the core (esbuild bundle of packages/core/src/bin.ts)
//     context-hub.mjs    the Context Hub MCP server
//     node_modules/      native deps esbuild cannot bundle (sqlite-vec, transformers)
// The app runs it with the user's Node (22.13+ for node:sqlite).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/desktop/src-tauri/resources/core');
const fromHub = createRequire(join(root, 'packages/context-hub/package.json'));
const { build } = fromHub('esbuild');
const EXTERNAL = ['sqlite-vec', '@huggingface/transformers'];

const version = (name) => {
  // Exact version installed in the workspace, so the app ships what the tests ran.
  const pkg = join(root, 'packages/context-hub/node_modules', name, 'package.json');
  return JSON.parse(readFileSync(pkg, 'utf8')).version;
};

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

console.log('· Context Hub');
execFileSync('pnpm', ['--filter', '@hub/context-hub', 'build'], { cwd: root, stdio: 'inherit' });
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
  banner: { js: "import{createRequire}from'module';const require=createRequire(import.meta.url);" },
  logLevel: 'warning',
});

console.log('· dependencias nativas');
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify({ name: 'hub-core', private: true, type: 'module', dependencies: Object.fromEntries(EXTERNAL.map((n) => [n, version(n)])) }, null, 2) + '\n',
);
execFileSync('npm', ['install', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock'], { cwd: out, stdio: 'inherit' });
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
console.log(`listo: ${out}`);
