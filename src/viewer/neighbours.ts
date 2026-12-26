// The neighbours' houses round the plot (#691): plain massing from twin.json site.context, context only. Pure (no
// three.js, no DOM), so tests run it directly; ground-map.ts turns it into the viewer's meshes.
//
// - Each outline stands as walls up to its height; a roughly rectangular one gets a plain gable roof along its longer
//   side (its walls stop at the eaves), any other a flat top.
// - Each building is as opaque as neighbourAlpha() says for its distance from the plot: whole near the plot's edge,
//   fading to nothing at `fade` metres (default 150). Faint ones cast no shadow.

export type P2 = readonly [number, number];

/** How far the neighbours fade out (m) when the host gives no distance. */
export const NEIGHBOUR_FADE = 150;
/** Closer to the plot than this share of the fade distance a neighbour is whole. */
const FULL_SHARE = 0.2;
/** Under this opacity a neighbour casts no shadow. */
export const SHADOW_ALPHA = 0.6;

/** A neighbour's opacity at `d` metres from the plot's edge: 1 up to a fifth of `fade`, then easing (smoothstep) down
 *  to 0 at `fade`. A fade of 0 or less (or not a number) is the default. */
export function neighbourAlpha(d: number, fade: number = NEIGHBOUR_FADE): number {
  const R = Number.isFinite(fade) && fade > 0 ? fade : NEIGHBOUR_FADE;
  const near = R * FULL_SHARE;
  if (!(d > near)) return 1;
  if (d >= R) return 0;
  const k = 1 - (d - near) / (R - near);
  return k * k * (3 - 2 * k);
}

/** The fade distance from a host's value: a positive number of metres, clamped to 20..1000, else the default. */
export function fadeDistance(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(1000, Math.max(20, n)) : NEIGHBOUR_FADE;
}

const segDist = (p: P2, a: P2, b: P2): number => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
export function inside(p: P2, ring: readonly P2[]): boolean {
  let n = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) n = !n;
  }
  return n;
}
const crosses = (a: P2, b: P2, c: P2, d: P2): boolean => {
  const o = (p: P2, q: P2, r: P2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
};

/** The shortest distance (m) between two outlines; 0 where they touch or overlap. */
export function ringDistance(a: readonly P2[], b: readonly P2[]): number {
  if (!a.length || !b.length) return Infinity;
  if (inside(a[0], b) || inside(b[0], a)) return 0;
  let d = Infinity;
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i], a1 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b0 = b[j], b1 = b[(j + 1) % b.length];
      if (crosses(a0, a1, b0, b1)) return 0;
      d = Math.min(d, segDist(a0, b0, b1), segDist(b0, a0, a1));
    }
  }
  return d;
}

/** The plot's outline for the fade: twin site.parcel (the property outline) when given, else site.plot, else the
 *  house's footprint. Model metres (x east, y north). */
export function plotRing(site: { parcel?: unknown; plot?: unknown; footprint?: unknown }): P2[] | null {
  const ring = (v: unknown): P2[] | null => {
    if (!Array.isArray(v)) return null;
    const p = v.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1])).map((q) => [Number(q[0]), Number(q[1])] as P2);
    return p.length >= 3 ? p : null;
  };
  const rect = (r: unknown): P2[] | null => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite)
    ? [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]] : null;
  return ring(site.parcel) ?? rect(site.plot) ?? rect(site.footprint);
}

/** The height rules (also src/core/geo.ts for GeoJSON): `h` when it is a positive number (at most 200 m), else 6 m. */
export function neighbourHeight(h: unknown): number {
  const n = Number(h);
  return Number.isFinite(n) && n > 0 ? Math.min(200, Math.max(2, n)) : 6;
}

/** The outline without repeated or (nearly) collinear points, counter-clockwise. */
export function cleanRing(p: readonly P2[]): P2[] {
  let r = p.filter((q, i) => { const n = p[(i + 1) % p.length]; return Math.hypot(n[0] - q[0], n[1] - q[1]) > 0.05; });
  for (let again = true; again && r.length > 3;) {
    again = false;
    for (let i = 0; i < r.length; i++) {
      const a = r[(i + r.length - 1) % r.length], b = r[i], c = r[(i + 1) % r.length];
      const cr = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (Math.abs(cr) < 0.02 * Math.hypot(c[0] - a[0], c[1] - a[1])) { r = r.filter((_, k) => k !== i); again = true; break; }
    }
  }
  return area(r) < 0 ? r.reverse() : r;
}
export function area(r: readonly P2[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; }
  return s / 2;
}

/** The smallest rectangle round a roughly rectangular outline (it fills at least 90 % of it, four to six corners), as
 *  its middle, unit direction of the longer side, half length and half width; null for any other shape. */
