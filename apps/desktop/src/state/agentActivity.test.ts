import { describe, expect, it } from 'vitest';
import { commandPhrase, isChange, isProblem, readActivity, runningSteps, summarize, type ActivityItem } from './agentActivity';

const tool = (line: string) => `\x1b[36m${line}\x1b[0m\n`;
const steps = (chunks: string[]) => readActivity(chunks).map((i) => (i.kind === 'text' ? `text:${i.text.trim()}` : [i.phrase, i.count && i.count > 1 ? `x${i.count}` : '', i.command ?? i.detail ?? i.files?.map((f) => f.path).join(', ') ?? '', i.permission ? `[${i.permission}]` : '', i.failed ? '[failed]' : ''].filter(Boolean).join(' ')));

describe('agent activity', () => {
  it('reads runs saved in the old Spanish format, grouping repeats', () => {
    const run = [
      tool('● gemini-4-carbon-medium · sesión 45ae1052'),
      ...Array<string>(7).fill(tool('▸ read_file')),
      tool('▸ update_steps'),
      '✖ permiso denegado (Run update_steps): tipo de herramienta no permitido (other)\n',
      '✖ herramienta falló: Run update_steps\n',
      '↻ el agente se detuvo tras una acción bloqueada; Hub IA le pide continuar\n',
      tool('▸ mcp__context-hub__get_project_context'),
      tool('▸ mcp__context-hub__get_handoff'),
      tool('▸ read_file'),
      '✖ herramienta falló: File CLAUDE.md\n',
      tool('▸ run_command'),
      '✖ permiso denegado (git status --short && git rev-parse HEAD): no se permite encadenar, redirigir ni sustituir comandos; ejecuta un comando simple\n',
      '✖ herramienta falló: git status --short && git rev-parse HEAD\n',
      tool('▸ run_command'),
      '✖ permiso denegado (git rev-parse HEAD): comando no está en la lista permitida (Ajustes · Comandos): git rev-parse HEAD\n',
      '✖ herramienta falló: git rev-parse HEAD\n',
      tool('✓ terminado'),
    ];
    expect(steps(run)).toEqual([
      'start gemini-4-carbon-medium',
      'read x7',
      'plan',
      'denied update_steps',
      'continuing',
      'projectNotes',
      'handoffRead',
      'read',
      'failed File CLAUDE.md',
      'deniedChained git status --short && git rev-parse HEAD',
      'deniedNotListed git rev-parse HEAD',
      'done',
    ]);
  });

  it('reads the current format of Claude, hiding internal steps', () => {
    const run = [
      tool('● claude-sonnet-5-5 · session 0e795053'),
      tool('▸ ToolSearch  select:mcp__browser__browser_snapshot'),
      tool('▸ browser · browser_snapshot'),
      'I need the menu link.\n',
      "I'll search the file.\n",
      '\x1b[33m$ grep -n -m8 -E "Page URL" /a/b.txt\x1b[0m\n',
      '\x1b[36m▸ browser · browser_navigate\x1b[0m\x1b[2m  http://acme.my-app.test/\x1b[0m\n',
      tool('▸ browser · browser_find  top menu'),
      '✖ tool failed: Permission for this tool use was denied. It requires approval, and this session has no approval surface\n',
      tool('▸ browser · browser_type  secret text'),
      tool('▸ browser · browser_take_screenshot  css'),
      tool('▸ context-hub · write_browser_report  After reloading'),
      tool('▸ context-hub · write_handoff  Ensayo 2'),
      tool('✓ done'),
    ];
    expect(steps(run)).toEqual([
      'start claude-sonnet-5-5',
      'pageLook',
      "text:I need the menu link.\nI'll search the file.",
      'search grep -n -m8 -E "Page URL" /a/b.txt',
      'pageOpen http://acme.my-app.test/',
      'pageFind',
      'denied',
      'pageType',
      'pageShot',
      'testReport',
      'handoffWrite',
      'done',
    ]);
  });

  it('names the files read and edited', () => {
    const run = [
      '\x1b[2m◦ Read  src/a.ts\x1b[0m\n',
      '\x1b[2m◦ read_file  src/b.ts\x1b[0m\n',
      '\x1b[2m◦ Grep  Company\x1b[0m\n',
      '\x1b[32m✎ \x1b[1mEdit\x1b[0m  \x1b[32msrc/a.ts\x1b[0m  \x1b[32m+2\x1b[0m \x1b[31m−1\x1b[0m\n',
      tool('☐ TodoWrite  2/5'),
      tool('◆ Task  look around'),
    ];
    expect(steps(run)).toEqual(['read x2 src/a.ts, src/b.ts', 'search Company', 'edit src/a.ts', 'plan 2/5', 'helper look around']);
    expect(readActivity(run)[2]).toMatchObject({ files: [{ path: 'src/a.ts', add: 2, del: 1 }] });
  });

  it('explains approvals, tests and errors', () => {
    const run = [
      '⏸ waiting for your approval to run: npx eslint .\n',
      '✓ permission approved (once): npx eslint .\n',
      '⏸ esperando tu aprobación para ejecutar: npm test\n',
      '✓ permiso aprobado (siempre en este repo): npm test\n',
      '✖ tool failed: Exit code 1\nsome output\nmore\n',
      '\n▸ Running tests: pnpm test\n',
      '\n\x1b[31m✖ Tests failed (3.2 s)\x1b[0m\nFAIL a.test.ts\n',
      '\n\x1b[32m✔ Tests passed (1.0 s)\x1b[0m\n',
      '\n\x1b[31m✖ quota exhausted\x1b[0m\n',
      tool('✖ finished with errors'),
    ];
    expect(steps(run)).toEqual([
      'check npx eslint . [once]', 'runTests npm test [always]', 'commandFailed',
      'tests pnpm test', 'testsFailed 3.2 s', 'testsPassed 1.0 s', 'error quota exhausted', 'doneErrors',
    ]);
  });

  it('keeps every file of a group, adding up repeated edits', () => {
    const edit = (f: string, a: number, d: number) => `\x1b[32m✎ \x1b[1mEdit\x1b[0m  \x1b[32m${f}\x1b[0m  \x1b[32m+${a}\x1b[0m \x1b[31m−${d}\x1b[0m\n`;
    const [reads, edits] = readActivity([
      ...['a.ts', 'b.ts', 'c.ts', 'd.ts', 'a.ts'].map((f) => tool(`◦ Read  ${f}`)),
      tool('▸ read_file'),
      edit('a.ts', 2, 1),
      edit('b.ts', 1, 0),
      edit('a.ts', 3, 0),
    ]);
    expect(reads).toMatchObject({ phrase: 'read', count: 5, files: [{ path: 'a.ts' }, { path: 'b.ts' }, { path: 'c.ts' }, { path: 'd.ts' }] });
    expect(edits).toMatchObject({ phrase: 'edit', count: 2, files: [{ path: 'a.ts', add: 5, del: 1 }, { path: 'b.ts', add: 1, del: 0 }] });
  });

  it('puts the permission and the failure on the command they belong to', () => {
    const run = [
      tool('$ rg -l "Role" tests/'),
      tool('◦ read_file  a.ts'),
      '⏸ waiting for your approval to run: rg -l "Role" tests/\n',
      '✓ permission approved (once): rg -l "Role" tests/\n',
      tool('$ npm test'),
      '✖ permission denied (Run npm test): command is not in the allowed list (Settings · Allowed commands): npm test\n',
      '✖ tool failed: Run npm test\n',
      tool(`$ make ${'x'.repeat(20)}…`),
      `⏸ waiting for your approval to run: make ${'x'.repeat(40)}\n`,
      tool('$ npx eslint .'),
      '✖ tool failed: npx eslint .\n',
    ];
    expect(steps(run)).toEqual([
      'search rg -l "Role" tests/ [once]',
      'read a.ts',
      'deniedNotListed npm test',
      `command make ${'x'.repeat(40)} [waiting]`,
      'check npx eslint . [failed]',
    ]);
    expect(readActivity(run)[2]).toMatchObject({ note: 'command is not in the allowed list (Settings · Allowed commands): npm test' });
  });

  it('keeps what a tool said when it failed', () => {
    expect(readActivity(['✖ tool failed: Exit code 1\nsome output\n'])[0]).toMatchObject({ phrase: 'commandFailed', note: 'Exit code 1\nsome output' });
  });

  it('sums up a run and tells changes and problems apart', () => {
    const items = readActivity([
      tool('◦ Read  a.ts'), tool('▸ read_file'), tool('$ npm test'), tool('◦ Read  a.ts'),
      tool('✎ Edit  a.ts  +1 −0'), tool('✎ Write  b.ts  +9 −0'),
      '✖ permission denied (rm x): arguments that write or delete are not allowed\n',
      tool('$ make'), '✖ tool failed: make\n', '✖ tool failed: Exit code 2\n',
    ]);
    expect(summarize(items)).toEqual({ read: 2, edited: 2, commands: 2, denied: 1, failed: 2 });
    expect(items.filter(isChange)).toHaveLength(2);
    expect(items.filter(isProblem)).toHaveLength(3);
  });

  it('finds the steps that are running', () => {
    const items = readActivity([tool('$ npm test'), tool('$ npm test'), tool('$ make'), '⏸ waiting for your approval to run: make\n', tool('◦ Read  a.ts')]);
    const run = (command: string) => ({ command, startedAt: command });
    expect([...runningSteps(items, [run('npm test'), run('make'), run('gone')])]).toEqual([[1, 'npm test']]);
    expect([...runningSteps(items, [run('npm test'), run('npm test')]).keys()]).toEqual([1, 0]);
  });

  it('never takes what the agent writes for a step', () => {
    expect(steps(['$ rm -rf is dangerous\n▸ not a tool\n✓ done\n'])).toEqual(['text:$ rm -rf is dangerous\n▸ not a tool\n✓ done']);
  });

  it('shows an unknown tool by a readable name', () => {
    expect(steps([tool('▸ jira · create_new_issue  ABC')])).toEqual(['tool create new issue · jira']);
  });
});

