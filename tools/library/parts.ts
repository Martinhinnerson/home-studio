// Shared parts of the library's furniture (#937): cushions, plates, legs, turned shapes, cabinets with doors and drawers.
// A piece is drawn as it stands at rot 0: centred on (0, 0), base at z 0, back at -y, front to +y (`facing: 'n'`).
// Everything is light: a chamfered box is 44 triangles and its smooth normals make the edges look round.
import { Materials, type Material } from '../../src/geom/materials.ts';
import { Mesh, type V2, type V3 } from '../../src/geom/mesh.ts';
import { bend, tube } from '../../src/geom/sweep.ts';
import type { ModelMeta } from './types.ts';

export { bend, tube, Mesh };
export type { V2, V3, Material };

type Role = 'frame' | 'frame_dark' | 'fabric' | 'fabric_dark' | 'soft' | 'metal' | 'soft_metal' | 'dark' | 'glass' | 'plant' | 'lamp' | 'gauge' | 'bed';
/** Parts the viewer finds by their material's name: a lamp's glow, a charge bar or status light, a printer's bed. */
const NAMED: Partial<Record<Role, string>> = { lamp: 'Glow', gauge: 'Gauge', bed: 'Bed' };
export type Paint = Record<Role, Material>;
/** What a piece says of itself. `paint`: a material id or #rrggbb for each role it uses; the first is what `material`
 *  paints. The rest is as in ModelMeta. */
export interface PieceSays {
  id: string; name: string; sv: string; category: string; words: string;
  type?: string; z?: number; plan?: string; paint: Partial<Record<Role, string>>;
  /** the same across its x = y diagonal although its seams are not: a corner sofa */
  mirror?: 'diagonal';
  /** a lamp keeps its own colours, so that its shade can glow */
  lamp?: boolean;
  /** keeps its own colours and material names, for the parts the viewer finds by name (`gauge`, `bed`) */
  keep?: boolean;
  /** where its light is, when that is not the middle of its box at three quarters of its height (ModelMeta.light) */
  light?: [number, number, number][];
}

const colours = new Materials({});
const shadeOf = (c: string) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(c.slice(i, i + 2), 16) * 0.86).toString(16).padStart(2, '0')).join('');

/** What a model.ts exports: `export const { meta, defaults, build } = piece({...}, (m, p) => { ... })`. */
export function piece<D extends Record<string, unknown> = Record<string, never>>(says: PieceSays, draw: (m: Mesh, p: Paint, over: D) => void, defaults: D = {} as D) {
  const roles = Object.keys(says.paint) as Role[], main = roles[0]!;
  const p = {} as Paint, materials: ModelMeta['materials'] = {};
  for (const r of roles) {
    const from = says.paint[r]!, look = colours.get(from), name = NAMED[r] ?? r;
    p[r] = { key: r, name, color: look.color, rough: look.rough, metal: look.metal, alpha: 1, extras: {} };
    materials[name] = { color: look.color, rough: look.rough, ...(look.metal ? { metal: look.metal } : {}), role: r };
  }
  // the darker second tone of the wood or the cloth follows the first
  for (const r of ['frame', 'fabric'] as const) if (p[r]) {
    const dark = `${r}_dark` as Role;
    p[dark] = { ...p[r], key: dark, name: dark, color: shadeOf(p[r].color) };
  }
  const meta: ModelMeta = {
    id: says.id, name: says.name, category: says.category, facing: 'n', copy_of: '', measured: false,
    source: 'drawn for home-studio from usual sizes; no particular product', author: 'home-studio', materials,
    default_materials: Object.fromEntries(roles.map((r) => [r, says.paint[r]!])),
    sv: says.sv, words: says.words, type: says.type, z: says.z, plan: says.plan, mirror: says.mirror, main, ...(says.lamp || says.keep ? { keep_materials: true } : {}), ...(says.light ? { light: says.light } : {}),
  };
  const build = (over: Partial<D> = {}): Mesh => {
    const m = new Mesh();
    draw(m, p, { ...defaults, ...over });
    for (const g of m.groups.values()) if (g.material.name.endsWith('_dark')) materials[g.material.name] ??= { color: g.material.color, rough: g.material.rough, role: g.material.name };
    const low = m.bounds()!.min[2];           // its base at 0 exactly: a wheel of few sides ends a little above
    if (low) for (const g of m.groups.values()) for (let i = 2; i < g.pos.length; i += 3) g.pos[i]! -= low;
    return m;
  };
  build();                                   // finds which of the darker tones are used, before anybody reads `meta`
  return { meta, defaults: defaults as Record<string, unknown>, build };
}

