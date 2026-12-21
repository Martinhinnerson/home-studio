// Shapes for the model library's generators, on top of the mesh kernel (src/geom/mesh.ts).
import { Mesh, type V3 } from '../../src/geom/mesh.ts';
import type { Material } from '../../src/geom/materials.ts';

export function material(name: string, color: string, rough = 0.9, metal = 0): Material {
  return { key: name, name, color, rough, metal, alpha: 1, extras: {} };
}

/** A box with rounded edges (radius r, seg steps per half corner), smooth normals on the roundings. */
export function roundBox(m: Mesh, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, mat: Material, seg = 2): void {
  r = Math.min(r, (x1 - x0) / 2 - 1e-6, (y1 - y0) / 2 - 1e-6, (z1 - z0) / 2 - 1e-6);
  if (r <= 1e-6) return m.box(x0, y0, x1, y1, z0, z1, mat);
  const lo: V3 = [x0 + r, y0 + r, z0 + r], hi: V3 = [x1 - r, y1 - r, z1 - r];
  const a: V3 = [x0, y0, z0], b: V3 = [x1, y1, z1];
  // stations along one axis: the low strip (a .. a+r) and the high strip (b-r .. b), equal angles
  const stations = (k: number): number[] => {
    const out: number[] = [];
    for (let i = 0; i <= seg; i++) out.push(lo[k] - r * Math.tan(Math.PI / 4 * (seg - i) / seg));
    for (let i = seg; i >= 0; i--) out.push(hi[k] + r * Math.tan(Math.PI / 4 * (seg - i) / seg));
    return out;
  };
  const st = [stations(0), stations(1), stations(2)];
  const vert = (s: V3): [V3, V3] => {
    const q = s.map((v, k) => Math.min(hi[k], Math.max(lo[k], v))) as V3;
    const d = s.map((v, k) => v - q[k]);
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    const n = d.map(v => v / l) as V3;
    return [[q[0] + n[0] * r, q[1] + n[1] * r, q[2] + n[2] * r], n];
  };
  for (let axis = 0; axis < 3; axis++) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    for (const side of [0, 1]) {
      const at = side ? b[axis] : a[axis];
      const pt = (i: number, j: number): [V3, V3] => {
        const s: V3 = [0, 0, 0];
        s[axis] = at; s[u] = st[u][i]; s[v] = st[v][j];
        return vert(s);
      };
      for (let i = 0; i + 1 < st[u].length; i++) for (let j = 0; j + 1 < st[v].length; j++) {
        const q = [pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)];
        const want: V3 = [0, 0, 0]; want[axis] = side ? 1 : -1;
        const c = cross3(sub3(q[1][0], q[0][0]), sub3(q[2][0], q[0][0]));
        const ok = c[0] * want[0] + c[1] * want[1] + c[2] * want[2] > 0;
        const o = ok ? q : [q[0], q[3], q[2], q[1]];
        m.tri(o[0][0], o[1][0], o[2][0], mat, [o[0][1], o[1][1], o[2][1]]);
        m.tri(o[0][0], o[2][0], o[3][0], mat, [o[0][1], o[2][1], o[3][1]]);
      }
    }
  }
}
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** The same mesh turned half round about the vertical axis through (cx, cy), then centred there. */
export function centred(src: Mesh, cx: number, cy: number, turn = 0): Mesh {
  const moved = new Mesh(), out = new Mesh();
  moved.add(src, [-cx, -cy, 0]);
  out.add(moved, [0, 0, 0], turn);
  return out;
}
