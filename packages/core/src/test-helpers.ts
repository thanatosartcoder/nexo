import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClaudeCodeAdapter } from '@hub/adapters';
import type { ModelInfo, ProviderAdapter } from '@hub/shared';

const adaptersRoot = fileURLToPath(new URL('../../adapters', import.meta.url));
const FAKE = join(adaptersRoot, 'bin', 'fake-cli.mjs');
export const fixture = (n: string) => join(adaptersRoot, 'fixtures', n);

/** A fake-cli backed adapter that claims to be another provider. */
export function fakeAdapter(provider: 'claude' | 'gemini', models: ModelInfo[], env: NodeJS.ProcessEnv): ProviderAdapter {
  const inner = new ClaudeCodeAdapter({ bin: FAKE, env, usageFile: null });
  return {
    id: provider === 'claude' ? 'claude-code' : 'gemini-cli',
    provider,
    isInstalled: () => inner.isInstalled(),
    isAuthenticated: () => inner.isAuthenticated(),
    listModels: async () => models,
    run: (input) => inner.run(input),
    cancel: (id) => inner.cancel(id),
  };
}

export function gitRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), 'hub-core-'));
  mkdirSync(join(repo, 'src', 'reportes'), { recursive: true });
  mkdirSync(join(repo, 'src', 'pagos'), { recursive: true });
  writeFileSync(join(repo, 'src', 'reportes', 'index.ts'), 'export {};\n');
  writeFileSync(join(repo, 'src', 'pagos', 'index.ts'), 'export {};\n');
  writeFileSync(join(repo, 'CONTEXT.md'), 'Proyecto de prueba. Usar pnpm.\n');
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  g('init', '-q', '-b', 'main');
  g('add', '.');
  g('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'init');
  return repo;
}