const unit = (v: V3): V3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };

/** A box with its edges cut and shaded round: 44 triangles. */
export function soft(m: Mesh, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, r: number, mat: Material): void {
  const lo = [x0, y0, z0], hi = [x1, y1, z1];
  r = Math.min(r, ...lo.map((v, k) => (hi[k]! - v) * 0.49));
  if (r < 5e-4) return m.box(x0, y0, x1, y1, z0, z1, mat);
  /** The corner (sx, sy, sz) of the face on axis k. */
  const at = (s: number[], k: number): V3 => [0, 1, 2].map((q) => (s[q]! > 0 ? hi[q]! - (q === k ? 0 : r) : lo[q]! + (q === k ? 0 : r))) as V3;
  const nor = (s: number[], k: number): V3 => [0, 1, 2].map((q) => (q === k ? s[q]! : 0)) as V3;
  const put = (pts: V3[], ns: V3[]) => {
    const e = (a: V3, b: V3): V3 => [b[0] - a[0], b[1] - a[1], b[2] - a[2]], u = e(pts[0]!, pts[1]!), v = e(pts[0]!, pts[2]!), n = ns[0]!.map((_, q) => ns.reduce((t, x) => t + x[q]!, 0));
    const c = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], ok = c[0]! * n[0]! + c[1]! * n[1]! + c[2]! * n[2]! > 0;
    const P = ok ? pts : [...pts].reverse(), N = ok ? ns : [...ns].reverse();
    for (let i = 1; i + 1 < P.length; i++) m.tri(P[0]!, P[i]!, P[i + 1]!, mat, [N[0]!, N[i]!, N[i + 1]!]);
  };
  for (let k = 0; k < 3; k++) {
    const a = (k + 1) % 3, b = (k + 2) % 3;
    for (const s of [-1, 1]) {
      const S = ([p, q]: number[]) => { const v = [0, 0, 0]; v[k] = s; v[a] = p!; v[b] = q!; return v; };
      const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(S);
      put(cs.map((c) => at(c, k)), cs.map((c) => nor(c, k)));
    }
    for (const p of [-1, 1]) for (const q of [-1, 1]) {        // the edges along axis k
      const S = (e: number) => { const v = [0, 0, 0]; v[k] = e; v[a] = p; v[b] = q; return v; };
      put([at(S(-1), a), at(S(1), a), at(S(1), b), at(S(-1), b)], [nor(S(-1), a), nor(S(1), a), nor(S(1), b), nor(S(-1), b)]);
    }
  }
  for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) { const s = [x, y, z]; put([0, 1, 2].map((k) => at(s, k)), [0, 1, 2].map((k) => nor(s, k))); }
}
/** The same by its middle and size: (cx, cy) the middle, z0 its underside. */
export const block = (m: Mesh, cx: number, cy: number, z0: number, w: number, d: number, h: number, r: number, mat: Material): void =>
  soft(m, cx - w / 2, cy - d / 2, z0, cx + w / 2, cy + d / 2, z0 + h, r, mat);

/** A skin over rings of points (each the same count), smooth, its ends closed. Rings run counter-clockwise seen from the end. */
export function loft(m: Mesh, rings: V3[][], mat: Material, caps: [boolean, boolean] = [true, true], hard = false): void {
  // closed at both ends, it has an inside: rings given the other way round are taken from the other end
  if (caps[0] && caps[1]) {
    const o = rings[0]![0]!, six = (a: V3, b: V3, c: V3) => { const [ax, ay, az] = a.map((v, k) => v - o[k]!), [bx, by, bz] = b.map((v, k) => v - o[k]!), [cx, cy, cz] = c.map((v, k) => v - o[k]!); return ax! * (by! * cz! - bz! * cy!) - ay! * (bx! * cz! - bz! * cx!) + az! * (bx! * cy! - by! * cx!); };
    let v = 0;
    const fan = (ring: V3[], sign: number) => { for (let i = 1; i + 1 < ring.length; i++) v += sign * six(ring[0]!, ring[i]!, ring[i + 1]!); };
    for (let i = 0; i + 1 < rings.length; i++) rings[i]!.forEach((p, j) => { const q = (j + 1) % rings[i]!.length; v += six(p, rings[i]![q]!, rings[i + 1]![q]!) + six(p, rings[i + 1]![q]!, rings[i + 1]![j]!); });
    fan(rings[0]!, -1); fan(rings[rings.length - 1]!, 1);
    if (v < 0) rings = [...rings].reverse();
  }
  const n = rings[0]!.length, at = (i: number, j: number) => rings[Math.max(0, Math.min(rings.length - 1, i))]![(j + n) % n]!;
  const normal = (i: number, j: number): V3 => {
    const a = at(i, j - 1), b = at(i, j + 1), c = at(i - 1, j), d = at(i + 1, j), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - c[0], d[1] - c[1], d[2] - c[2]];
    return unit([u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!]);
  };
  for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < n; j++) {
    const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j + 1), d = at(i + 1, j);
    const N = hard ? null : [normal(i, j), normal(i, j + 1), normal(i + 1, j + 1), normal(i + 1, j)];
    const far = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-6;
    if (far(a, b)) m.tri(a, b, c, mat, N ? [N[0]!, N[1]!, N[2]!] : undefined);
    if (far(c, d)) m.tri(a, c, d, mat, N ? [N[0]!, N[2]!, N[3]!] : undefined);
  }
  if (caps[0]) m.face([...rings[0]!].reverse(), mat);
  if (caps[1]) m.face(rings[rings.length - 1]!, mat);
}

