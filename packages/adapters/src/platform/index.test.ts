import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { describe, expect, it } from 'vitest';
import { execProgram, isWindows, launch, locate, stop } from './index';

const text = async (s: NodeJS.ReadableStream) => {
  let out = '';
  for await (const d of s) out += String(d);
  return out;
};
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('launching programs', () => {
  it('passes hostile text untouched', async () => {
    const hostile = ['a & calc', 'x | y', '%PATH%', '^', '"quoted"', 'ñ', 'two\nlines', '$HOME'];
    const { stdout } = await execProgram('node', ['-e', 'process.stdout.write(JSON.stringify(process.argv.slice(1)))', ...hostile]);
    expect(JSON.parse(stdout)).toEqual(hostile);
  });

  it('locates a program and reports a missing one as a failed process', async () => {
    expect(locate('git')).toMatch(/git/);
    expect(locate('no-such-cli-nexo')).toBeUndefined();
    const child = launch('no-such-cli-nexo', [], { stdio: ['ignore', 'pipe', 'pipe'] });
    const failed = await Promise.race([once(child, 'error').then(() => true), once(child, 'close').then(([code]) => code !== 0)]);
    expect(failed).toBe(true);
  });

  it('stops a process', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']);
    await once(child, 'spawn');
    stop(child);
    await once(child, 'close');
    expect(alive(child.pid!)).toBe(false);
  });

  // On Unix the desktop stops the whole process group; here each agent is stopped with its children.
  it.runIf(isWindows)('stops the children too', async () => {
    const script = `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)']); console.log(c.pid); setInterval(() => {}, 1000)`;
    const child = launch('node', ['-e', script], { stdio: ['ignore', 'pipe', 'inherit'] });
    const [line] = await once(child.stdout!, 'data');
    const grandchild = Number(String(line));
    expect(alive(grandchild)).toBe(true);
    stop(child);
    await once(child, 'close');
    await expect.poll(() => alive(grandchild), { timeout: 5_000 }).toBe(false);
  });

  it.runIf(isWindows)('says why a program cannot start', async () => {
    const child = launch('no-such-cli-nexo', [], { stdio: ['ignore', 'pipe', 'pipe'] });
    expect(await text(child.stderr!)).toBe('no-such-cli-nexo was not found on this computer');
  });
});
