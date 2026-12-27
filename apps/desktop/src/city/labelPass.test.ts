import { describe, expect, it } from 'vitest';
import { runLabelPass } from './labelPass';
import type { LabelEntry } from './labelRegistry';

const mk = (priority: number, always = false) => {
  const ref = { current: null as HTMLElement | null };
  const e = { obj: {}, el: ref, anchorY: 0, chars: 6, priority, always } as unknown as LabelEntry;
  return { e, ref };
};
const el = () => ({ style: { opacity: '' } }) as unknown as HTMLElement;

describe('runLabelPass', () => {
  it('handles a ref that is filled after registration', () => {
    const a = mk(1);
    const b = mk(9);
    const reg = new Map([['a', a.e], ['b', b.e]]);
    const proj = () => ({ x: 100, y: 100, z: 0.5 });
    runLabelPass(reg, proj, 800, 600); // refs still null: must not throw
    a.ref.current = el();
    b.ref.current = el();
    runLabelPass(reg, proj, 800, 600);
    expect(b.ref.current.style.opacity).toBe('1');
    expect(a.ref.current.style.opacity).toBe('0');
  });
  it('hides off-screen and behind-camera labels without letting them block others', () => {
    const a = mk(9);
    const b = mk(1);
    const c = mk(5);
    a.ref.current = el();
    b.ref.current = el();
    c.ref.current = el();
    const reg = new Map([['a', a.e], ['b', b.e], ['c', c.e]]);
    const pos: Record<string, { x: number; y: number; z: number }> = { a: { x: 100, y: 100, z: 1.2 }, b: { x: 100, y: 100, z: 0.5 }, c: { x: -500, y: 100, z: 0.5 } };
    const ids = [...reg.keys()];
    let i = 0;
    runLabelPass(reg, () => pos[ids[i++]!]!, 800, 600);
    expect(a.ref.current.style.opacity).toBe('0');
    expect(b.ref.current.style.opacity).toBe('1');
    expect(c.ref.current.style.opacity).toBe('0');
  });
});
