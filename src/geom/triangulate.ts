// Ear clipping for one planar polygon (no holes), in the plane with normal n. Returns index triples
// wound like the polygon itself. Enough for the profiles, outlines and roof faces houses are made of.

type V3 = [number, number, number];

export function triangulate(pts: V3[], n: V3): [number, number, number][] {
  // project onto the plane of the two axes the normal is smallest along, keeping the winding
  const ax = Math.abs(n[0]), ay = Math.abs(n[1]), az = Math.abs(n[2]);
  let u: number, v: number, sign: number;
  if (az >= ax && az >= ay) { u = 0; v = 1; sign = Math.sign(n[2]); }
  else if (ax >= ay) { u = 1; v = 2; sign = Math.sign(n[0]); }
  else { u = 2; v = 0; sign = Math.sign(n[1]); }
  const p = pts.map((q) => [q[u], q[v] * (sign || 1)] as [number, number]);
  const idx = p.map((_, i) => i);
  const out: [number, number, number][] = [];
  const area = (a: [number, number], b: [number, number], c: [number, number]) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (q: [number, number], a: [number, number], b: [number, number], c: [number, number]) =>
    area(a, b, q) >= -1e-12 && area(b, c, q) >= -1e-12 && area(c, a, q) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < 10000) {
    let cut = false;
    for (let k = 0; k < idx.length; k++) {
      const i0 = idx[(k + idx.length - 1) % idx.length], i1 = idx[k], i2 = idx[(k + 1) % idx.length];
      const a = p[i0], b = p[i1], c = p[i2];
      if (area(a, b, c) <= 1e-14) continue;                        // reflex or flat
      let ear = true;
      for (const j of idx) {
        if (j === i0 || j === i1 || j === i2) continue;
        if (inside(p[j], a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push([i0, i1, i2]);
      idx.splice(k, 1);
      cut = true;
      break;
    }
    if (!cut) {                                                    // collinear leftovers: drop a flat vertex
      let k = idx.findIndex((_, kk) => Math.abs(area(p[idx[(kk + idx.length - 1) % idx.length]], p[idx[kk]], p[idx[(kk + 1) % idx.length]])) <= 1e-14);
      if (k < 0) k = 0;
      idx.splice(k, 1);
    }
  }
  if (idx.length === 3 && area(p[idx[0]], p[idx[1]], p[idx[2]]) > 1e-14) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
