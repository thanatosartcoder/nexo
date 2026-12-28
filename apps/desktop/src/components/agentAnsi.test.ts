import { describe, expect, it } from 'vitest';
import { createMarkdownAnsi } from './agentAnsi';

// eslint-disable-next-line no-control-regex
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '');

describe('createMarkdownAnsi', () => {
  it('styles headings, bold and inline code', () => {
    const f = createMarkdownAnsi();
    const out = f('## Plan\n**Pendiente:** run `pnpm test`\n');
    expect(plain(out)).toBe('Plan\nPendiente: run pnpm test\n');
    expect(out).toContain('\x1b[1m\x1b[35mPlan');
    expect(out).toContain('\x1b[1mPendiente:\x1b[0m');
    expect(out).toContain('\x1b[36mpnpm test\x1b[0m');
  });

  it('keeps ** inside code spans literal', () => {
    expect(plain(createMarkdownAnsi()('use `a**b**c`\n'))).toBe('use a**b**c\n');
  });

  it('turns list markers into bullets and quotes into a bar', () => {
    expect(plain(createMarkdownAnsi()('- one\n  * two\n> note\n'))).toBe('• one\n  • two\n│ note\n');
  });

  it('tracks fenced code across chunks and leaves its content alone', () => {
    const f = createMarkdownAnsi();
    const out = f('```ts\n') + f('const **x** = 1;\n# not a heading\n') + f('```\nafter **b**\n');
    expect(plain(out)).toBe('```ts\n│ const **x** = 1;\n│ # not a heading\n```\nafter b\n');
  });

  it('passes lines that already carry escape codes through untouched', () => {
    const line = '\x1b[2m✓ done\x1b[0m\n';
    expect(createMarkdownAnsi()(line)).toBe(line);
  });

  it('does not treat the continuation of a split line as a new line', () => {
    const f = createMarkdownAnsi();
    expect(plain(f('see the ') + f('- flag\n'))).toBe('see the - flag\n');
  });
});
