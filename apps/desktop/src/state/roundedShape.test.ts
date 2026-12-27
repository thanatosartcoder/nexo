import { describe, expect, it } from 'vitest';
import { planarUv, roundedRectPoints, slabParams } from './roundedShape';

const area = (pts: [number, number][]) => pts.reduce((s, [x, y], i) => {
  const [nx, ny] = pts[(i + 1) % pts.length]!;
  return s + (x * ny - nx * y) / 2;
}, 0);

describe('roundedShape', () => {
  it('a rounded rect stays inside its box, runs counter-clockwise and loses the corner area', () => {
    const pts = roundedRectPoints(2.2, 1.5, 0.15, 8);
    expect(pts).toHaveLength(4 * 9);
    for (const [x, y] of pts) {
      expect(Math.abs(x)).toBeLessThanOrEqual(1.1 + 1e-9);
      expect(Math.abs(y)).toBeLessThanOrEqual(0.75 + 1e-9);
    }
    expect(area(pts)).toBeGreaterThan(0);
    expect(area(pts)).toBeCloseTo(2.2 * 1.5 - (4 - Math.PI) * 0.15 ** 2, 2);
  });
  it('per-corner radii: square bottom corners touch the box corner, the radius is clamped', () => {
    const pts = roundedRectPoints(2, 1, { tl: 0.1, tr: 0.1, br: 0, bl: 0 }, 6);
    expect(pts).toContainEqual([-1, -0.5]);
    expect(pts).toContainEqual([1, -0.5]);
    expect(pts).not.toContainEqual([1, 0.5]);
    const clamped = roundedRectPoints(1, 0.4, 5, 4);
    expect(area(clamped)).toBeCloseTo(1 * 0.4 - (4 - Math.PI) * 0.2 ** 2, 2);
  });
  it('a pill-shaped outline has no repeated consecutive points (they break triangulation)', () => {
    const pts = roundedRectPoints(0.3, 0.03, 0.015, 6);
    pts.forEach(([x, y], i) => {
      const [nx, ny] = pts[(i + 1) % pts.length]!;
      expect(Math.hypot(nx - x, ny - y)).toBeGreaterThan(1e-9);
    });
  });
  it('slabParams shrinks the shape and depth so the bevel lands on the requested outer size', () => {
    const p = slabParams({ w: 2.2, d: 1.5, t: 0.07, radius: 0.15, bevel: 0.012 });
    expect(p.shapeW + 2 * p.bevelSize).toBeCloseTo(2.2, 9);
    expect(p.shapeD + 2 * p.bevelSize).toBeCloseTo(1.5, 9);
    expect(p.depth + 2 * p.bevelThickness).toBeCloseTo(0.07, 9);
    expect(p.shapeRadius).toBeCloseTo(0.15 - 0.012, 9);
    // A bevel thicker than half the slab is capped so the depth never goes negative.
    const thin = slabParams({ w: 1, d: 1, t: 0.01, radius: 0.1, bevel: 0.02 });
    expect(thin.depth).toBeGreaterThan(0);
    expect(thin.depth + 2 * thin.bevelThickness).toBeCloseTo(0.01, 9);
  });
  it('planarUv maps the box to 0–1', () => {
    expect(planarUv(-1, -0.5, 2, 1)).toEqual([0, 0]);
    expect(planarUv(1, 0.5, 2, 1)).toEqual([1, 1]);
    expect(planarUv(0, 0, 2, 1)).toEqual([0.5, 0.5]);
  });
});