/** A shape turned on a lathe: [radius, height] from the foot to the top; `sx`, `sy` make it oval. */
export function turned(m: Mesh, cx: number, cy: number, prof: V2[], mat: Material, seg = 16, sx = 1, sy = 1, caps: [boolean, boolean] = [true, true]): void {
  loft(m, prof.map(([r, z]) => Array.from({ length: seg }, (_, j) => { const a = (j / seg) * Math.PI * 2; return [cx + Math.cos(a) * r * sx, cy + Math.sin(a) * r * sy, z] as V3; })), mat, [caps[0] && prof[0]![0] > 1e-4, caps[1] && prof[prof.length - 1]![0] > 1e-4]);
}

/** The outline of a rectangle with round corners, counter-clockwise. */
export function rounded(x0: number, y0: number, x1: number, y1: number, r: number, seg = 4): V2[] {
  r = Math.min(r, (x1 - x0) / 2 - 1e-4, (y1 - y0) / 2 - 1e-4);
  const out: V2[] = [];
  for (const [cx, cy, a0] of [[x1 - r, y0 + r, -90], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, 90], [x0 + r, y0 + r, 180]] as const)
    for (let i = 0; i <= seg; i++) { const a = ((a0 + (90 * i) / seg) * Math.PI) / 180; out.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
  return out;
}
/** A flat outline as a plate from z0 to z1 with its rims eased by `e`. The outline is star-shaped about its middle. */
export function plate(m: Mesh, outline: V2[], z0: number, z1: number, mat: Material, e = 0.004): void {
  const cx = outline.reduce((s, p) => s + p[0], 0) / outline.length, cy = outline.reduce((s, p) => s + p[1], 0) / outline.length;
  const inset = (k: number, z: number): V3[] => outline.map(([x, y]) => { const l = Math.hypot(x - cx, y - cy) || 1; return [x - ((x - cx) / l) * k, y - ((y - cy) / l) * k, z]; });
  const rings = [inset(e, z0), inset(0, z0 + e), inset(0, z1 - e), inset(e, z1)];
  loft(m, rings, mat);
}
/** A tabletop w × d with its middle at (cx, cy), corners rounded by r. */
export const top = (m: Mesh, cx: number, cy: number, w: number, d: number, z0: number, z1: number, r: number, mat: Material, seg = 3): void =>
  plate(m, rounded(cx - w / 2, cy - d / 2, cx + w / 2, cy + d / 2, r, seg), z0, z1, mat);
/** A round top. */
export const disc = (m: Mesh, cx: number, cy: number, r: number, z0: number, z1: number, mat: Material, seg = 24, e = 0.004): void =>
  turned(m, cx, cy, [[r - e, z0], [r, z0 + e], [r, z1 - e], [r - e, z1]], mat, seg);

/** A straight round bar from a to b, thinner towards b when r1 is given. */
export const rod = (m: Mesh, a: V3, b: V3, r: number, mat: Material, r1 = r, seg = 8): void => tube(m, [a, b], [r, r1], mat, seg);

