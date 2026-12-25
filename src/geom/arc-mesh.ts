// Bending a wall built straight onto its arc (#476). The builder makes a curved wall unrolled, along local x
// (u, metres along the arc of its centre line) with local y to its left (v); here its meshes are cut at the
// arc's stations, so no triangle spans more than one straight piece, and each vertex is put where (u, v)
// lies on the arc, its normal turned with the wall there.

import type { WallArc } from '../core/spec.ts';
import { arcFrame } from './arc.ts';
import type { Mesh } from './mesh.ts';

type Vtx = [number, number, number, number, number, number];   // x, y, z, nx, ny, nz

function lerp(a: Vtx, b: Vtx, t: number): Vtx {
  return a.map((v, i) => v + (b[i] - v) * t) as Vtx;
}

/** Split a triangle at x = s into pieces on either side (unchanged when it does not cross s). */
function split(tri: Vtx[], s: number): Vtx[][] {
  const d = tri.map((v) => v[0] - s);
  const eps = 1e-7;
  if (d.every((x) => x >= -eps) || d.every((x) => x <= eps)) return [tri];
  // the lone vertex on one side
  const sgn = d.map((x) => (x > eps ? 1 : x < -eps ? -1 : 0));
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    if (sgn[i] === 0 && sgn[j] * sgn[k] < 0) {                // a vertex on the plane, the edge opposite crosses it
      const m = lerp(tri[j], tri[k], d[j] / (d[j] - d[k]));
      return [[tri[i], tri[j], m], [tri[i], m, tri[k]]];
    }
  }
  for (let i = 0; i < 3; i++) {
    const j = (i + 1) % 3, k = (i + 2) % 3;
    if (sgn[i] !== 0 && sgn[j] === -sgn[i] && sgn[k] === -sgn[i]) {
      const a = lerp(tri[i], tri[j], d[i] / (d[i] - d[j]));
      const b = lerp(tri[i], tri[k], d[i] / (d[i] - d[k]));
      return [[tri[i], a, b], [a, tri[j], tri[k]], [a, tri[k], b]];
    }
  }
  return [tri];
}

/** Bend every triangle of the mesh from the unrolled wall onto the arc: cut at the stations, then each vertex
 *  placed by arcFrame (past the ends: on along the end's tangent). In place. */
export function bendMesh(mesh: Mesh, arc: WallArc, stations: number[]): void {
  for (const g of mesh.groups.values()) {
    const pos: number[] = [], nrm: number[] = [];
    for (let i = 0; i < g.pos.length; i += 9) {
      let tris: Vtx[][] = [[0, 1, 2].map((k) => [g.pos[i + 3 * k], g.pos[i + 3 * k + 1], g.pos[i + 3 * k + 2], g.nrm[i + 3 * k], g.nrm[i + 3 * k + 1], g.nrm[i + 3 * k + 2]] as Vtx)];
      const lo = Math.min(g.pos[i], g.pos[i + 3], g.pos[i + 6]), hi = Math.max(g.pos[i], g.pos[i + 3], g.pos[i + 6]);
      for (const s of stations) if (s > lo + 1e-7 && s < hi - 1e-7) tris = tris.flatMap((t) => split(t, s));
      for (const t of tris) {
        // each normal turned with the wall where its vertex is: the curved faces shade smooth
        for (const v of t) {
          const f = arcFrame(arc, v[0], v[1]);
          const fn = arcFrame(arc, Math.max(0, Math.min(arc.length, v[0])));
          const nx = v[3] * fn.t[0] + v[4] * fn.left[0], ny = v[3] * fn.t[1] + v[4] * fn.left[1];
          pos.push(f.p[0], f.p[1], v[2]);
          nrm.push(nx, ny, v[5]);
        }
      }
    }
    g.pos = pos; g.nrm = nrm;
  }
}
