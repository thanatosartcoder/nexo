import { expect, it } from 'vitest';
import { buildDiagnostic, redact } from './diagnostic';

const repos = [{ path: '/Users/ana/dev/tienda', name: 'tienda' }];

it('hides people, projects, addresses and secrets', () => {
  const out = redact(
    [
      'repo /Users/ana/dev/tienda/src/a.ts',
      'repos [tienda]',
      'C:\\Users\\Ana Peña\\AppData\\npm\\claude.cmd',
      '"C:\\\\Users\\\\Ana Peña\\\\x"',
      '/home/ana/.local/bin/agy',
      'logged in as ana@example.com',
      'https://jira.example.com/browse/AB-1?token=x',
      'token ghp_abcdefghijklmnopqrstuvwxyz0123456789',
      'key sk-ant-abc123def456ghi789',
      'Bearer abc.def.ghi',
      'id 0123456789abcdef0123456789abcdef01',
    ].join('\n'),
    repos,
  );
  for (const secret of ['ana', 'Ana', 'Peña', 'tienda', 'AB-1', 'ghp_', 'sk-ant', 'abc.def', '0123456789abcdef']) expect(out, secret).not.toContain(secret);
  expect(out).toContain('<repo 1>/src/a.ts');
  expect(out).toContain('AppData\\npm\\claude.cmd');
  expect(out).toContain('https://jira.example.com/…');
});

it('lists the system, the CLIs and the last lines of the log', () => {
  const out = buildDiagnostic({
    version: '0.0.1',
    report: { checkedAt: 'x', repoPath: repos[0]!.path, summary: { ok: 1, warn: 0, error: 0 }, system: { os: 'win32', release: '10.0.26100', arch: 'x64', node: 'v24.1.0' }, checks: [{ id: 'cli:git', category: 'cli', code: 'git', status: 'ok', detailMsg: { code: 'doctor.git.installed', message: 'Git installed' } }] },
    cliTools: [{ id: 'claude-code', label: 'Claude Code', bin: 'claude', installed: true, version: '2.1.358', path: 'C:\\Users\\ana\\claude.exe' }],
    log: Array.from({ length: 80 }, (_, i) => `line ${i}`),
    repos,
  });
  expect(out).toContain('Nexo 0.0.1');
  expect(out).toContain('win32 10.0.26100 x64 · Node v24.1.0');
  expect(out).toContain('Claude Code 2.1.358 · C:\\Users\\<user>\\claude.exe');
  expect(out).toContain('[ok] git: Git installed');
  expect(out).not.toContain('line 29\n');
  expect(out).toContain('line 79');
});
