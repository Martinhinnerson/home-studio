// Draws a furniture model described as parts (src/core/model-spec.ts, #418). Pure and browser-safe. The mesh's
// groups are one per key of `materials` (the Material's `key` is that name), in the model's own colours, metres,
// centred on x = 0, y = 0, standing on z = 0, front +y.

import { Mesh, type V3 } from './mesh.ts';
import { roundedBox } from './floor-mesh.ts';
import type { Material } from './materials.ts';
import { MODEL_LIMITS, type ModelPart, type ModelSpec } from '../core/model-spec.ts';

const SEG = 24;
/** neighbouring faces of a turned shape closer than this are shaded as one surface */
const SMOOTH = Math.cos((40 * Math.PI) / 180);
const TRIANGLES = 60_000;
/** parts nearer than this touch, metres */
const TOUCH = 0.005;

type N2 = [number, number];

function lathe(out: Mesh, profile: [number, number][], m: Material): void {
  const faces: N2[] = [];                                       // each segment's outward normal (radial, up)
  for (let k = 0; k + 1 < profile.length; k++) {
    const dr = profile[k + 1][0] - profile[k][0], dz = profile[k + 1][1] - profile[k][1], l = Math.hypot(dr, dz) || 1;
    faces.push([dz / l, -dr / l]);
  }
  const joined = (a: N2, b: N2 | undefined): N2 => {
    if (!b || a[0] * b[0] + a[1] * b[1] < SMOOTH) return a;
    const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y) || 1;
    return [x / l, y / l];
  };
  const dir = Array.from({ length: SEG }, (_, i) => { const a = (i / SEG) * Math.PI * 2; return [Math.cos(a), Math.sin(a)]; });
  const at = (r: number, z: number, i: number): V3 => [dir[i][0] * r, dir[i][1] * r, z];
  const nrm = (n: N2, i: number): V3 => [dir[i][0] * n[0], dir[i][1] * n[0], n[1]];
  for (let k = 0; k < faces.length; k++) {
    const [ra, za] = profile[k], [rb, zb] = profile[k + 1];
    const lo = joined(faces[k], faces[k - 1]), hi = joined(faces[k], faces[k + 1]);
    for (let i = 0; i < SEG; i++) {
      const j = (i + 1) % SEG;
      if (ra > 1e-6) out.tri(at(ra, za, i), at(ra, za, j), at(rb, zb, j), m, [nrm(lo, i), nrm(lo, j), nrm(hi, j)]);
      if (rb > 1e-6) out.tri(at(ra, za, i), at(rb, zb, j), at(rb, zb, i), m, [nrm(lo, i), nrm(hi, j), nrm(hi, i)]);
    }
  }
  const [r0, z0] = profile[0], [r1, z1] = profile[profile.length - 1];
  if (r0 > 1e-6) out.face(dir.map((_, i) => at(r0, z0, i)).reverse(), m);
  if (r1 > 1e-6) out.face(dir.map((_, i) => at(r1, z1, i)), m);
}

/** One part at the origin of its `at`, unturned. */
function shapeOf(p: ModelPart, m: Material): Mesh {
  const out = new Mesh();
  switch (p.shape) {
    case 'box': {
      const [w, d, h] = p.size;
      if (p.round) roundedBox(out, -w / 2, -d / 2, w / 2, d / 2, 0, h, m, p.round);
      else out.box(-w / 2, -d / 2, w / 2, d / 2, 0, h, m);
      return out;
    }
    case 'cylinder': case 'ellipsoid': {
      // made round with radius 1, then squeezed: the normals follow (Mesh.add)
      const [w, d, h] = p.size, unit = new Mesh();
      if (p.shape === 'cylinder') unit.cyl(0, 0, 1, 0, h, m, SEG, p.top ?? 1);
      else unit.ball(0, 0, 0, 1, m, 1, 12, SEG);
      const ball = p.shape === 'ellipsoid';
      out.add(unit, [0, 0, ball ? h / 2 : 0], 0, [w / 2, d / 2, ball ? h / 2 : 1]);
      return out;
    }
    case 'turned': lathe(out, p.profile, m); return out;
    case 'panel': {
      const t = p.thick / 2;
      if (p.plane === 'xy') out.slab(p.points, -t, t, m);
      else out.prism(p.points, -t, t, m, p.plane === 'xz' ? 'y' : 'x');
      return out;
    }
  }
}

/** Turn a mesh of one part (degrees about x, then y, then z) round the middle of its box, in place. */
function turn(mesh: Mesh, rot: V3): void {
  const bb = mesh.bounds();
  if (!bb || !rot.some((r) => r % 360)) return;
  const mid: V3 = [(bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2, (bb.min[2] + bb.max[2]) / 2];
  const trig = rot.map((deg) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)]);
  const spin = (v: number[]) => {
    for (let axis = 0; axis < 3; axis++) {
      const [c, s] = trig[axis], a = (axis + 1) % 3, b = (axis + 2) % 3, x = v[a], y = v[b];
      v[a] = x * c - y * s;
      v[b] = x * s + y * c;
    }
    return v;
  };
  for (const g of mesh.groups.values()) {
    for (let i = 0; i < g.pos.length; i += 3) {
      const p = spin([g.pos[i] - mid[0], g.pos[i + 1] - mid[1], g.pos[i + 2] - mid[2]]);
      const n = spin([g.nrm[i], g.nrm[i + 1], g.nrm[i + 2]]);
      for (let k = 0; k < 3; k++) { g.pos[i + k] = p[k] + mid[k]; g.nrm[i + k] = n[k]; }
    }
  }
}

