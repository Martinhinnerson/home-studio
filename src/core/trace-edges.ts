// Where a traced wall really ends, finer than a pixel (#677). The bars of trace-plan.ts are whole working pixels of
// about a centimetre, and an ink pixel there is one that is clearly dark, so a half-covered one counts as wall: faces
// came out up to a pixel too far out, and openings that much too narrow. Here the grey values of the given picture are
// read across each edge in many places; the edge is where they are half way between the paper and the ink beside it.
// Blur, a fine or coarse picture and a grey wall move that point by next to nothing. Pure.

/** The grey (0 black to 255) at a point `u` along and `v` across the wall, metres; NaN outside the picture. */
export type Look = (u: number, v: number) => number;
export interface Shades { /** the drawing's darkest ink */ dark: number; /** metres per pixel of the finest picture there is */ px: number }

const median = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]!;

/** The place near `at` where ink gives way to paper going `out`wards (+1 or -1), as the middle one of the places read
 *  at stations between `from` and `to`; `value(x, z)` is the grey at x across the edge and z along it. `deep` is how much
 *  ink there is inside, `clean` the part of the stations that must show a clear edge. Null where the picture shows none. */
function edgeAt(value: (x: number, z: number) => number, at: number, out: 1 | -1, from: number, to: number, deep: number, s: Shades, clean: number): number | null {
  if (!(to - from >= 2 * s.px)) return null;
  const reach = Math.max(0.035, 3.5 * s.px), back = Math.min(reach, deep), h = s.px / 2, steps = Math.round((reach + back) / h);
  const n = Math.max(8, Math.min(160, Math.round((to - from) / s.px)));
  const lines: { grey: number[]; paper: number }[] = [];
  for (let i = 0; i < n; i++) {
    const z = from + (to - from) * (i + 0.5) / n, grey: number[] = [];
    for (let k = 0; k <= steps; k++) grey.push(value(at + out * (reach - k * h), z));      // from the paper inwards
    if (grey.some(Number.isNaN)) continue;
    const edge = Math.max(2, Math.round(0.3 * reach / h));
    lines.push({ grey, paper: grey.slice(0, edge).reduce((a, b) => a + b, 0) / edge });
  }
  if (lines.length < 6) return null;
  const paper = median(lines.map((l) => l.paper)), half = (paper + s.dark) / 2;
  if (paper - s.dark < 40) return null;
  const inks = lines.flatMap((l) => { const k = l.grey.findIndex((g) => g < half); return k < 0 ? [] : [Math.min(...l.grey.slice(k, k + Math.max(3, Math.ceil(2.5 * s.px / h))))]; });
  if (!inks.length) return null;
  // the wall's own ink where it is paler than the darkest; a line thinner than a pixel is no paler ink, only thinner
  const ink = median(inks), mid = (paper + Math.min(ink, s.dark + 0.4 * (paper - s.dark))) / 2, found: number[] = [];
  for (const l of lines) {
    if (Math.abs(l.paper - paper) > 0.2 * (paper - ink)) continue;                         // something stands there
    const k = l.grey.findIndex((g) => g < mid);
    if (k < 1) continue;
    found.push(at + out * (reach - (k - (mid - l.grey[k]!) / (l.grey[k - 1]! - l.grey[k]!)) * h));
  }
  return found.length >= Math.max(5, clean * n) ? median(found) : null;
}

export interface Edges { c: number; t: number; a: number; b: number }
const near = (s: Shades) => Math.max(0.03, 2.5 * s.px);

/** The two faces of a wall read finely; as they were where the picture does not show both clearly. */
export function fineFaces<W extends Edges>(look: Look, w: W, s: Shades): W {
  const across = (x: number, z: number) => look(z, x), inset = Math.min(0.05, (w.b - w.a) / 6);
  const face = (out: 1 | -1) => edgeAt(across, w.c + out * w.t / 2, out, w.a + inset, w.b - inset, w.t / 2, s, 0.12);
  const top = face(-1), bottom = face(1);
  if (top === null || bottom === null || Math.abs(top - w.c + w.t / 2) >= near(s) || Math.abs(bottom - w.c - w.t / 2) >= near(s)) return w;
  return { ...w, c: (top + bottom) / 2, t: bottom - top };
}

/** Where a wall's free end is, read finely, or null where the picture does not show it. `side`: a door's leaf and swing
 *  are drawn on this side of the wall's middle (+1 or -1) and run into the jambs, so only the other half is read. */