export function gableRect(p: readonly P2[]): { c: P2; u: P2; hl: number; hw: number } | null {
  const r = cleanRing(p);
  if (r.length < 4 || r.length > 6) return null;
  const A = Math.abs(area(r));
  let best: { c: P2; u: P2; hl: number; hw: number; a: number } | null = null;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1e-6) continue;
    const u: P2 = [(b[0] - a[0]) / L, (b[1] - a[1]) / L], v: P2 = [-u[1], u[0]];
    const su = r.map((q) => q[0] * u[0] + q[1] * u[1]), sv = r.map((q) => q[0] * v[0] + q[1] * v[1]);
    const u0 = Math.min(...su), u1 = Math.max(...su), v0 = Math.min(...sv), v1 = Math.max(...sv), ar = (u1 - u0) * (v1 - v0);
    if (best && ar >= best.a) continue;
    const mu = (u0 + u1) / 2, mv = (v0 + v1) / 2, c: P2 = [mu * u[0] + mv * v[0], mu * u[1] + mv * v[1]];
    best = (u1 - u0) >= (v1 - v0) ? { c, u, hl: (u1 - u0) / 2, hw: (v1 - v0) / 2, a: ar } : { c, u: v, hl: (v1 - v0) / 2, hw: (u1 - u0) / 2, a: ar };
  }
  if (!best || A / best.a < 0.9 || best.hw < 1.5) return null;
  return { c: best.c, u: best.u, hl: best.hl, hw: best.hw };
}

/** Roof pitch of the gables (degrees) and the least wall height under them (m). */
const PITCH = 30, MIN_EAVE = 2.4;

/** One building as triangles: `walls` and `roof`, each a flat list of model-metre points (x east, y north, z up from
 *  the building's base), three per triangle, wound counter-clockwise seen from outside. */
export function neighbourMassing(p: readonly P2[], height: number): { walls: number[]; roof: number[]; gable: boolean } {
  const H = neighbourHeight(height), walls: number[] = [], roof: number[] = [];
  const tri = (out: number[], ...q: [number, number, number][]) => { for (const v of q) out.push(v[0], v[1], v[2]); };
  const quad = (out: number[], a: [number, number, number], b: [number, number, number], c: [number, number, number], d: [number, number, number]) => { tri(out, a, b, c); tri(out, a, c, d); };
  const g = gableRect(p);
  const rise = g ? Math.min(g.hw * Math.tan(PITCH * Math.PI / 180), H - MIN_EAVE) : 0;
  if (g && rise > 0.5) {
    const { c, u, hl, hw } = g, v: P2 = [-u[1], u[0]];
    const at = (s: number, t: number, z: number): [number, number, number] => [c[0] + u[0] * s + v[0] * t, c[1] + u[1] * s + v[1] * t, z];
    const e = H - rise;
    // the long walls to the eaves, the gable ends to the ridge
    quad(walls, at(-hl, -hw, 0), at(hl, -hw, 0), at(hl, -hw, e), at(-hl, -hw, e));
    quad(walls, at(hl, hw, 0), at(-hl, hw, 0), at(-hl, hw, e), at(hl, hw, e));
    quad(walls, at(hl, -hw, 0), at(hl, hw, 0), at(hl, hw, e), at(hl, -hw, e));
    tri(walls, at(hl, -hw, e), at(hl, hw, e), at(hl, 0, H));
    quad(walls, at(-hl, hw, 0), at(-hl, -hw, 0), at(-hl, -hw, e), at(-hl, hw, e));
    tri(walls, at(-hl, hw, e), at(-hl, -hw, e), at(-hl, 0, H));
    quad(roof, at(-hl, -hw, e), at(hl, -hw, e), at(hl, 0, H), at(-hl, 0, H));
    quad(roof, at(hl, hw, e), at(-hl, hw, e), at(-hl, 0, H), at(hl, 0, H));
    return { walls, roof, gable: true };
  }
  const r = cleanRing(p);
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    quad(walls, [a[0], a[1], 0], [b[0], b[1], 0], [b[0], b[1], H], [a[0], a[1], H]);
  }
  for (const [i, j, k] of earcut(r)) tri(roof, [r[i][0], r[i][1], H], [r[j][0], r[j][1], H], [r[k][0], r[k][1], H]);
  return { walls, roof, gable: false };
}

/** Ear clipping of a simple counter-clockwise outline: index triples. */
function earcut(r: readonly P2[]): [number, number, number][] {
  const idx = r.map((_, i) => i), out: [number, number, number][] = [];
  const cross = (a: P2, b: P2, c: P2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  let guard = r.length * r.length;
  while (idx.length > 3 && guard-- > 0) {
    let cut = false;
    for (let n = 0; n < idx.length; n++) {
      const i = idx[(n + idx.length - 1) % idx.length], j = idx[n], k = idx[(n + 1) % idx.length];
      if (cross(r[i], r[j], r[k]) <= 0) continue;
      const tri = [r[i], r[j], r[k]];
      if (idx.some((m) => m !== i && m !== j && m !== k && inside(r[m], tri))) continue;
      out.push([i, j, k]); idx.splice(n, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  else for (let n = 1; n + 1 < idx.length; n++) out.push([idx[0], idx[n], idx[n + 1]]);   // a self-crossing outline: a fan
  return out;
}
