import { describe, expect, it } from 'vitest';
import { shellCommand, toolLine } from './tool-line';

// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

describe('toolLine', () => {
  it('shows an edit with its relative path and line counts', () => {
    const line = toolLine('Edit', { file_path: '/w/src/a.ts', old_string: 'a\nb', new_string: 'a\nb\nc\n' }, '/w');
    expect(plain(line)).toBe('✎ Edit  src/a.ts  +3 −2\n');
    expect(line).toContain('\x1b[32m');
    expect(line).toContain('\x1b[31m−2');
  });

  it('sums MultiEdit edits and counts Write content as additions', () => {
    expect(plain(toolLine('MultiEdit', { file_path: 'x.ts', edits: [{ old_string: 'a', new_string: 'b\nc' }, { old_string: 'd', new_string: '' }] }))).toBe(
      '✎ MultiEdit  x.ts  +2 −2\n',
    );
    expect(plain(toolLine('Write', { file_path: '/w/n.md', content: 'one\ntwo\n' }, '/w'))).toBe('✎ Write  n.md  +2 −0\n');
  });

  it('accepts camelCase inputs from ACP agents', () => {
    expect(plain(toolLine('edit', { filePath: 'b.ts', oldString: 'x', newString: 'y' }))).toBe('✎ edit  b.ts  +1 −1\n');
  });

  it('keeps paths outside the worktree absolute', () => {
    expect(plain(toolLine('Read', { file_path: '/etc/hosts' }, '/w'))).toBe('◦ Read  /etc/hosts\n');
  });

  it('shows shell commands on one clipped line', () => {
    expect(plain(toolLine('Bash', { command: 'pnpm test\n--filter core' }))).toBe('$ pnpm test ⏎ --filter core\n');
    const long = plain(toolLine('Bash', { command: 'x'.repeat(900) }));
    expect(long.length).toBeLessThan(610);
    expect(long).toContain('…');
  });

  it('gives the running command written as in its line', () => {
    for (const command of ['pnpm test\n--filter core', 'x'.repeat(900)]) {
      expect(plain(toolLine('Bash', { command }))).toBe(`$ ${shellCommand('Bash', { command })}\n`);
    }
    expect(shellCommand('Read', { command: 'x' })).toBeUndefined();
  });

  it("names the file of Gemini's own tools", () => {
    expect(plain(toolLine('read_file', { file_path: '/w/src/a.ts' }, '/w'))).toBe('◦ read_file  src/a.ts\n');
    expect(plain(toolLine('edit_file', { file_path: '/w/src/a.ts' }, '/w'))).toBe('✎ edit_file  src/a.ts\n');
  });

  it('dims reads and searches', () => {
    const line = toolLine('Grep', { pattern: 'status_id' });
    expect(plain(line)).toBe('◦ Grep  status_id\n');
    expect(line.startsWith('\x1b[2m')).toBe(true);
  });

  it('summarises todos, subagents and MCP tools', () => {
    expect(plain(toolLine('TodoWrite', { todos: [{ status: 'completed' }, { status: 'pending' }] }))).toBe('☐ TodoWrite  1/2\n');
    expect(plain(toolLine('Task', { description: 'Find callers' }))).toBe('◆ Task  Find callers\n');
    expect(plain(toolLine('mcp__context-hub__search_memory', { query: 'auth' }))).toBe('▸ context-hub · search_memory  auth\n');
  });

  it('strips control characters from agent-supplied text', () => {
    expect(toolLine('Bash', { command: 'echo \x1b[2Jhi' })).not.toContain('\x1b[2J');
  });

  it('copes with missing or odd input', () => {
    expect(plain(toolLine('Edit', undefined))).toBe('✎ Edit\n');
    expect(plain(toolLine('Weird', 42))).toBe('▸ Weird\n');
  });
});
