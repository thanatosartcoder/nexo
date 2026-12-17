import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fileFacts } from './analyze';

describe('fileFacts cache', () => {
  it('reads an import-free file once and reuses the cached facts', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'facts-'));
    await writeFile(join(repo, 'a.ts'), 'export const a = 1;\n');
    const first = await fileFacts(repo, 'a.ts', true);
    expect(first?.imports).toEqual([]);
    expect(await fileFacts(repo, 'a.ts', true)).toBe(first);
  });

  it('re-reads when imports are requested after a call without them', async () => {
    const repo = await mkdtemp(join(tmpdir(), 'facts-'));
    await writeFile(join(repo, 'b.ts'), "import x from './c';\n");
    const without = await fileFacts(repo, 'b.ts', false);
    expect(without?.imports).toEqual([]);
    expect((await fileFacts(repo, 'b.ts', true))?.imports).toEqual(['./c']);
  });
});