describe('command phrases', () => {
  it.each([
    ['git status --short', 'gitLook'],
    ['git diff --stat origin/main...HEAD', 'gitLook'],
    ['git push', 'git'],
    ['APP_ENV=testing git commit -m "feat(x): a; b" -m "cut (here…', 'commit'],
    ['git commit -m x; rm -rf y', 'command'],
    ['git commit -m "$(rm x)…', 'command'],
    ['git branch -D x', 'git'],
    ['rg -n "a|b" docs | head -5', 'search'],
    ['cd /x && ls -la', 'folder'],
    ['ls -la src/a/', 'folder'],
    ['APP_ENV=testing vendor/bin/pest --filter=X', 'runTests'],
    ['npx vitest run a.test.ts', 'runTests'],
    ['env APP_ENV=testing php -d error_reporting=1 vendor/bin/pest a.php', 'runTests'],
    ['pnpm typecheck', 'check'],
    ['vendor/bin/phpstan analyse', 'check'],
    ['npm install', 'install'],
    ['npm run build', 'build'],
    ['gh pr view 1', 'github'],
    ['gh pr merge 1', 'command'],
    // Anything that may change files never hides behind a harmless phrase.
    ['git status; rm -rf dist', 'command'],
    ['sed -i s/a/b/ f', 'command'],
    ['sed -n 1,5p f', 'read'],
    ['cat a > b', 'command'],
    ['find . -name x -delete', 'command'],
    ['ls $(rm x)', 'command'],
    ['ls & rm x', 'command'],
    ['cat a\nrm b', 'command'],
    ['cat a ⏎ rm b', 'command'],
    ['rg x 2>/dev/null', 'search'],
    ['python3 x.py', 'command'],
  ])('%s → %s', (cmd, phrase) => expect(commandPhrase(cmd)).toBe(phrase));
});

it('extending a run gives the same as reading it whole', () => {
  const chunks = [tool('▸ read_file'), tool('▸ read_file'), 'a\n', 'b\n'];
  const all: ActivityItem[] = readActivity(chunks);
  expect(readActivity(chunks.slice(2), readActivity(chunks.slice(0, 2)))).toEqual(all);
});
