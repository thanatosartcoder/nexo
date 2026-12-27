/** Pure geometry for the 3D machine's rounded outlines (no three import, so it is unit-tested in node). */

export type CornerRadii = { tl: number; tr: number; br: number; bl: number };

/**
 * Outline of a `w × h` rectangle centred at the origin with rounded corners, counter-clockwise.
 * Each rounded corner gets `segments + 1` points; a square corner (radius 0) is a single point.
 * Radii are clamped to half the shorter side.
 */
export function roundedRectPoints(w: number, h: number, radius: number | CornerRadii, segments = 8): [number, number][] {
  const max = Math.min(w, h) / 2;
  const r = typeof radius === 'number' ? { tl: radius, tr: radius, br: radius, bl: radius } : radius;
  const clamp = (v: number) => Math.max(0, Math.min(v, max));
  const hw = w / 2;
  const hh = h / 2;
  // Corner centre sign and the arc's start angle, in counter-clockwise order.
  const corners: { r: number; sx: number; sy: number; a0: number }[] = [
    { r: clamp(r.br), sx: 1, sy: -1, a0: -Math.PI / 2 },
    { r: clamp(r.tr), sx: 1, sy: 1, a0: 0 },
    { r: clamp(r.tl), sx: -1, sy: 1, a0: Math.PI / 2 },
    { r: clamp(r.bl), sx: -1, sy: -1, a0: Math.PI },
  ];
  const pts: [number, number][] = [];
  for (const c of corners) {
    if (c.r === 0) {
      pts.push([c.sx * hw, c.sy * hh]);
      continue;
    }
    const cx = c.sx * (hw - c.r);
    const cy = c.sy * (hh - c.r);
    for (let i = 0; i <= segments; i++) {
      const a = c.a0 + (i / segments) * (Math.PI / 2);
      pts.push([cx + c.r * Math.cos(a), cy + c.r * Math.sin(a)]);
    }
  }
  // A side of length 0 (pill shapes) repeats the point where two arcs meet; repeats break triangulation.
  const same = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9;
  const out = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]!));
  if (out.length > 1 && same(out[0]!, out[out.length - 1]!)) out.pop();
  return out;
}

/**
 * ExtrudeGeometry inputs for a thin slab whose outer size, bevel included, is `w × d × t`. The bevel grows
 * the shape by `bevelSize` in plan and by `bevelThickness` on both faces, so both are taken off first.
 */
export function slabParams(x: { w: number; d: number; t: number; radius: number; bevel: number }): {
  shapeW: number;
  shapeD: number;
  shapeRadius: number;
  depth: number;
  bevelSize: number;
  bevelThickness: number;
} {
  const bevelThickness = Math.min(x.bevel, x.t * 0.4);
  const bevelSize = x.bevel;
  return {
    shapeW: x.w - 2 * bevelSize,
    shapeD: x.d - 2 * bevelSize,
    shapeRadius: Math.max(0, x.radius - bevelSize),
    depth: x.t - 2 * bevelThickness,
    bevelSize,
    bevelThickness,
  };
}

/** Planar UV of a point of a `w × h` shape centred at the origin. */
export function planarUv(x: number, y: number, w: number, h: number): [number, number] {
  return [x / w + 0.5, y / h + 0.5];
}