/** Four legs from the corners of a rectangle at z1 down to the floor, spread by `out` at the foot. */
export function legs(m: Mesh, x: number, y: number, z1: number, r: number, mat: Material, out = 0, foot = r * 0.65, cy = 0): void {
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) rod(m, [sx * x, cy + sy * y, z1], [sx * (x + out), cy + sy * (y + out), 0.001], r, mat, foot);
  // the foot's round end is cut level with the floor
  for (const g of m.groups.values()) for (let i = 2; i < g.pos.length; i += 3) if (g.pos[i]! < 0) g.pos[i] = 0;
}
/** Four square posts. */
export function posts(m: Mesh, x: number, y: number, z0: number, z1: number, t: number, mat: Material, cy = 0): void {
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) soft(m, sx * x - t / 2, cy + sy * y - t / 2, z0, sx * x + t / 2, cy + sy * y + t / 2, z1, 0.004, mat);
}

/** What `draw` draws, turned `deg` about the x axis (positive: the top goes back, to -y) through (y, z). */
export function leaning(m: Mesh, deg: number, y: number, z: number, draw: (t: Mesh) => void): void {
  const t = new Mesh(), a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  draw(t);
  moved(m, t, (p) => [p[0], y + (p[1] - y) * c - (p[2] - z) * s, z + (p[1] - y) * s + (p[2] - z) * c], (n) => [n[0], n[1] * c - n[2] * s, n[1] * s + n[2] * c]);
}
/** The same about the y axis (positive: the top goes to +x) through (x, z). */
export function tilted(m: Mesh, deg: number, x: number, z: number, draw: (t: Mesh) => void): void {
  const t = new Mesh(), a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  draw(t);
  moved(m, t, (p) => [x + (p[0] - x) * c + (p[2] - z) * s, p[1], z - (p[0] - x) * s + (p[2] - z) * c], (n) => [n[0] * c + n[2] * s, n[1], -n[0] * s + n[2] * c]);
}
/** What `draw` draws, turned about the vertical and moved to (x, y, z). */
export function put(m: Mesh, x: number, y: number, z: number, rot: number, draw: (t: Mesh) => void): void {
  const t = new Mesh();
  draw(t);
  m.add(t, [x, y, z], rot);
}
function moved(m: Mesh, t: Mesh, f: (p: V3) => V3, g: (n: V3) => V3): void {
  for (const grp of t.groups.values()) for (let i = 0; i < grp.pos.length; i += 9) {
    const P = [0, 3, 6].map((k) => f(grp.pos.slice(i + k, i + k + 3) as V3)), N = [0, 3, 6].map((k) => g(grp.nrm.slice(i + k, i + k + 3) as V3));
    m.tri(P[0]!, P[1]!, P[2]!, grp.material, N as [V3, V3, V3]);
  }
}

/** A plump cushion lying flat, its middle at (cx, cy, cz). */
export function pillow(m: Mesh, cx: number, cy: number, cz: number, w: number, d: number, h: number, mat: Material, n = 6): void {
  const P = (i: number, j: number, s: number): V3 => {
    const u = (i / n) * 2 - 1, v = (j / n) * 2 - 1, k = Math.pow(Math.max(0, (1 - u ** 4) * (1 - v ** 4)), 0.5), pull = 1 - 0.07 * (u * u * v * v) - 0.05 * (1 - (1 - u * u) * (1 - v * v)) * 0;
    return [cx + (u * w * pull) / 2, cy + (v * d * pull) / 2, cz + (s * h * k) / 2];
  };
  const N = (i: number, j: number, s: number): V3 => {
    if (i === 0 || j === 0 || i === n || j === n) return unit([i === 0 ? -1 : i === n ? 1 : 0, j === 0 ? -1 : j === n ? 1 : 0, s * 0.35]);
    const a = P(i - 1, j, s), b = P(i + 1, j, s), c = P(i, j - 1, s), e = P(i, j + 1, s), u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [e[0] - c[0], e[1] - c[1], e[2] - c[2]];
    return unit([(u[1]! * v[2]! - u[2]! * v[1]!) * s, (u[2]! * v[0]! - u[0]! * v[2]!) * s, (u[0]! * v[1]! - u[1]! * v[0]!) * s]);
  };
  for (const s of [1, -1]) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const q = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]] as const, o = s > 0 ? q : [q[0], q[3], q[2], q[1]] as const;
    const p = o.map(([a, b]) => P(a, b, s)), k = o.map(([a, b]) => N(a, b, s));
    m.tri(p[0]!, p[1]!, p[2]!, mat, [k[0]!, k[1]!, k[2]!]); m.tri(p[0]!, p[2]!, p[3]!, mat, [k[0]!, k[2]!, k[3]!]);
  }
}

