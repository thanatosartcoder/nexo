import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { gitRepo } from './test-helpers';

const core = fileURLToPath(new URL('..', import.meta.url));

it('closes cleanly when the desktop closes its stdin', async () => {
  const home = mkdtempSync(join(tmpdir(), 'nexo-home-'));
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/bin.ts', '--repo', gitRepo(), '--port', '43917', '--global-db', join(home, 'g.sqlite')], {
    cwd: core,
    // An existing file stands in for the Context Hub bundle; nothing runs it here.
    env: { ...process.env, HOME: home, USERPROFILE: home, HUB_NO_EMBED: '1', HUB_STOP_ON_STDIN_END: '1', HUB_CONTEXT_HUB: join(core, 'package.json') },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let out = '';
  for await (const d of child.stdout) if ((out += String(d)).includes('hub core ·')) break;
  child.stdin.end();
  const [code] = await once(child, 'exit');
  expect(code).toBe(0);
}, 30_000);
