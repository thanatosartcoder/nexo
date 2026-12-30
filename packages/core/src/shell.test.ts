import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ShellManager } from './shell';

describe('Fase 12.2 · Interactive worktree PTY shell (ShellManager)', () => {
  it.skipIf(process.platform === 'win32')('opens a real PTY in the target directory, runs a command, resizes and closes cleanly', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'nexo-pty-'));
    let opened = false;
    let closed = false;
    let output = '';

    const manager = new ShellManager({
      onOpened: (info) => {
        opened = info.cwd === cwd;
      },
      onOutput: (_taskId, data) => {
        output += data;
      },
      onClosed: () => {
        closed = true;
      },
    });

    try {
      const info = manager.open('t1', cwd, 90, 24);
      expect(opened).toBe(true);
      expect(info.cwd).toBe(cwd);
      expect(manager.has('t1')).toBe(true);

      manager.resize('t1', 110, 32);
      manager.write('t1', 'echo NEXO_PTY_OK\n');

      const deadline = Date.now() + 4000;
      while (!output.includes('NEXO_PTY_OK') && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 50));
      }
      expect(output).toContain('NEXO_PTY_OK');
    } finally {
      manager.close('t1');
    }

    expect(manager.has('t1')).toBe(false);
    expect(closed).toBe(true);
  });
});
