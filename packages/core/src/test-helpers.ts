import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ClaudeCodeAdapter } from '@hub/adapters';
import type { ModelInfo, ProviderAdapter } from '@hub/shared';
import type { GhProbe } from './pr-panel';

const adaptersRoot = fileURLToPath(new URL('../../adapters', import.meta.url));
const FAKE = join(adaptersRoot, 'bin', 'fake-cli.mjs');
export const fixture = (n: string) => join(adaptersRoot, 'fixtures', n);

/** A fake-cli backed adapter that claims to be another provider. */
export function fakeAdapter(provider: 'claude' | 'gemini', models: ModelInfo[], env: NodeJS.ProcessEnv): ProviderAdapter {
  const inner = new ClaudeCodeAdapter({ bin: FAKE, env, usageFile: null, promptByStdin: false });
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

/** A program written in JS that runs on every system; `args` holds what it was called with. */
export function fakeProgram(dir: string, name: string, body: string): string {
  const file = join(dir, `${name}.mjs`);
  writeFileSync(file, `#!/usr/bin/env node\nimport { readFileSync } from 'node:fs';\nconst args = process.argv.slice(2);\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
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

/** gitRepo() with a local bare repository as `origin`, main pushed and set as its default branch. */
export function repoWithRemote(): { repo: string; remote: string } {
  const repo = gitRepo();
  const remote = mkdtempSync(join(tmpdir(), 'hub-remote-'));
  const g = (...a: string[]) => execFileSync('git', a, { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]);
  g('config', 'user.email', 't@t');
  g('config', 'user.name', 't');
  g('remote', 'add', 'origin', remote);
  g('push', '-q', 'origin', 'main');
  g('remote', 'set-head', 'origin', 'main');
  return { repo, remote };
}

/** GitHub as far as publishing sees it. `down` makes every call fail. */
export function fakeGitHub() {
  const gh = {
    down: false,
    noDrafts: false,
    prs: [] as { number: number; head: string; title: string; body: string; base: string; draft: boolean }[],
    calls: [] as string[][],
    probe: undefined as unknown as GhProbe,
  };
  const flag = (args: string[], name: string) => args[args.indexOf(name) + 1]!;
  gh.probe = async (_bin, args) => {
    gh.calls.push(args);
    const ok = (stdout: string) => ({ ok: true, stdout, stderr: '' });
    if (gh.down) return { ok: false, stdout: '', stderr: 'HTTP 502: Bad Gateway' };
    const url = (n: number) => `https://github.com/acme/app/pull/${n}`;
    if (args[0] === 'pr' && args[1] === 'list') {
      const head = args.includes('--head') ? flag(args, '--head') : undefined;
      if (head === undefined) return ok('[]');
      return ok(JSON.stringify(gh.prs.filter((p) => p.head === head).map((p) => ({ number: p.number, url: url(p.number), title: p.title, body: p.body, baseRefName: p.base, isCrossRepository: false }))));
    }
    if (args[0] === 'pr' && args[1] === 'create') {
      if (gh.noDrafts) return { ok: false, stdout: '', stderr: 'GraphQL: Draft pull requests are not supported in this repository. (createPullRequest)' };
      const number = 40 + gh.prs.length;
      gh.prs.push({ number, head: flag(args, '--head'), title: flag(args, '--title'), body: flag(args, '--body'), base: flag(args, '--base'), draft: args.includes('--draft') });
      return ok(`${url(number)}\n`);
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const pr = gh.prs.find((p) => p.number === Number(args[2]))!;
      return ok(JSON.stringify({ headRefName: pr.head, isCrossRepository: false, state: 'OPEN' }));
    }
    if (args.includes('PATCH')) {
      const pr = gh.prs.find((p) => args.some((a) => a.endsWith(`/pulls/${p.number}`)))!;
      for (const a of args) if (a.startsWith('title=')) pr.title = a.slice(6);
      return ok('');
    }
    if (args[0] === 'api') return { ok: false, stdout: '', stderr: 'gh: Branch not found (HTTP 404)' };
    return ok('{}');
  };
  return gh;
}