/** `side`: which way it is mirrored from the part as written (1 or -1 per axis). */
export interface Solid { part: number; copy: number; side: V3; mesh: Mesh }

/** Every solid of the model in its place: each part turned, repeated and mirrored. */
export function solids(spec: ModelSpec): Solid[] {
  const materials = new Map<string, Material>();
  for (const [key, s] of Object.entries(spec.materials)) {
    materials.set(key, { key, name: key, color: s.color, rough: s.rough ?? 0.7, metal: s.metal ?? 0, alpha: s.role === 'glass' ? 0.35 : 1, extras: {} });
  }
  const out: Solid[] = [];
  spec.parts.forEach((p, part) => {
    const shape = shapeOf(p, materials.get(p.material)!);
    if (p.rot) turn(shape, p.rot);
    const step = p.repeat?.step ?? [0, 0, 0];
    for (let k = 0; k < (p.repeat?.count ?? 1); k++) {
      const placed = new Mesh();
      placed.add(shape, [p.at[0] + k * step[0], p.at[1] + k * step[1], p.at[2] + k * step[2]]);
      out.push({ part, copy: k, side: [1, 1, 1], mesh: placed });
      const sides: V3[] = p.mirror === 'x' ? [[-1, 1, 1]] : p.mirror === 'y' ? [[1, -1, 1]] : p.mirror === 'xy' ? [[-1, 1, 1], [1, -1, 1], [-1, -1, 1]] : [];
      for (const s of sides) {
        const other = new Mesh();
        other.add(placed, [0, 0, 0], 0, s);                       // Mesh.add keeps mirrored faces outward
        out.push({ part, copy: k, side: s, mesh: other });
      }
    }
  });
  return out;
}

export function buildModel(spec: ModelSpec): Mesh {
  const out = new Mesh();
  for (const s of solids(spec)) out.add(s.mesh);
  return out;
}

const cm = (v: number) => `${Math.round(v * 1000) / 1000} m`;

/** What looks wrong in a valid model, for the one who wrote it (hints, not errors). */
export function modelProblems(spec: ModelSpec): string[] {
  const out: string[] = [];
  const all = solids(spec).map((s) => ({ part: s.part, bb: s.mesh.bounds()!, triangles: s.mesh.triangles() })).filter((s) => s.bb);
  if (!all.length) return ['the model draws nothing'];
  const min = [0, 1, 2].map((k) => Math.min(...all.map((s) => s.bb.min[k])));
  const max = [0, 1, 2].map((k) => Math.max(...all.map((s) => s.bb.max[k])));
  const label = (i: number) => `part ${i + 1} (${spec.parts[i].shape})`;

  ['width', 'depth', 'height'].forEach((name, k) => {
    const allowed = Math.max(0.02, spec.size[k] * MODEL_LIMITS.fit), drawn = max[k] - min[k];
    if (Math.abs(drawn - spec.size[k]) > allowed + 1e-9) out.push(`the parts are ${cm(drawn)} in ${name}, but size says ${cm(spec.size[k])}`);
    else if (k < 2 && Math.abs(min[k] + max[k]) / 2 > allowed) out.push(`the parts are off centre: their middle is at ${name === 'width' ? 'x' : 'y'} = ${cm((min[k] + max[k]) / 2)}, not 0`);
  });

  const below = new Set(all.filter((s) => s.bb.min[2] < -0.001).map((s) => s.part));
  for (const i of below) out.push(`${label(i)} goes below the floor (z < 0)`);

  const near = (a: (typeof all)[number], b: (typeof all)[number]) => [0, 1, 2].every((k) => a.bb.min[k] <= b.bb.max[k] + TOUCH && b.bb.min[k] <= a.bb.max[k] + TOUCH);
  const floating = new Set(all.filter((a) => all.length > 1 && a.bb.min[2] > TOUCH && !all.some((b) => b !== a && near(a, b))).map((s) => s.part));
  for (const i of floating) out.push(`${label(i)} floats: it touches no other part and not the floor`);

  const triangles = all.reduce((n, s) => n + s.triangles, 0);
  if (triangles > TRIANGLES) out.push(`${triangles} triangles is heavy (over ${TRIANGLES}): use fewer repeats or simpler shapes`);
  return out.slice(0, 20);
}

/** The plan footprint of each solid of a model (repeats, mirrors and turns applied): [x0, y0, x1, y1] on the model's
 *  own axes, centred on 0, 0. A hollow piece (a U-shaped sofa) shows its hollow here, where its bounding box does not. */
export function partBoxes(spec: ModelSpec): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  for (const s of solids(spec)) {
    const bb = s.mesh.bounds();
    if (bb) out.push([bb.min[0], bb.min[1], bb.max[0], bb.max[1]]);
  }
  return out;
}