export function fineEnd(look: Look, w: Edges, end: 'a' | 'b', s: Shades, side = 0): number | null {
  const half = 0.42 * w.t, from = side < 0 ? w.c + 0.01 + s.px : w.c - half, to = side > 0 ? w.c - 0.01 - s.px : w.c + half;
  const at = edgeAt(look, w[end], end === 'a' ? -1 : 1, from, to, Math.min(0.5 * (w.b - w.a), 0.2), s, 0.3);
  return at !== null && Math.abs(at - w[end]) < near(s) ? at : null;
}

/** How far a door's jambs lie inside the ink on either side of its gap, metres, or null when the swing does not tell.
 *  A plan often has a line across each jamb, drawn on the opening's edge: half of its width covers the opening, and in a
 *  black wall it cannot be seen. The swing gives it away: its circle is centred on one jamb and ends on the other.
 *  `u0` and `u1` are the gap's inked edges, `side` the side it opens to, `r` the swing's radius as first seen. */
export function jambsInside(look: Look, gap: { c: number; t: number; u0: number; u1: number }, hinge: 0 | 1, side: number, r: number, s: Shades): number | null {
  const { c, t } = gap, h = s.px / 2, wide = 0.05, dir = hinge ? -1 : 1, at = hinge ? gap.u1 : gap.u0, far = hinge ? gap.u0 : gap.u1;
  // the swing may be drawn from the wall's middle or from its face
  for (const v0 of [c, c + side * t / 2]) {
    let cu = at, cv = v0, R = r;
    for (let round = 0; round < 3; round++) {
      const pts: [number, number][] = [];
      for (let k = 0; k < 90; k++) {
        const a = k * Math.PI / 180, cos = dir * Math.cos(a), sin = side * Math.sin(a);
        if (Math.abs(cv + R * sin - c) < t / 2 + wide / 2) continue;                      // in the wall
        const line: number[] = [];
        for (let q = -wide; q <= wide + 1e-9; q += h) line.push(look(cu + (R + q) * cos, cv + (R + q) * sin));
        if (line.some(Number.isNaN)) continue;
        const paper = Math.max(...line), low = Math.min(...line);
        if (paper - low < 0.25 * (paper - s.dark) || paper - s.dark < 40) continue;
        const ink = line.map((g) => Math.max(0, paper - g - 0.15 * (paper - low))), sum = ink.reduce((p, q) => p + q, 0);
        if (ink[0]! + ink[ink.length - 1]! > 0.3 * (paper - low)) continue;                // something else is there too
        const q = ink.reduce((p, v, i) => p + v * (i * h - wide), 0) / sum;
        if (Math.sqrt(ink.reduce((p, v, i) => p + v * (i * h - wide - q) ** 2, 0) / sum) > Math.max(0.012, 2 * s.px)) continue;
        pts.push([cu + (R + q) * cos, cv + (R + q) * sin]);
      }
      if (pts.length < 25) { R = NaN; break; }
      const fit = circle(pts);
      if (!fit) { R = NaN; break; }
      // the whole line must lie on the circle
      const off = pts.map((p) => Math.abs(Math.hypot(p[0] - fit[0], p[1] - fit[1]) - fit[2])).sort((a, b) => a - b);
      if (off[Math.floor(0.8 * off.length)]! > Math.max(0.006, 0.4 * s.px)) { R = NaN; break; }
      [cu, cv, R] = fit;
    }
    if (!Number.isFinite(R)) continue;
    const near = dir * (at - cu), end = dir * (cu + dir * R - far);
    if (Math.abs(near - end) <= 0.01 && near > -0.01 && end > -0.01 && (near + end) / 2 <= 0.03) return (near + end) / 2;
  }
  return null;
}

/** The circle that lies nearest to the points: middle and radius. */
function circle(pts: [number, number][]): [number, number, number] | null {
  const n = pts.length, mx = pts.reduce((s, p) => s + p[0], 0) / n, my = pts.reduce((s, p) => s + p[1], 0) / n;
  let xx = 0, yy = 0, xy = 0, xz = 0, yz = 0, zz = 0;
  for (const p of pts) { const x = p[0] - mx, y = p[1] - my, z = x * x + y * y; xx += x * x; yy += y * y; xy += x * y; xz += x * z; yz += y * z; zz += z; }
  const det = 2 * (xx * yy - xy * xy);
  if (Math.abs(det) < 1e-9) return null;
  const x = (xz * yy - yz * xy) / det, y = (yz * xx - xz * xy) / det;
  return [x + mx, y + my, Math.sqrt(x * x + y * y + zz / n)];
}
