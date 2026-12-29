import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Root } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { attachLabel } from './labelRoot';

function fakes() {
  const calls: string[] = [];
  const el = { remove: () => calls.push('remove') } as unknown as HTMLElement;
  const root = { render: vi.fn(), unmount: () => calls.push('unmount') } as unknown as Root;
  const parent = { appendChild: () => calls.push('append') } as unknown as Node;
  return { calls, el, root, parent };
}

describe('attachLabel', () => {
  it('leaves the page at once and unmounts only after React has finished', async () => {
    const f = fakes();
    const label = attachLabel(f.parent, f.el, f.root);
    label.render('hi');
    expect(f.root.render).toHaveBeenCalledWith('hi');
    label.detach();
    expect(f.calls).toEqual(['append', 'remove']);
    await Promise.resolve();
    expect(f.calls).toEqual(['append', 'remove', 'unmount']);
  });

  it("keeps drei's Html out of the app: it reuses its element and loses labels", () => {
    const src = join(import.meta.dirname, '..');
    const users = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.tsx'))
      .filter((f) => /import \{[^}]*\bHtml\b[^}]*\} from '@react-three\/drei'/.test(readFileSync(join(src, f), 'utf8')));
    expect(users).toEqual([]);
  });
});