// ---- cabinets ----------------------------------------------------------------------------------------------------

export type Grip = 'bar' | 'knob' | 'slot' | 'none';
/** A pull on a front whose face is at y, its middle at (x, z). */
export function grip(m: Mesh, kind: Grip, x: number, y: number, z: number, mat: Material, long = 0.12, upright = false): void {
  if (kind === 'none' || kind === 'slot') return;
  if (kind === 'knob') { m.hcyl(x, y + 0.012, z, 0.013, 0.024, mat, 'y', 8); return; }
  const h = long / 2;
  if (upright) m.cyl(x, y + 0.024, 0.005, z - h, z + h, mat, 6); else m.hcyl(x, y + 0.024, z, 0.005, long, mat, 'x', 6);
  for (const s of [-h * 0.8, h * 0.8]) m.box(x + (upright ? 0 : s) - 0.004, y, x + (upright ? 0 : s) + 0.004, y + 0.024, z + (upright ? s : 0) - 0.004, z + (upright ? s : 0) + 0.004, mat);
}

/** What fills a part of a cabinet: nothing, a door hung on the left or right as seen from the front, a pair of doors,
 *  the same in glass, or a drawer. */
export type Cell = 'open' | 'door-left' | 'door-right' | 'doors' | 'glass-left' | 'glass-right' | 'glass-doors' | 'drawer';
export interface Column { w?: number; cells: { is: Cell; h?: number; shelves?: number }[] }
export interface CabinetOf {
  /** its outer size without what it stands on, and where: the middle, and the underside */
  w: number; d: number; h: number; x?: number; y?: number; z?: number;
  /** from the left as seen from the front (+x) */
  columns: Column[];
  t?: number; body: Material; fronts?: Material; pulls?: Material; glass?: Material; grip?: Grip; grip_long?: number;
  /** the fronts lie in the frame, flush with it, instead of on it */
  inset?: boolean; back?: boolean; framed?: boolean;
  /** how high up a door's handle is, as a share of the door (0.5: in its middle) */
  pull_at?: number;
}
const share = (list: (number | undefined)[], all: number): number[] => { const sum = list.reduce((a: number, v) => a + (v ?? 1), 0); return list.map((v) => ((v ?? 1) / sum) * all); };

