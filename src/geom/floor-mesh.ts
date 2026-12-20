// Mesh helpers for the floor builder (src/geom/floor.ts): what Blender's bmesh let floor.py do to
// faces after they were made (delete the underside of an upper part, recolour a wall's own faces
// for its finish), and a box with rounded edges (bmesh.ops.bevel on a door leaf).

import { Mesh, faceNormal, type V3 } from './mesh.ts';
import type { Material } from './materials.ts';

/** How many triangles each material group of a mesh had: what was there before a step. */
export type Snapshot = Map<Material, number>;

export function snapshot(m: Mesh): Snapshot {
  const s: Snapshot = new Map();
  for (const [mat, g] of m.groups) s.set(mat, g.pos.length);
  return s;
}

/** One triangle made since a snapshot. */
export interface Tri {
  p: [V3, V3, V3];
  n: V3;               // its face normal
  material: Material;
}

/** Goes over the triangles made since `before` (every triangle without it): `f` returns undefined to
 *  keep one as it is, null to delete it, or a material to recolour it. */
export function editNew(m: Mesh, before: Snapshot | null, f: (t: Tri) => Material | null | undefined): void {
  const moved: { mat: Material; pos: number[]; nrm: number[] }[] = [];
  for (const [mat, g] of m.groups) {
    const start = before?.get(mat) ?? 0;
    if (g.pos.length <= start) continue;
    const keepPos = g.pos.slice(0, start), keepNrm = g.nrm.slice(0, start);
    for (let i = start; i < g.pos.length; i += 9) {
      const p: [V3, V3, V3] = [
        [g.pos[i], g.pos[i + 1], g.pos[i + 2]],
        [g.pos[i + 3], g.pos[i + 4], g.pos[i + 5]],
        [g.pos[i + 6], g.pos[i + 7], g.pos[i + 8]],
      ];
      const r = f({ p, n: faceNormal(p), material: mat });
      const pos = g.pos.slice(i, i + 9), nrm = g.nrm.slice(i, i + 9);
      if (r === null) continue;
      if (r === undefined || r === mat) { keepPos.push(...pos); keepNrm.push(...nrm); continue; }
      moved.push({ mat: r, pos, nrm });
    }
    g.pos = keepPos;
    g.nrm = keepNrm;
  }
  for (const t of moved) {
    let g = m.groups.get(t.mat);
    if (!g) m.groups.set(t.mat, (g = { material: t.mat, pos: [], nrm: [] }));
    g.pos.push(...t.pos);
    g.nrm.push(...t.nrm);
  }
  for (const [mat, g] of [...m.groups]) if (!g.pos.length) m.groups.delete(mat);
}

/** A box with its edges rounded off by r (bmesh bevel of every edge), with smooth normals on the
 *  rounding. Each face is a grid: flat in the middle, two segments of the rounding at each side
 *  (the neighbouring face has the other half of the quarter circle). */
export function roundedBox(mesh: Mesh, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number,
                           m: Material, bevel: number): void {
  [x0, x1] = x0 < x1 ? [x0, x1] : [x1, x0];
  [y0, y1] = y0 < y1 ? [y0, y1] : [y1, y0];
  [z0, z1] = z0 < z1 ? [z0, z1] : [z1, z0];
  const lo: V3 = [x0, y0, z0], hi: V3 = [x1, y1, z1];
  const size = [x1 - x0, y1 - y0, z1 - z0];
  if (Math.min(...size) < 1e-6) return;
  const r = Math.min(bevel, Math.min(...size) * 0.45);
  if (r <= 1e-6) { mesh.box(x0, y0, x1, y1, z0, z1, m); return; }
  const t = Math.tan(Math.PI / 8);
  const nodes = (k: number): number[] => [lo[k], lo[k] + r - r * t, lo[k] + r, hi[k] - r, hi[k] - r + r * t, hi[k]];
  const inLo: V3 = [lo[0] + r, lo[1] + r, lo[2] + r], inHi: V3 = [hi[0] - r, hi[1] - r, hi[2] - r];
  const map = (p: V3): [V3, V3] => {
    const c: V3 = [0, 1, 2].map((k) => Math.min(inHi[k], Math.max(inLo[k], p[k]))) as V3;
    const d: V3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const l = Math.hypot(...d);
    const n: V3 = [d[0] / l, d[1] / l, d[2] / l];
    return [[c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r], n];
  };
  for (let ax = 0; ax < 3; ax++) {
    const u = (ax + 1) % 3, v = (ax + 2) % 3;
    const us = nodes(u), vs = nodes(v);
    for (const side of [0, 1]) {
      const out: V3 = [0, 0, 0];
      out[ax] = side ? 1 : -1;
      for (let i = 0; i + 1 < us.length; i++) {
        if (us[i + 1] - us[i] < 1e-9) continue;
        for (let j = 0; j + 1 < vs.length; j++) {
          if (vs[j + 1] - vs[j] < 1e-9) continue;
          const at = (a: number, b: number): V3 => { const p: V3 = [0, 0, 0]; p[ax] = side ? hi[ax] : lo[ax]; p[u] = a; p[v] = b; return p; };
          let q = [at(us[i], vs[j]), at(us[i + 1], vs[j]), at(us[i + 1], vs[j + 1]), at(us[i], vs[j + 1])].map(map);
          // (u, v, ax) is right-handed, so this order faces +ax: turn it round on the low side
          if (!side) q = [q[0], q[3], q[2], q[1]];
          const fn = faceNormal(q.map((e) => e[0]));
          if (fn[0] * out[0] + fn[1] * out[1] + fn[2] * out[2] < 0) q.reverse();
          mesh.tri(q[0][0], q[1][0], q[2][0], m, [q[0][1], q[1][1], q[2][1]]);
          mesh.tri(q[0][0], q[2][0], q[3][0], m, [q[0][1], q[2][1], q[3][1]]);
        }
      }
    }
  }
}
