// Lighter foliage (#823). A photographed tree has millions of triangles, most of them in needles and leaves that are each a
// little mesh of their own. Keeping one in `every` and making it wider keeps the crown's look and its shade (Cook et al.,
// "Stochastic Simplification of Aggregate Detail", 2007). Trunks and twigs, the large pieces, stay as they are.

export interface TriMesh { pos: Float32Array; nrm: Float32Array; uv: Float32Array; idx: Uint32Array }

/** The number of the loose piece each vertex belongs to; vertices at the same place (0.1 mm) are one. */
export function pieces({ pos, idx }: TriMesh): Uint32Array {
  const n = pos.length / 3, size = 2 ** Math.ceil(Math.log2(n * 2 + 2)), table = new Int32Array(size).fill(-1), parent = new Uint32Array(n);
  const q = (i: number) => Math.round(pos[i]! * 1e4);
  for (let i = 0; i < n; i++) {
    const x = q(i * 3), y = q(i * 3 + 1), z = q(i * 3 + 2);
    let k = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
    while (table[k]! >= 0) { const o = table[k]! * 3; if (q(o) === x && q(o + 1) === y && q(o + 2) === z) break; k = (k + 1) & (size - 1); }
    if (table[k]! < 0) table[k] = i;
    parent[i] = table[k]!;
  }
  const find = (i: number) => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  for (let t = 0; t < idx.length; t += 3) {
    const a = find(idx[t]!), b = find(idx[t + 1]!), c = find(idx[t + 2]!), m = Math.min(a, b, c);
    parent[a] = m; parent[b] = m; parent[c] = m;
  }
  for (let i = 0; i < n; i++) parent[i] = find(i);
  return parent;
}

export interface Thin { /** keep one piece in this many */ every: number; /** how much wider each kept piece is */ wider: number; /** pieces with more triangles than this are kept as they are */ upTo: number; /** needles are only made wider, not longer */ needles: boolean }

export function thin(m: TriMesh, { every, wider, upTo, needles }: Thin): TriMesh {
  const of = pieces(m), n = of.length, tris = new Uint32Array(n);
  for (let t = 0; t < m.idx.length; t += 3) tris[of[m.idx[t]!]!]!++;
  const small = (r: number) => tris[r]! <= upTo, keep = (r: number) => !small(r) || (Math.imul(r + 1, 0x9e3779b1) >>> 8) % every === 0;
  const count = new Uint32Array(n), mid = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) { const r = of[i]!; count[r]!++; for (let c = 0; c < 3; c++) mid[r * 3 + c] += m.pos[i * 3 + c]!; }
  for (let r = 0; r < n; r++) if (count[r]) for (let c = 0; c < 3; c++) mid[r * 3 + c] /= count[r]!;
  // a needle's own direction: from its middle to its farthest vertex
  const far = new Float32Array(n), axis = new Float32Array(n * 3);
  if (needles) for (let i = 0; i < n; i++) {
    const r = of[i]!; if (!small(r)) continue;
    const x = m.pos[i * 3]! - mid[r * 3]!, y = m.pos[i * 3 + 1]! - mid[r * 3 + 1]!, z = m.pos[i * 3 + 2]! - mid[r * 3 + 2]!, l = Math.hypot(x, y, z);
    if (l > far[r]!) { far[r] = l; axis[r * 3] = x / l; axis[r * 3 + 1] = y / l; axis[r * 3 + 2] = z / l; }
  }
  const to = new Int32Array(n).fill(-1), pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  const vertex = (i: number) => {
    if (to[i]! >= 0) return to[i]!;
    const r = of[i]!, d = [0, 1, 2].map((c) => m.pos[i * 3 + c]! - mid[r * 3 + c]!);
    if (small(r)) {
      const along = needles ? d[0]! * axis[r * 3]! + d[1]! * axis[r * 3 + 1]! + d[2]! * axis[r * 3 + 2]! : 0;
      for (let c = 0; c < 3; c++) { const a = needles ? along * axis[r * 3 + c]! : 0; d[c] = a + (d[c]! - a) * wider; }
    }
    pos.push(mid[r * 3]! + d[0]!, mid[r * 3 + 1]! + d[1]!, mid[r * 3 + 2]! + d[2]!);
    nrm.push(m.nrm[i * 3]!, m.nrm[i * 3 + 1]!, m.nrm[i * 3 + 2]!); uv.push(m.uv[i * 2]!, m.uv[i * 2 + 1]!);
    return (to[i] = pos.length / 3 - 1);
  };
  for (let t = 0; t < m.idx.length; t += 3) if (keep(of[m.idx[t]!]!)) idx.push(vertex(m.idx[t]!), vertex(m.idx[t + 1]!), vertex(m.idx[t + 2]!));
  return { pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), uv: Float32Array.from(uv), idx: Uint32Array.from(idx) };
}

/** Leaves out the triangles that lie mostly where the picture shows nothing (its red channel, 0 to 255), as flat cards of
 *  needles do. Whole triangles go or stay: a see-through picture would make every photo take about twice as long. */
export function trim(m: TriMesh, shapes: { width: number; height: number; rgba: Uint8Array }, least = 0.5): TriMesh {
  const { width: w, height: h, rgba } = shapes, idx: number[] = [], at = [[1, 1, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4], [2, 2, 0.3], [0.3, 2, 2], [2, 0.3, 2], [8, 1, 1], [1, 8, 1], [1, 1, 8]];
  const wrap = (v: number, n: number) => Math.min(n - 1, Math.floor((v - Math.floor(v)) * n));
  for (let t = 0; t < m.idx.length; t += 3) {
    const [a, b, c] = [m.idx[t]! * 2, m.idx[t + 1]! * 2, m.idx[t + 2]! * 2];
    let there = 0;
    for (const [i, j, k] of at as [number, number, number][]) {
      const s = i + j + k, u = (m.uv[a]! * i + m.uv[b]! * j + m.uv[c]! * k) / s, v = (m.uv[a + 1]! * i + m.uv[b + 1]! * j + m.uv[c + 1]! * k) / s;
      if (rgba[(wrap(v, h) * w + wrap(u, w)) * 4]! > 102) there++;
    }
    if (there >= at.length * least) idx.push(m.idx[t]!, m.idx[t + 1]!, m.idx[t + 2]!);
  }
  return { ...m, idx: Uint32Array.from(idx) };
}