/** A cabinet: sides, top, bottom and back, uprights between its columns, shelves between its cells, and its fronts. */
export function cabinet(m: Mesh, c: CabinetOf): void {
  const { w, d, h, x = 0, y = 0, z = 0, t = 0.018, body, fronts = body, pulls = body, glass = body, inset = false } = c;
  const x0 = x - w / 2, x1 = x + w / 2, y0 = y - d / 2, yf = y + d / 2, ft = 0.018, closed = c.columns.some((k) => k.cells.some((q) => q.is !== 'open'));
  const y1 = inset || !closed ? yf : yf - ft, kind = c.grip ?? 'bar', gap = 0.002;
  m.box(x0, y0, x0 + t, y1, z, z + h, body); m.box(x1 - t, y0, x1, y1, z, z + h, body);
  m.box(x0 + t, y0, x1 - t, y1, z, z + t, body); m.box(x0 + t, y0, x1 - t, y1, z + h - t, z + h, body);
  if (c.back !== false) m.box(x0 + t, y0, x1 - t, y0 + 0.008, z + t, z + h - t, body);
  const ws = share(c.columns.map((k) => k.w), w - t);
  let right = x1;                                            // the outer edge of the upright on the column's left as seen from the front
  c.columns.forEach((col, i) => {
    const a = right - ws[i]!, lo = a, hi = right - t;        // between two uprights: lo is the next upright's outer edge
    const last = i === c.columns.length - 1, inLo = last ? x0 + t : lo;
    if (!last) m.box(lo - t, y0 + 0.008, lo, y1, z + t, z + h - t, body);
    const hs = share(col.cells.map((q) => q.h), h - t);
    let zb = z;
    col.cells.forEach((q, j) => {
      const zt = zb + hs[j]!, end = j === col.cells.length - 1;
      if (!end) m.box(inLo, y0 + 0.008, hi, y1 - (inset || q.is === 'open' ? 0 : 0.001), zt, zt + t, body);
      for (let s = 1; s <= (q.shelves ?? 0); s++) { const zs = zb + ((zt - zb) * s) / ((q.shelves ?? 0) + 1); m.box(inLo, y0 + 0.008, hi, y1 - 0.02, zs, zs + t, body); }
      if (q.is !== 'open') {
        // a front on the frame meets its neighbours in the middle of the wood between them; one in the frame fills the hole
        const fl = inset ? inLo + gap : (last ? x0 : lo - t / 2) + gap / 2, fr = inset ? hi - gap : (i ? hi + t / 2 : x1) - gap / 2;
        const fb = inset ? zb + t + gap : (j ? zb + t / 2 : z) + gap / 2, fh = inset ? zt - gap : (end ? z + h : zt + t / 2) - gap / 2;
        const one = (l: number, r: number, hang: 'left' | 'right' | null) => {
          const see = q.is.startsWith('glass'), rail = Math.min(0.055, (r - l) * 0.3, (fh - fb) * 0.3), fy = yf - ft;
          if (see || (c.framed && fh - fb > 0.14)) {
            m.box(l, fy, l + rail, yf, fb, fh, fronts); m.box(r - rail, fy, r, yf, fb, fh, fronts);
            m.box(l + rail, fy, r - rail, yf, fb, fb + rail, fronts); m.box(l + rail, fy, r - rail, yf, fh - rail, fh, fronts);
            m.box(l + rail, fy + 0.005, r - rail, fy + (see ? 0.009 : 0.011), fb + rail, fh - rail, see ? glass : fronts);
          } else m.box(l, fy, r, yf, fb, fh, fronts);
          if (!hang) { const wide = r - l > 0.7 && kind !== 'none' ? [-0.25, 0.25] : [0]; for (const k of wide) grip(m, kind, (l + r) / 2 + k * (r - l), yf, kind === 'knob' ? (fb + fh) / 2 : fh - Math.min(0.05, (fh - fb) / 2), pulls, Math.min(c.grip_long ?? 0.12, (r - l) * 0.6)); }
          else grip(m, kind, hang === 'left' ? l + Math.max(0.03, rail / 2) : r - Math.max(0.03, rail / 2), yf, fb + (fh - fb) * (c.pull_at ?? 0.5), pulls, Math.min(c.grip_long ?? 0.12, (fh - fb) * 0.6), true);
        };
        if (q.is === 'drawer') one(fl, fr, null);
        else if (q.is === 'doors' || q.is === 'glass-doors') { const mid = (fl + fr) / 2; one(mid + gap / 2, fr, 'left'); one(fl, mid - gap / 2, 'right'); }
        else one(fl, fr, q.is.endsWith('left') ? 'left' : 'right');
      }
      zb = zt;
    });
    right = lo;
  });
}

/** A leaf: a bent blade from (x, y, z) that goes `out` metres towards the angle `a` (degrees) and `up`, `w` wide. */
export function leaf(m: Mesh, x: number, y: number, z: number, a: number, out: number, up: number, w: number, mat: Material, droop = 0.3, n = 4): void {
  const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180);
  const at = (t: number): V3 => [x + c * out * t, y + s * out * t, z + up * (t * (1 + droop) - droop * t * t * 2 + droop * t * (t - 1) * 0)];
  const half = (t: number) => (w / 2) * Math.sin(Math.PI * Math.min(1, 0.06 + t * 0.94)) ** 0.7;
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n, p = at(t0), q = at(t1), a0 = i ? half(t0) : w * 0.06, a1 = i + 1 < n ? half(t1) : 0;
    const L = (v: V3, k: number, r = 0): V3 => [v[0] - s * k, v[1] + c * k, v[2] - r];
    // folded a little along its middle, so that it catches the light
    m.face([p, q, L(q, a1, a1 * 0.25), L(p, a0, a0 * 0.25)].filter((v, j) => a1 > 0 || j !== 2), mat);
    m.face([p, L(p, -a0, a0 * 0.25), L(q, -a1, a1 * 0.25), q].filter((v, j) => a1 > 0 || j !== 2), mat);
  }
}
/** A round pot with earth in it; returns nothing, its earth is at 0.9 of its height. */
export function pot(m: Mesh, x: number, y: number, r: number, h: number, mat: Material, earth: Material, z = 0): void {
  turned(m, x, y, [[r * 0.72, z], [r * 0.98, z + h * 0.94], [r, z + h], [r * 0.9, z + h], [r * 0.88, z + h * 0.88]], mat, 14, 1, 1, [true, false]);
  turned(m, x, y, [[r * 0.885, z + h * 0.875], [r * 0.3, z + h * 0.92]], earth, 14, 1, 1, [false, true]);
}
