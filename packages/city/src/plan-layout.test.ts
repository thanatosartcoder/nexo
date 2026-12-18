import { describe, expect, it } from 'vitest';
import { doorSide, layoutPlan, roomSize, type PlanLayoutInput } from './plan-layout';

const chain = (wing: string, n: number) => Array.from({ length: n }, (_, i) => ({ path: `${wing}/f${i}.ts`, wing, rank: i === 0 ? 1 : 0.2 }));
const links = (wing: string, n: number) => Array.from({ length: n - 1 }, (_, i) => ({ from: `${wing}/f${i}.ts`, to: `${wing}/f${i + 1}.ts`, weight: 1 }));
const input: PlanLayoutInput = {
  rooms: [...chain('a', 6), ...chain('b', 6)],
  corridors: [...links('a', 6), ...links('b', 6)],
  doors: [
    { module: 'east', dx: 10, dy: 1 },
    { module: 'north', dx: 0, dy: -5 },
    { module: 'unknown', dx: 0, dy: 0 },
  ],
};
const center = (r: { x: number; y: number; w: number; h: number }) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y);

describe('plan layout', () => {
  it('doorSide maps directions to the border side', () => {
    expect(doorSide(5, 1)).toBe('e');
    expect(doorSide(-5, 1)).toBe('w');
    expect(doorSide(1, -5)).toBe('n');
    expect(doorSide(1, 5)).toBe('s');
    expect(doorSide(0, 0)).toBe('s');
  });

  it('roomSize grows with rank in three steps', () => {
    expect(roomSize(1).w).toBeGreaterThan(roomSize(0.5).w);
    expect(roomSize(0.5).w).toBeGreaterThan(roomSize(0).w);
  });

  it('is deterministic for the same seed', () => {
    expect(layoutPlan(input, 7)).toEqual(layoutPlan(input, 7));
  });

  it('keeps rooms inside the bounds and puts doors on the side they face', () => {
    const l = layoutPlan(input);
    const { x, y, w, h } = l.bounds;
    for (const r of Object.values(l.rooms)) {
      expect(r.x).toBeGreaterThanOrEqual(x);
      expect(r.y).toBeGreaterThanOrEqual(y);
      expect(r.x + r.w).toBeLessThanOrEqual(x + w);
      expect(r.y + r.h).toBeLessThanOrEqual(y + h);
    }
    expect(l.doors.east).toMatchObject({ side: 'e', x: x + w });
    expect(l.doors.north).toMatchObject({ side: 'n', y });
    expect(l.doors.unknown!.side).toBe('s');
  });

  it('groups rooms of the same wing closer together than rooms of another wing', () => {
    const l = layoutPlan(input);
    const pts = (wing: string) => input.rooms.filter((r) => r.wing === wing).map((r) => center(l.rooms[r.path]!));
    const a = pts('a');
    const b = pts('b');
    const avg = (xs: number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
    const intra = avg([...a.flatMap((p, i) => a.slice(i + 1).map((q) => dist(p, q))), ...b.flatMap((p, i) => b.slice(i + 1).map((q) => dist(p, q)))]);
    const inter = avg(a.flatMap((p) => b.map((q) => dist(p, q))));
    expect(intra).toBeLessThan(inter);
    expect(l.wings.map((w) => w.wing).sort()).toEqual(['a', 'b']);
  });
});
